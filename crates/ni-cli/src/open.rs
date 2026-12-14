// noshi open <place>: a site's page as text, as a text browser shows one (Lynx's way): headings, paragraphs, lists and
// preformatted text, each link numbered with its target listed under the page, so `noshi open <that>` follows it.
// Scripts, styles and the head are left out; images say what they show. --raw prints the file as it is inscribed.
// Reading only: the mirror answers, nothing spends. Text from the chain is shown with its control characters escaped.

use {
  crate::{
    ctx::Ctx,
    out::{Done, Fail, escaped},
  },
  ni_core::browse::Target,
  serde_json::json,
};

/// Opens a place (a name, `name/path`, a root or file id, `#number`) and shows its page.
pub async fn open(ctx: &Ctx, place: &str, width: Option<usize>, raw: bool) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let target = ni.resolve(place).await?;
  // a site's root opens its home page, as the browser does (fetch takes a bare id as that inscription itself)
  let page = match (&target.ids.root, &target.ids.file) {
    (Some(root), Some(file)) if root.eq_ignore_ascii_case(place.trim()) && file != root => {
      format!("{}/", place.trim())
    }
    _ => place.to_string(),
  };
  let file = ni.fetch(&page).await?;
  let width = width.unwrap_or_else(|| terminal_width(ctx)).clamp(20, 400);
  let mut lines = head(&target, &file.id, &file.content_type);
  let html = file
    .content_type
    .split(';')
    .next()
    .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/html"));
  let (text, links) = match (&file.text, raw) {
    (Some(text), true) => (text.clone(), Vec::new()),
    (Some(text), false) if html => {
      let page = render(text, width);
      let base = site_of(&target);
      let links = page
        .links
        .iter()
        .map(|href| follow(href, base.as_deref(), target.path.as_deref()))
        .collect::<Vec<_>>();
      (page.text, links)
    }
    (Some(text), false) => (wrap_all(text, width), Vec::new()),
    (None, _) => (
      format!(
        "{}, {} bytes: not text, so it can't be shown here. The file is /content/{} on the mirror.",
        file.content_type, file.bytes, file.id
      ),
      Vec::new(),
    ),
  };
  lines.push(String::new());
  lines.extend(text.lines().map(escaped));
  if !links.is_empty() {
    lines.push(String::new());
    lines.push("Links".into());
    for (n, link) in links.iter().enumerate() {
      lines.push(format!("  [{}] {}", n + 1, escaped(link)));
    }
  }
  Ok(Done::new(
    lines,
    json!({
      "location": target.location,
      "kind": target.kind,
      "title": target.title,
      "ids": target.ids,
      "version": target.version,
      "owner": target.owner,
      "file": file.id,
      "contentType": file.content_type,
      "bytes": file.bytes,
      "text": text,
      "links": links,
      "raw": raw,
    }),
  ))
}

/// What the page is: its title, where it is, which version, who holds it.
fn head(target: &Target, id: &str, content_type: &str) -> Vec<String> {
  let mut lines = vec![escaped(target.title.as_deref().unwrap_or(&target.location))];
  lines.push(format!("  at        {}", escaped(&target.location)));
  if let Some(version) = &target.version {
    lines.push(format!(
      "  version   {} of {}{}{}",
      version.number,
      version.of,
      version
        .height
        .map(|h| format!(", block {h}"))
        .unwrap_or_default(),
      version
        .message
        .as_deref()
        .map(|m| format!(": {}", escaped(m)))
        .unwrap_or_default()
    ));
  }
  if let Some(owner) = &target.owner {
    lines.push(format!(
      "  held by   {}{}",
      escaped(&owner.address),
      owner
        .name
        .as_deref()
        .map(|n| format!(" ({})", escaped(n)))
        .unwrap_or_default()
    ));
  }
  if let Some(root) = &target.ids.root {
    lines.push(format!("  root      {root}"));
  }
  lines.push(format!("  file      {id} ({})", escaped(content_type)));
  lines
}

