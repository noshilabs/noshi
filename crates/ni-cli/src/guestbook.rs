// noshi guestbook sign | list | hide | unhide | signers: a site's guestbook (PROTOCOL.md, `sign` and `guestbook`). A sign
// is the signer's own inscription with a message for the site a name points at, signed as a name this wallet holds (a
// child of its registration, which proves it) or anonymously; the list is what the mirror's index has, newest first,
// as the site's owner's rules leave it. The rules are the owner's: one `guestbook` inscription, a child of the site's
// root, whose newest says who may sign and what is hidden; hide and unhide change the list the mirror has now.
// Entries are anyone's text: printed escaped, never as anything to follow.

use {
  crate::{
    Spend,
    ctx::Ctx,
    name::name_arg,
    out::{Done, Fail, cost_json, escaped},
    spend::{self, Spent},
  },
  ni_core::{
    clients::Guestbook,
    plan::format_lit,
    plans::{Rules, Sign},
    store::iso_time,
  },
  ni_protocol::{Signers, is_inscription_id},
  serde_json::{Map, Value},
};

/// A site as the commands take it: a root id as it is, a name normalized.
fn site_arg(site: &str) -> Result<String, Fail> {
  if is_inscription_id(site) {
    Ok(site.into())
  } else {
    name_arg(site)
  }
}

pub async fn sign(
  ctx: &Ctx,
  site: &str,
  message: &str,
  from: Option<String>,
  registration: Option<String>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let site = site_arg(site)?;
  let from = from.as_deref().map(name_arg).transpose()?;
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let request = Sign {
    site: site.clone(),
    message: message.into(),
    from: from.clone(),
    registration,
  };
  let plan = ni.plan_guestbook_sign(&request, &options).await?;
  let entry = &plan.inscriptions[0];
  let id = entry.id.clone();
  let mut json = Map::new();
  json.insert("sign".into(), id.clone().into());
  json.insert(
    "site".into(),
    entry
      .body
      .as_ref()
      .map_or(Value::Null, |op| op["site"].clone()),
  );
  json.insert("from".into(), from.clone().into());
  json.insert("message".into(), message.into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Signed {site}'s guestbook: {id}"),
        format!(
          "  It shows {} once it is in a block, unless the site's owner hides it.",
          from.map_or_else(|| "anonymously".into(), |name| format!("as {name}"))
        ),
      ],
      Value::Object(json),
    )),
  }
}

/// Hides entries (`hide`), or shows them again: the rules' whole new hide list, from the one the mirror has now.
pub async fn hide(
  ctx: &Ctx,
  site: &str,
  entries: &[String],
  hide: bool,
  spend: &Spend,
) -> Result<Done, Fail> {
  let site = site_arg(site)?;
  let entries = entries
    .iter()
    .map(|entry| match is_inscription_id(entry.trim()) {
      true => Ok(entry.trim().to_string()),
      false => name_arg(entry),
    })
    .collect::<Result<Vec<_>, _>>()?;
  let ni = ctx.ni()?;
  let base = ni.chain().ni()?.base().to_string();
  let now = ni
    .guestbook(&site, Some(1), None)
    .await?
    .ok_or_else(|| {
      Fail::new(format!(
        "The indexer at {base} lists no guestbook for {site}, so its rules now can't be read"
      ))
    })?
    .rules;
  let mut list = now.hide.clone();
  if hide {
    list.extend(entries.iter().filter(|e| !now.hide.contains(e)).cloned());
  } else {
    list.retain(|e| !entries.contains(e));
  }
  if list == now.hide {
    return Err(Fail::new(match hide {
      true => format!("{site}'s guestbook hides all of them already"),
      false => format!("{site}'s guestbook hides none of them"),
    }));
  }
  rules(ctx, &ni, site, None, Some(list), spend).await
}

/// Who may sign: anyone, names or nobody.
pub async fn signers(ctx: &Ctx, site: &str, signers: &str, spend: &Spend) -> Result<Done, Fail> {
  let site = site_arg(site)?;
  let signers = Signers::parse(signers)
    .ok_or_else(|| Fail::new(format!("Signers: anyone, names or nobody, not {signers}")))?;
  let ni = ctx.ni()?;
  rules(ctx, &ni, site, Some(signers), None, spend).await
}

async fn rules(
  ctx: &Ctx,
  ni: &ni_core::ni::Ni,
  site: String,
  signers: Option<Signers>,
  hide: Option<Vec<String>>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  ni.chain().ord()?;
  spend::ready(ctx, ni, spend)?;
  let request = Rules {
    site: site.clone(),
    signers,
    hide,
  };
  let plan = ni.plan_guestbook_rules(&request, &options).await?;
  let entry = &plan.inscriptions[0];
  let id = entry.id.clone();
  let body = entry.body.clone().unwrap_or(Value::Null);
  let mut json = Map::new();
  json.insert("rules".into(), id.clone().into());
  json.insert("site".into(), site.clone().into());
  json.insert(
    "signers".into(),
    body
      .get("signers")
      .cloned()
      .unwrap_or_else(|| "anyone".into()),
  );
  json.insert(
    "hide".into(),
    body
      .get("hide")
      .cloned()
      .unwrap_or_else(|| Value::Array(Vec::new())),
  );
  json.extend(cost_json(&plan));
  match spend::go(ctx, ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("{site}'s guestbook has new rules: {id}"),
        "  Mirrors follow them once they are in a block.".into(),
      ],
      Value::Object(json),
    )),
  }
}

