// noshi agents connect <client>: the MCP server's entry for Claude Code, Claude Desktop, Cursor or Codex (the absolute
// path to this noshi, `mcp --agent <id>`), and for Claude Code the agent skill. It prints them; --write applies them
// after showing what changes (the old file is kept as <file>.bak), and gives the agent the default allowances when
// it has none: play money within a daily budget, every spend on mainnet asked of the user. An entry from before the
// rename (`ni mcp`, the old name) is ours: it keeps working (`ni` is an alias), and --write replaces it with `noshi`.

use {
  crate::{
    agents::ensure_policy,
    ctx::Ctx,
    out::{Done, Fail, pretty},
  },
  ni_core::names::{HOME_DIR, MCP_SERVER},
  serde_json::{Map, Value, json},
  std::path::{Path, PathBuf},
};

/// The agent skill (packages/skill/SKILL.md, copied by packages/skill/tools/kit.mjs).
pub const SKILL: &str = include_str!("../assets/SKILL.md");

const CLIENTS: [&str; 4] = ["claude-code", "claude-desktop", "cursor", "codex"];

fn user_home() -> Result<PathBuf, Fail> {
  std::env::var_os("HOME")
    .or_else(|| std::env::var_os("USERPROFILE"))
    .filter(|home| !home.is_empty())
    .map(PathBuf::from)
    .ok_or_else(|| Fail::new("No home directory (HOME)"))
}

/// Where a client keeps its MCP servers.
fn config_file(client: &str, home: &Path) -> PathBuf {
  match client {
    "claude-code" => home.join(".claude.json"),
    "claude-desktop" => {
      if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Claude/claude_desktop_config.json")
      } else if cfg!(windows) {
        std::env::var_os("APPDATA")
          .map(PathBuf::from)
          .unwrap_or_else(|| home.join("AppData/Roaming"))
          .join("Claude/claude_desktop_config.json")
      } else {
        home.join(".config/Claude/claude_desktop_config.json")
      }
    }
    "cursor" => home.join(".cursor/mcp.json"),
    _ => std::env::var_os("CODEX_HOME")
      .map(PathBuf::from)
      .unwrap_or_else(|| home.join(".codex"))
      .join("config.toml"),
  }
}

/// Writes a file whole (a crash never leaves half of it), keeping the old one as <file>.bak.
fn replace(file: &Path, text: &str) -> Result<(), Fail> {
  let fail = |err: std::io::Error| Fail::new(format!("{}: {err}", file.display()));
  if let Some(dir) = file.parent() {
    std::fs::create_dir_all(dir).map_err(fail)?;
  }
  if file.exists() {
    std::fs::copy(
      file,
      file.with_extension(format!(
        "{}.bak",
        file
          .extension()
          .and_then(|e| e.to_str())
          .unwrap_or("config")
      )),
    )
    .map_err(fail)?;
  }
  let tmp = file.with_extension(format!("ni-{}.tmp", std::process::id()));
  std::fs::write(&tmp, text).map_err(fail)?;
  std::fs::rename(&tmp, file).map_err(fail)
}