/// How a link on the page is reached: `site/path` inside the site, the URL itself on the old web, or a mark on this
/// page.
fn follow(href: &str, site: Option<&str>, page: Option<&str>) -> String {
  let href = href.trim();
  let lower = href.to_ascii_lowercase();
  if lower.starts_with("http://")
    || lower.starts_with("https://")
    || lower.starts_with("mailto:")
    || lower.starts_with("ftp://")
    || lower.starts_with("news:")
    || lower.starts_with("gopher://")
    || lower.starts_with("telnet://")
  {
    return href.into();
  }
  if let Some(rest) = href.strip_prefix('#') {
    return format!("#{rest} (on this page)");
  }
  let bare = href.split(['#', '?']).next().unwrap_or_default();
  if bare.is_empty() {
    return href.into();
  }
  // /content/<id> and ni://… as they are; a path from the site's top, or from this page's folder
  if lower.starts_with("/content/") || lower.starts_with("ni://") || lower.starts_with("/ni/") {
    return href.into();
  }
  let path = match bare.strip_prefix('/') {
    Some(top) => top.to_string(),
    None => {
      let folder = page
        .unwrap_or("index.html")
        .rsplit_once('/')
        .map_or("", |(folder, _)| folder);
      if folder.is_empty() {
        bare.into()
      } else {
        format!("{folder}/{bare}")
      }
    }
  };
  let mut parts: Vec<&str> = Vec::new();
  for part in path.split('/') {
    match part {
      "" | "." => {}
      ".." => {
        parts.pop();
      }
      part => parts.push(part),
    }
  }
  let path = parts.join("/");
  match site {
    Some(site) => format!("{site}/{path}"),
    None => path,
  }
}

/// The name or root a page's links are under.
fn site_of(target: &Target) -> Option<String> {
  target.name.clone().or_else(|| target.ids.root.clone())
}

fn terminal_width(ctx: &Ctx) -> usize {
  if ctx.interactive
    && let Ok((columns, _)) = ratatui::crossterm::terminal::size()
  {
    return usize::from(columns).min(100);
  }
  80
}

/// A page as text: its lines, and its links' targets in the order their numbers say.
#[derive(Debug, Default, PartialEq)]
pub struct Page {
  pub text: String,
  pub links: Vec<String>,
}

/// Elements whose content isn't shown (the title is, above the page).
const HIDDEN: [&str; 7] = [
  "script", "style", "head", "title", "template", "svg", "object",
];
/// Elements set off by a blank line before them and after them.
const BLOCKS: [&str; 29] = [
  "p",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "dl",
  "table",
  "blockquote",
  "pre",
  "xmp",
  "listing",
  "plaintext",
  "hr",
  "section",
  "article",
  "header",
  "footer",
  "nav",
  "main",
  "aside",
  "form",
  "address",
  "center",
  "figure",
];
/// Elements that start a new line.
const BREAKS: [&str; 5] = ["br", "li", "dt", "dd", "tr"];