pub async fn list(
  ctx: &Ctx,
  site: &str,
  limit: Option<u32>,
  before: Option<String>,
) -> Result<Done, Fail> {
  let site = site_arg(site)?;
  let ni = ctx.ni()?;
  let base = ni.chain().ni()?.base().to_string();
  let Some(book) = ni.guestbook(&site, limit, before.as_deref()).await? else {
    // a name the mirror knows that points at a site: then it is the mirror that lists no guestbooks
    if !is_inscription_id(&site) {
      match ni.name(&site).await? {
        None => return Err(Fail::new(format!("{site} is not registered"))),
        Some(info) if info.set.is_none() => {
          return Err(Fail::new(format!("{site} doesn't point at a site yet")));
        }
        Some(_) => {}
      }
    }
    return Err(Fail::new(format!(
      "The indexer at {base} lists no guestbook for {site}: it doesn't list guestbooks yet, or knows no such site"
    )));
  };
  Ok(Done::new(
    lines(&site, &book),
    serde_json::to_value(&book).expect("JSON"),
  ))
}

fn lines(asked: &str, book: &Guestbook) -> Vec<String> {
  let row = |label: &str, text: String| format!("{label:<11}{text}");
  let entries = |n: u64| match n {
    1 => "1 entry".to_string(),
    n => format!("{} entries", format_lit(n)),
  };
  let mut out = vec![row(
    "Guestbook",
    format!(
      "{}{}, {}{}",
      escaped(asked),
      if asked == book.site {
        String::new()
      } else {
        format!(" ({})", escaped(&book.site))
      },
      entries(book.count),
      match book.hidden {
        0 => String::new(),
        n => format!(", {} hidden by its owner", format_lit(n)),
      }
    ),
  )];
  out.push(row(
    "Rules",
    match book.rules.signers.as_str() {
      "anyone" => "anyone may sign".into(),
      "names" => "only names may sign".into(),
      "nobody" => "closed: nobody may sign".into(),
      other => escaped(other),
    },
  ));
  for entry in &book.entries {
    let time = entry
      .time
      .map(|time| iso_time(time * 1000))
      .map(|time| time[..time.len().min(16)].to_string())
      .unwrap_or_default();
    out.push(format!(
      "  {:>9}  {time}  {}",
      format_lit(u64::from(entry.height)),
      entry
        .name
        .as_deref()
        .map_or_else(|| "anonymous".into(), escaped)
    ));
    for line in entry.message.split('\n') {
      out.push(format!("             {}", escaped(line)));
    }
  }
  if book.more
    && let Some(last) = book.entries.last()
  {
    out.push(row(
      "More",
      format!(
        "noshi guestbook list {} --before {}",
        escaped(asked),
        escaped(&last.id)
      ),
    ));
  }
  out
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    ni_core::clients::{GuestbookEntry, GuestbookRules},
  };

  #[test]
  fn entries_are_shown_as_text() {
    let book = Guestbook {
      site: format!("{}i0", "ab".repeat(32)),
      name: Some("bob.ltc".into()),
      rules: GuestbookRules {
        id: None,
        signers: "names".into(),
        hide: Vec::new(),
      },
      entries: vec![GuestbookEntry {
        id: format!("{}i0", "cd".repeat(32)),
        height: 24_512,
        time: Some(1_793_472_600),
        name: Some("alice.ltc".into()),
        message: "Love the stars!\nCome back \u{1b}[2J\u{202e}soon".into(),
      }],
      count: 1,
      hidden: 2,
      more: true,
    };
    let lines = lines("bob.ltc", &book);
    assert_eq!(
      lines[0],
      format!(
        "Guestbook  bob.ltc ({}), 1 entry, 2 hidden by its owner",
        book.site
      )
    );
    assert_eq!(lines[1], "Rules      only names may sign");
    assert!(
      lines[2].ends_with("24,512  2026-10-31T18:50  alice.ltc"),
      "{}",
      lines[2]
    );
    assert_eq!(lines[3].trim(), "Love the stars!");
    assert_eq!(lines[4].trim(), "Come back \\u{1b}[2J\\u{202e}soon");
    assert!(
      lines[5].starts_with("More       noshi guestbook list bob.ltc --before cdcd"),
      "{}",
      lines[5]
    );
  }
}