pub fn connect(ctx: &Ctx, client: &str, agent: Option<&str>, write: bool) -> Result<Done, Fail> {
  if !CLIENTS.contains(&client) {
    return Err(Fail::new(format!(
      "Unknown client \"{client}\" ({})",
      CLIENTS.join(", ")
    )));
  }
  let agent = agent.unwrap_or(client).trim().to_string();
  if agent.is_empty() || agent == "*" {
    return Err(Fail::new("--agent needs a name, like claude-code"));
  }
  let home = user_home()?;
  let ni = std::env::current_exe()
    .and_then(|path| path.canonicalize())
    .map_err(|err| Fail::new(format!("Can't tell where noshi is: {err}")))?
    .display()
    .to_string();
  // the home and network asked for, when they aren't what `noshi mcp` would find by itself
  let mut args = Vec::<String>::new();
  if ctx.home != home.join(HOME_DIR) {
    args.extend(["--home".into(), ctx.home.display().to_string()]);
  }
  if let Some(network) = ctx.network {
    args.extend(["--network".into(), network.to_string()]);
  }
  args.extend(["mcp".into(), "--agent".into(), agent.clone()]);
  let file = config_file(client, &home);
  let mut server = json!({ "command": ni, "args": args });
  if client == "claude-code" {
    server = json!({ "type": "stdio", "command": ni, "args": args, "env": {} });
  }

  let mut lines = vec![format!(
    "{client}: the MCP server \"{MCP_SERVER}\" for agent {agent}, in {}",
    file.display()
  )];
  let snippet = if client == "codex" {
    let mut table = toml_edit::Table::new();
    table.insert("command", toml_edit::value(ni.clone()));
    let mut list = toml_edit::Array::new();
    for arg in &args {
      list.push(arg.as_str());
    }
    table.insert("args", toml_edit::value(list));
    let mut doc = toml_edit::DocumentMut::new();
    let mut servers = toml_edit::Table::new();
    servers.set_implicit(true);
    servers.insert(MCP_SERVER, toml_edit::Item::Table(table));
    doc.insert("mcp_servers", toml_edit::Item::Table(servers));
    doc.to_string()
  } else {
    pretty(&json!({ "mcpServers": { MCP_SERVER: server } }))
  };
  let skill = (client == "claude-code").then(|| {
    home
      .join(".claude/skills")
      .join(MCP_SERVER)
      .join("SKILL.md")
  });
  let mut json = Map::new();
  json.insert("client".into(), client.into());
  json.insert("agent".into(), agent.clone().into());
  json.insert("file".into(), file.display().to_string().into());
  json.insert("server".into(), server.clone());
  if let Some(skill) = &skill {
    json.insert("skill".into(), skill.display().to_string().into());
  }

  if !write {
    lines.push(String::new());
    lines.extend(snippet.lines().map(|l| format!("  {l}")));
    lines.push(String::new());
    if client == "claude-code" {
      lines.push(format!(
        "Or: claude mcp add --scope user {MCP_SERVER} -- {ni} {}",
        args.join(" ")
      ));
      if let Some(skill) = &skill {
        lines.push(format!("The agent skill goes to {}.", skill.display()));
      }
    }
    lines.push(format!(
      "Run it again with --write to apply it (and give {agent} the default allowances)."
    ));
    json.insert("written".into(), false.into());
    return Ok(Done::new(lines, Value::Object(json)));
  }

  // what changes, then the change
  let before = std::fs::read_to_string(&file).ok();
  let (old, text) = if client == "codex" {
    let mut doc = before
      .as_deref()
      .unwrap_or("")
      .parse::<toml_edit::DocumentMut>()
      .map_err(|err| Fail::new(format!("{} isn't TOML: {err}", file.display())))?;
    let old = doc
      .get("mcp_servers")
      .and_then(|servers| servers.get(MCP_SERVER))
      .map(|item| item.to_string());
    let new = snippet
      .parse::<toml_edit::DocumentMut>()
      .expect("ours parses");
    if !doc.contains_key("mcp_servers") {
      let mut servers = toml_edit::Table::new();
      servers.set_implicit(true);
      doc.insert("mcp_servers", toml_edit::Item::Table(servers));
    }
    let servers = doc["mcp_servers"]
      .as_table_mut()
      .ok_or_else(|| Fail::new(format!("{}: mcp_servers isn't a table", file.display())))?;
    servers.insert(MCP_SERVER, new["mcp_servers"][MCP_SERVER].clone());
    (old, doc.to_string())
  } else {
    let mut config = match before.as_deref().map(str::trim) {
      None | Some("") => json!({}),
      Some(text) => serde_json::from_str::<Value>(text)
        .map_err(|err| Fail::new(format!("{} isn't JSON: {err}", file.display())))?,
    };
    if !config.is_object() {
      return Err(Fail::new(format!("{} isn't a JSON object", file.display())));
    }
    if !config["mcpServers"].is_object() {
      config["mcpServers"] = json!({});
    }
    let old = config["mcpServers"]
      .get(MCP_SERVER)
      .map(|entry| entry.to_string());
    config["mcpServers"][MCP_SERVER] = server.clone();
    (old, format!("{}\n", pretty(&config)))
  };
  // an entry the old `ni` wrote: the same server under its old name
  let renamed = old.as_deref().is_some_and(old_name);
  lines.push(match &old {
    None => "  adds      the server".into(),
    Some(old) if renamed => {
      format!("  replaces  the entry from before the rename (`ni mcp`): {old}")
    }
    Some(old) => format!("  replaces  {old}"),
  });
  lines.push(format!("  with      {}", server));
  if before.as_deref() != Some(text.as_str()) {
    replace(&file, &text)?;
  }
  if let Some(skill) = &skill {
    let had = std::fs::read_to_string(skill).ok();
    if had.as_deref() != Some(SKILL) {
      replace(skill, SKILL)?;
    }
    lines.push(format!(
      "  skill     {} ({})",
      skill.display(),
      match had {
        None => "installed",
        Some(had) if had == SKILL => "up to date",
        Some(_) => "updated",
      }
    ));
  }
  let added = ensure_policy(ctx, &agent)?;
  if added.is_empty() {
    lines.push(format!(
      "  policy    {agent} keeps its allowances (noshi agents policy)"
    ));
  } else {
    lines.push(format!(
      "  policy    {agent}: play money (playground, regtest) up to 0.1 LTC a day by itself; testnet and mainnet \
ask you every time"
    ));
  }
  lines.push(format!("Restart {client} to load it."));
  json.insert("written".into(), true.into());
  json.insert("replaced".into(), old.is_some().into());
  json.insert("renamed".into(), renamed.into());
  json.insert(
    "allowances".into(),
    serde_json::to_value(&added).expect("JSON"),
  );
  Ok(Done::new(lines, Value::Object(json)))
}

/// Whether a client's entry (as JSON, or a TOML table's text) runs the command by its old name: `ni mcp`.
fn old_name(entry: &str) -> bool {
  let command = serde_json::from_str::<Value>(entry)
    .ok()
    .and_then(|entry| entry["command"].as_str().map(String::from))
    .or_else(|| {
      entry.lines().find_map(|line| {
        let value = line
          .trim()
          .strip_prefix("command")?
          .trim()
          .strip_prefix('=')?;
        Some(value.trim().trim_matches('"').to_string())
      })
    });
  command.is_some_and(|command| {
    Path::new(&command)
      .file_stem()
      .is_some_and(|stem| stem == "ni")
  })
}