/// Renders HTML as text `width` columns wide. Old pages are forgiving: uppercase tags, unclosed paragraphs and list
/// items, attributes without quotes.
pub fn render(html: &str, width: usize) -> Page {
  let mut out = Writer::new(width);
  let mut links = Vec::new();
  let mut hidden: Option<String> = None;
  let mut lists: Vec<Option<u32>> = Vec::new();
  let mut rest = html;
  while !rest.is_empty() {
    let Some(at) = rest.find('<') else {
      if hidden.is_none() {
        out.text(&decode(rest));
      }
      break;
    };
    if hidden.is_none() {
      out.text(&decode(&rest[..at]));
    }
    rest = &rest[at..];
    if let Some(comment) = rest.strip_prefix("<!--") {
      rest = comment.find("-->").map_or("", |end| &comment[end + 3..]);
      continue;
    }
    let Some(end) = tag_end(rest) else {
      // a lone '<' is text
      if hidden.is_none() {
        out.text("<");
      }
      rest = &rest[1..];
      continue;
    };
    let tag = &rest[1..end];
    rest = &rest[end + 1..];
    if tag.starts_with('!') || tag.starts_with('?') {
      continue;
    }
    let closing = tag.starts_with('/');
    let body = tag.trim_start_matches('/');
    let name = body
      .split(|c: char| c.is_whitespace() || c == '/' || c == '>')
      .next()
      .unwrap_or_default()
      .to_ascii_lowercase();
    if name.is_empty() || !name.bytes().next().is_some_and(|b| b.is_ascii_alphabetic()) {
      if hidden.is_none() {
        out.text(&decode(&format!("<{tag}>")));
      }
      continue;
    }
    if let Some(inside) = &hidden {
      if closing && name == *inside {
        hidden = None;
      }
      continue;
    }
    if !closing && HIDDEN.contains(&name.as_str()) && !tag.trim_end().ends_with('/') {
      hidden = Some(name);
      continue;
    }
    // <plaintext> runs to the end of the page, as it always has
    if name == "plaintext" && !closing {
      out.block();
      out.pre = true;
      out.text(rest);
      break;
    }
    if BLOCKS.contains(&name.as_str()) {
      out.block();
    } else if BREAKS.contains(&name.as_str()) && !closing {
      out.newline();
    }
    match (name.as_str(), closing) {
      ("pre" | "xmp" | "listing", false) => out.pre = true,
      ("pre" | "xmp" | "listing", true) => out.pre = false,
      ("h1", false) => out.word("# "),
      ("h2", false) => out.word("## "),
      ("h3" | "h4" | "h5" | "h6", false) => out.word("### "),
      ("ul" | "menu" | "dir", false) => lists.push(None),
      ("ol", false) => lists.push(Some(0)),
      ("ul" | "ol" | "menu" | "dir", true) => {
        lists.pop();
      }
      ("li", false) => {
        let depth = lists.len().max(1);
        let mark = match lists.last_mut() {
          Some(Some(n)) => {
            *n += 1;
            format!("{n}.")
          }
          _ => "*".into(),
        };
        out.word(&format!("{}{mark} ", "  ".repeat(depth)));
      }
      ("dd", false) => out.word("    "),
      ("blockquote", false) => out.word("  "),
      ("hr", false) => {
        out.word(&"-".repeat(out.width.min(40)));
        out.block();
      }
      ("a", false) => {
        if let Some(href) = attribute(body, "href").filter(|h| !h.trim().is_empty()) {
          links.push(href);
          out.pending_link = Some(links.len());
        }
      }
      ("a", true) => {
        if let Some(n) = out.pending_link.take() {
          out.glue(&format!("[{n}]"));
        }
      }
      ("img", false) => {
        let alt = attribute(body, "alt").map(|alt| alt.trim().to_string());
        match alt.filter(|alt| !alt.is_empty()) {
          Some(alt) => out.text(&format!(" [image: {alt}] ")),
          None => out.text(" [image] "),
        }
      }
      ("td" | "th", false) => out.text(" "),
      _ => {}
    }
  }
  if let Some(n) = out.pending_link.take() {
    out.glue(&format!("[{n}]"));
  }
  Page {
    text: out.finish(),
    links,
  }
}

/// Where a tag that starts `text` ends ('>' outside quotes); None when it never does.
fn tag_end(text: &str) -> Option<usize> {
  let bytes = text.as_bytes();
  let second = *bytes.get(1)?;
  if !(second.is_ascii_alphabetic() || second == b'/' || second == b'!' || second == b'?') {
    return None;
  }
  let mut quote = None;
  for (i, &b) in bytes.iter().enumerate().skip(1) {
    match (quote, b) {
      (None, b'"' | b'\'') => quote = Some(b),
      (Some(q), b) if b == q => quote = None,
      (None, b'>') => return Some(i),
      _ => {}
    }
  }
  None
}

/// An attribute's value in a tag's text (`a href="x"`, `a href=x`, `A HREF='x'`), its entities decoded.
fn attribute(tag: &str, name: &str) -> Option<String> {
  let lower = tag.to_ascii_lowercase();
  let mut from = 0;
  while let Some(found) = lower[from..].find(name) {
    let at = from + found;
    from = at + name.len();
    let before = lower[..at].chars().last();
    if !before.is_some_and(char::is_whitespace) {
      continue;
    }
    let after = lower[from..].trim_start();
    let Some(value) = after.strip_prefix('=') else {
      continue;
    };
    let start = tag.len() - value.len();
    let value = tag[start..].trim_start();
    let text = match value.chars().next() {
      Some(q @ ('"' | '\'')) => value[1..].split(q).next().unwrap_or_default(),
      _ => value
        .split(|c: char| c.is_whitespace() || c == '>')
        .next()
        .unwrap_or_default(),
    };
    return Some(decode(text));
  }
  None
}

