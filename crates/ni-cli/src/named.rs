// The command's name in its help: noshi, or `ni` when it is run by that name (the old one, kept as an alias). The help
// text is written once, with `noshi` in its examples; run as `ni`, each word `noshi` in it says `ni` instead.

use {clap::Command, ni_core::names::BINARY, std::path::Path};

/// The name the command was run by: `ni` (the old name), else noshi.
pub fn invoked() -> String {
  std::env::args_os()
    .next()
    .and_then(|arg| {
      Path::new(&arg)
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
    })
    .filter(|name| name == "ni")
    .unwrap_or_else(|| BINARY.into())
}

/// The command and every subcommand, with `name` for the word `noshi` in their help and their arguments' help.
pub fn named(command: Command, name: &str) -> Command {
  let command = match name == BINARY {
    true => command,
    false => rename(command, name),
  };
  command.name(name.to_string()).bin_name(name.to_string())
}

fn rename(mut command: Command, name: &str) -> Command {
  let text =
    |text: Option<&clap::builder::StyledStr>| text.map(|text| swap(&text.to_string(), name));
  let (about, long_about) = (text(command.get_about()), text(command.get_long_about()));
  let (after, after_long) = (
    text(command.get_after_help()),
    text(command.get_after_long_help()),
  );
  if let Some(about) = about {
    command = command.about(about);
  }
  if let Some(long_about) = long_about {
    command = command.long_about(long_about);
  }
  if let Some(after) = after {
    command = command.after_help(after);
  }
  if let Some(after_long) = after_long {
    command = command.after_long_help(after_long);
  }
  command = command.mut_args(|arg| {
    let (help, long_help) = (
      arg.get_help().map(|h| swap(&h.to_string(), name)),
      arg.get_long_help().map(|h| swap(&h.to_string(), name)),
    );
    let arg = match help {
      Some(help) => arg.help(help),
      None => arg,
    };
    match long_help {
      Some(long_help) => arg.long_help(long_help),
      None => arg,
    }
  });
  command.mut_subcommands(|sub| rename(sub, name))
}

/// `text` with each word `noshi` (after a space, a backtick, a bracket or a colon, or first; before a space, a
/// backtick, a bracket, punctuation or an apostrophe, or last) as `name`. `noshi-app` and `~/.noshi` stay.
fn swap(text: &str, name: &str) -> String {
  let word_len = BINARY.len();
  let bytes = text.as_bytes();
  let mut out = String::with_capacity(text.len());
  let mut i = 0;
  while i < bytes.len() {
    let before = i.checked_sub(1).map(|j| bytes[j]);
    let after = bytes.get(i + word_len).copied();
    let word = bytes[i..].starts_with(BINARY.as_bytes())
      && before.is_none_or(|b| matches!(b, b' ' | b'\n' | b'`' | b'(' | b'[' | b':' | b'"'))
      && after.is_none_or(|b| {
        matches!(
          b,
          b' ' | b'\n' | b'`' | b')' | b']' | b',' | b';' | b':' | b'\'' | b'"'
        ) || (b == b'.'
          && bytes
            .get(i + word_len + 1)
            .is_none_or(|c| c.is_ascii_whitespace()))
      });
    if word {
      out.push_str(name);
      i += word_len;
    } else {
      let c = text[i..].chars().next().expect("a char");
      out.push(c);
      i += c.len_utf8();
    }
  }
  out
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_the_word_noshi_is_renamed() {
    assert_eq!(
      swap("Example:\n  noshi site log mysite", "ni"),
      "Example:\n  ni site log mysite"
    );
    assert_eq!(
      swap("noshi: names (from `noshi coins`, then `noshi`)", "ni"),
      "ni: names (from `ni coins`, then `ni`)"
    );
    assert_eq!(
      swap("noshi's folder [default: ~/.ni, or NI_HOME]", "ni"),
      "ni's folder [default: ~/.ni, or NI_HOME]"
    );
    assert_eq!(
      swap("npx noshi-app, ~/.noshi and noshis stay", "ni"),
      "npx noshi-app, ~/.noshi and noshis stay"
    );
    assert_eq!(swap("run noshi.", "ni"), "run ni.");
  }
}