/// Text with its character references read: the common names, and numbers.
fn decode(text: &str) -> String {
  if !text.contains('&') {
    return text.into();
  }
  let mut out = String::with_capacity(text.len());
  let mut rest = text;
  while let Some(at) = rest.find('&') {
    out.push_str(&rest[..at]);
    rest = &rest[at..];
    let end = rest[1..]
      .find(|c: char| !(c.is_ascii_alphanumeric() || c == '#'))
      .map(|n| n + 1)
      .unwrap_or(rest.len());
    let entity = &rest[1..end];
    let c = if let Some(number) = entity.strip_prefix('#') {
      let code = match number.strip_prefix(['x', 'X']) {
        Some(hex) => u32::from_str_radix(hex, 16).ok(),
        None => number.parse::<u32>().ok(),
      };
      code
        .and_then(char::from_u32)
        .filter(|c| !c.is_control() || *c == '\n')
    } else {
      named(entity)
    };
    match c {
      Some(c) => {
        out.push(c);
        rest = &rest[end..];
        rest = rest.strip_prefix(';').unwrap_or(rest);
      }
      None => {
        out.push('&');
        rest = &rest[1..];
      }
    }
  }
  out.push_str(rest);
  out
}

fn named(entity: &str) -> Option<char> {
  Some(match entity {
    "amp" | "AMP" => '&',
    "lt" | "LT" => '<',
    "gt" | "GT" => '>',
    "quot" | "QUOT" => '"',
    "apos" => '\'',
    "nbsp" => '\u{a0}',
    "copy" | "COPY" => '©',
    "reg" | "REG" => '®',
    "trade" => '™',
    "mdash" => '—',
    "ndash" => '–',
    "hellip" => '…',
    "laquo" => '«',
    "raquo" => '»',
    "ldquo" => '“',
    "rdquo" => '”',
    "lsquo" => '‘',
    "rsquo" => '’',
    "bull" => '•',
    "middot" => '·',
    "times" => '×',
    "deg" => '°',
    "eacute" => 'é',
    "egrave" => 'è',
    "aacute" => 'á',
    "agrave" => 'à',
    "ouml" => 'ö',
    "uuml" => 'ü',
    "auml" => 'ä',
    "szlig" => 'ß',
    "ccedil" => 'ç',
    _ => return None,
  })
}

/// Words to lines: collapses spaces, wraps at the width, keeps <pre> as it is, and never leaves more than one blank
/// line.
struct Writer {
  width: usize,
  lines: Vec<String>,
  line: String,
  /// a space is owed before the next word
  space: bool,
  pre: bool,
  /// the link whose number goes after its text
  pending_link: Option<usize>,
  /// how far a wrapped line is indented (a list item's text)
  indent: usize,
}

impl Writer {
  fn new(width: usize) -> Self {
    Self {
      width,
      lines: Vec::new(),
      line: String::new(),
      space: false,
      pre: false,
      pending_link: None,
      indent: 0,
    }
  }

  fn text(&mut self, text: &str) {
    if self.pre {
      for (i, part) in text.split('\n').enumerate() {
        if i > 0 {
          self.lines.push(std::mem::take(&mut self.line));
        }
        self.line.push_str(&part.replace('\t', "        "));
      }
      return;
    }
    if text.starts_with(char::is_whitespace) {
      self.space = true;
    }
    let mut words = text.split_whitespace().peekable();
    while let Some(word) = words.next() {
      self.word(word);
      if words.peek().is_some() {
        self.space = true;
      }
    }
    if text.ends_with(char::is_whitespace) && !text.trim().is_empty() {
      self.space = true;
    }
  }

  /// A word, or a mark like "# " or "  * " that starts a line.
  fn word(&mut self, word: &str) {
    let word = word.replace('\u{a0}', " ");
    let length = word.chars().count();
    let used = self.line.chars().count();
    if used > 0
      && used + usize::from(self.space) + length > self.width
      && !self.line.trim().is_empty()
    {
      self.lines.push(std::mem::take(&mut self.line));
      self.line = " ".repeat(self.indent);
      self.space = false;
    }
    if self.space && !self.line.is_empty() && !self.line.ends_with(' ') {
      self.line.push(' ');
    }
    self.space = false;
    if self.line.trim().is_empty() && word.ends_with(' ') {
      // a line's mark: what wraps under it lines up after it
      self.indent = self.line.chars().count() + length;
    }
    self.line.push_str(&word);
  }

  /// Text that sticks to the word before it (a link's number): past the width, that word goes to the next line too.
  fn glue(&mut self, text: &str) {
    let length = text.chars().count();
    if self.line.chars().count() + length > self.width
      && let Some(at) = self.line.trim_end().rfind(' ')
      && !self.line[..at].trim().is_empty()
    {
      let last = self.line[at + 1..].to_string();
      self.line.truncate(at);
      self
        .lines
        .push(std::mem::take(&mut self.line).trim_end().to_string());
      self.line = format!("{}{last}", " ".repeat(self.indent));
    }
    self.line.push_str(text);
  }

  fn newline(&mut self) {
    if !self.line.trim().is_empty() {
      self
        .lines
        .push(std::mem::take(&mut self.line).trim_end().to_string());
    }
    self.line.clear();
    self.space = false;
    self.indent = 0;
  }

  fn block(&mut self) {
    if !self.line.trim().is_empty() {
      self
        .lines
        .push(std::mem::take(&mut self.line).trim_end().to_string());
    }
    self.line.clear();
    if self.lines.last().is_some_and(|l| !l.is_empty()) {
      self.lines.push(String::new());
    }
    self.space = false;
    self.indent = 0;
  }

  fn finish(mut self) -> String {
    self.block();
    while self.lines.last().is_some_and(String::is_empty) {
      self.lines.pop();
    }
    self.lines.join("\n")
  }
}

/// Plain text, its long lines wrapped.
fn wrap_all(text: &str, width: usize) -> String {
  let mut out = Vec::new();
  for line in text.lines() {
    if line.chars().count() <= width {
      out.push(line.to_string());
      continue;
    }
    let mut writer = Writer::new(width);
    writer.text(line);
    out.push(writer.finish());
  }
  out.join("\n")
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn an_old_page_as_text() {
    let page = render(
      "<HEADER><TITLE>The World Wide Web project</TITLE><NEXTID N=\"55\"></HEADER><BODY>\n<H1>World Wide Web</H1>\
       The WorldWideWeb (W3) is a wide-area<A NAME=0 HREF=\"WhatIs.html\">\nhypermedia</A> information retrieval \
       initiative.<P>\nEverything there is online about W3 is linked directly or indirectly to this document, \
       including an <A HREF=Summary.html>executive summary</A> of the project.\n<DL><DT><A HREF=\"Bugs.html\">\
       What's out there?</A><DD> Pointers to the world's online information.</DL>\
       <UL><LI>one &amp; two<LI>three</UL><PRE>  keep   this\n    as it is</PRE><IMG SRC=x.gif ALT=\"W3\">\
       <script>alert(1)</script>&copy; 1992 &#169; &#x41;",
      60,
    );
    assert_eq!(page.links, ["WhatIs.html", "Summary.html", "Bugs.html"]);
    let text = page.text;
    assert!(
      text.starts_with("# World Wide Web\n\nThe WorldWideWeb (W3) is a wide-area hypermedia[1]"),
      "{text}"
    );
    assert!(text.contains("summary[2] of the project."), "{text}");
    assert!(text.contains("What's out there?[3]"), "{text}");
    assert!(
      text.contains("    Pointers to the world's online information."),
      "{text}"
    );
    assert!(text.contains("  * one & two\n  * three"), "{text}");
    assert!(text.contains("  keep   this\n    as it is"), "{text}");
    assert!(text.contains("[image: W3]"), "{text}");
    assert!(!text.contains("alert"), "{text}");
    assert!(text.ends_with("© 1992 © A"), "{text}");
    assert!(!text.contains("The World Wide Web project"), "{text}");
    for line in text.lines() {
      assert!(line.chars().count() <= 60, "{line}");
    }
  }

  #[test]
  fn links_lead_where_noshi_open_goes() {
    assert_eq!(
      follow(
        "../Summary.html",
        Some("first.ltc"),
        Some("WWW/NeXT/a.html")
      ),
      "first.ltc/WWW/Summary.html"
    );
    assert_eq!(
      follow("/top.html#x", Some("first.ltc"), Some("a/b.html")),
      "first.ltc/top.html"
    );
    assert_eq!(
      follow("https://www.w3.org/", Some("first.ltc"), None),
      "https://www.w3.org/"
    );
    assert_eq!(
      follow("#hello", Some("first.ltc"), None),
      "#hello (on this page)"
    );
    assert_eq!(follow("about.html", None, None), "about.html");
  }

  #[test]
  fn broken_markup_is_text() {
    let page = render("a < b and 1<2 <p>ok", 80);
    assert_eq!(page.text, "a < b and 1<2\n\nok");
    let page = render("<a href='x'>open", 80);
    assert_eq!((page.text.as_str(), page.links.len()), ("open[1]", 1));
  }
}
