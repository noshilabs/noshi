// noshi site init | publish | list | log | restore.

use {
  crate::{
    Spend,
    ctx::Ctx,
    name::name_arg,
    out::{Done, Fail, cost_json, escaped},
    spend::{self, Spent},
  },
  ni_core::{
    ni::Ni,
    plan::Plan,
    plans::{About, Publish},
    site::{read_state, template},
  },
  ni_protocol::{Op, is_inscription_id, resolve_ref},
  serde_json::{Map, Value, json},
  std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
  },
};

/// What a new site's root says of it beyond its description and type, kept for good (PROTOCOL.md: Dublin Core,
/// served at /r/metadata/<root>), and paths that name another path's file, for `site publish`.
#[derive(clap::Args, Debug, Default)]
pub struct Credits {
  /// A new site's title, kept in its root for good [default: the front page's <title>]
  #[arg(long, value_name = "TEXT")]
  pub title: Option<String>,
  /// Who made a new site (Dublin Core creator), kept in its root for good
  #[arg(long, value_name = "TEXT")]
  pub creator: Option<String>,
  /// When it was made, as its makers date it (Dublin Core created)
  #[arg(long, value_name = "DATE")]
  pub created: Option<String>,
  /// A date for it (Dublin Core date): when this copy was taken, say
  #[arg(long, value_name = "DATE")]
  pub date: Option<String>,
  /// Where it comes from (Dublin Core source): a URL, an archive's record
  #[arg(long, value_name = "TEXT")]
  pub source: Option<String>,
  /// Who holds its rights, or its license (Dublin Core rights)
  #[arg(long, value_name = "TEXT")]
  pub rights: Option<String>,
  /// Who publishes it (Dublin Core publisher)
  #[arg(long, value_name = "TEXT")]
  pub publisher: Option<String>,
  /// A JSON file of a new site's Dublin Core keys: an object of text, or a manifest with a "metadata" object; the
  /// flags win over it
  #[arg(long, value_name = "FILE")]
  pub metadata: Option<PathBuf>,
  /// A path that names another path's file, ALIAS=PATH (repeat it): both get the same inscription, nothing more is
  /// inscribed
  #[arg(long = "alias", value_name = "ALIAS=PATH")]
  pub aliases: Vec<String>,
  /// A JSON file of aliases: an object of alias → path, a list of {"path": alias, "same_as": path}, or a manifest
  /// whose "entries" list them under "aliases"
  #[arg(long, value_name = "FILE")]
  pub aliases_from: Option<PathBuf>,
}

impl Credits {
  /// The root's words: the metadata file, then the flags (description and type are `site publish`'s own).
  pub fn about(&self, description: Option<String>, kind: Option<String>) -> Result<About, Fail> {
    let mut keys = BTreeMap::new();
    if let Some(file) = &self.metadata {
      let manifest = json_file(file)?;
      let words = match manifest.get("metadata") {
        Some(Value::Object(words)) => words.clone(),
        Some(_) => {
          return Err(Fail::new(format!(
            "{}: \"metadata\" is an object",
            file.display()
          )));
        }
        None => match manifest {
          Value::Object(words) => words,
          _ => {
            return Err(Fail::new(format!(
              "{}: an object of text, or one with \"metadata\"",
              file.display()
            )));
          }
        },
      };
      for (key, value) in words {
        let Value::String(text) = value else {
          return Err(Fail::new(format!("{}: {key} is text", file.display())));
        };
        keys.insert(key, text);
      }
    }
    let flags = [
      ("title", &self.title),
      ("creator", &self.creator),
      ("created", &self.created),
      ("date", &self.date),
      ("source", &self.source),
      ("rights", &self.rights),
      ("publisher", &self.publisher),
      ("description", &description),
      ("type", &kind),
    ];
    for (key, value) in flags {
      if let Some(value) = value {
        keys.insert(key.to_string(), value.clone());
      }
    }
    Ok(About {
      title: keys.remove("title"),
      description: keys.remove("description"),
      kind: keys.remove("type"),
      more: keys,
    })
  }

  /// alias → path, from --alias and --aliases-from; an alias named twice must name one path.
  pub fn aliases(&self) -> Result<BTreeMap<String, String>, Fail> {
    let mut pairs = Vec::new();
    for alias in &self.aliases {
      let (alias, path) = alias
        .split_once('=')
        .ok_or_else(|| Fail::new(format!("--alias {alias}: ALIAS=PATH")))?;
      pairs.push((alias.to_string(), path.to_string()));
    }
    if let Some(file) = &self.aliases_from {
      let bad = || {
        Fail::new(format!(
          "{}: an object of alias → path, a list of {{\"path\", \"same_as\"}}, or a manifest whose entries list \
           \"aliases\"",
          file.display()
        ))
      };
      let manifest = json_file(file)?;
      let lists = match &manifest {
        Value::Object(top) if top.contains_key("entries") => top["entries"]
          .as_array()
          .ok_or_else(bad)?
          .iter()
          .filter_map(|entry| entry.get("aliases").cloned())
          .collect(),
        Value::Object(top) if top.contains_key("aliases") => vec![top["aliases"].clone()],
        other => vec![other.clone()],
      };
      for list in lists {
        match list {
          Value::Object(map) => {
            for (alias, path) in map {
              pairs.push((alias, path.as_str().ok_or_else(bad)?.to_string()));
            }
          }
          Value::Array(items) => {
            for item in items {
              let (Some(alias), Some(path)) = (
                item.get("path").and_then(Value::as_str),
                item.get("same_as").and_then(Value::as_str),
              ) else {
                return Err(bad());
              };
              pairs.push((alias.to_string(), path.to_string()));
            }
          }
          _ => return Err(bad()),
        }
      }
    }
    let mut aliases = BTreeMap::new();
    for (alias, path) in pairs {
      if let Some(before) = aliases.insert(alias.clone(), path.clone())
        && before != path
      {
        return Err(Fail::new(format!(
          "The alias {alias} names both {before} and {path}"
        )));
      }
    }
    Ok(aliases)
  }
}

fn json_file(file: &Path) -> Result<Value, Fail> {
  let text =
    std::fs::read_to_string(file).map_err(|err| Fail::new(format!("{}: {err}", file.display())))?;
  serde_json::from_str(&text).map_err(|err| Fail::new(format!("{}: {err}", file.display())))
}

pub fn init(ctx: &Ctx, dir: &Path, name: &str, force: bool) -> Result<Done, Fail> {
  let files = template(name)?;
  let existing = match std::fs::read_dir(dir) {
    Ok(entries) => entries
      .filter_map(|entry| entry.ok())
      .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
      .count(),
    Err(err) if err.kind() == std::io::ErrorKind::NotFound => 0,
    Err(err) => return Err(Fail::new(format!("{}: {err}", dir.display()))),
  };
  if existing > 0 && !force {
    return Err(Fail::new(format!(
      "{} isn't empty (--force writes over it)",
      dir.display()
    )));
  }
  for (path, file) in &files {
    let full = dir.join(path);
    if let Some(parent) = full.parent() {
      std::fs::create_dir_all(parent)
        .map_err(|err| Fail::new(format!("{}: {err}", parent.display())))?;
    }
    std::fs::write(&full, &file.body)
      .map_err(|err| Fail::new(format!("{}: {err}", full.display())))?;
  }
  let paths = files.keys().cloned().collect::<Vec<_>>();
  let absolute = std::path::absolute(dir).unwrap_or_else(|_| dir.to_path_buf());
  Ok(Done::new(
    vec![
      format!(
        "Wrote {} files to {}: {}",
        paths.len(),
        dir.display(),
        paths.join(", ")
      ),
      format!("Edit them, then: noshi site publish {}", dir.display()),
    ],
    json!({ "dir": absolute.display().to_string(), "files": paths, "network": ctx.network()? }),
  ))
}

/// A site version's ids from its plan: the root, the commit, and every file by path (the commit's tree resolved).
fn version_ids(plan: &Plan) -> Result<(String, String, Map<String, Value>), Fail> {
  let commit = plan
    .inscriptions
    .iter()
    .find(|i| i.op.as_deref() == Some("commit"))
    .ok_or_else(|| Fail::new("The plan has no commit").code("bug"))?;
  let root = commit
    .parent
    .clone()
    .ok_or_else(|| Fail::new("The commit has no root").code("bug"))?;
  let files = commit
    .body
    .as_ref()
    .and_then(|op| op["tree"].as_object())
    .map(|tree| {
      tree
        .iter()
        .filter_map(|(path, reference)| {
          Some((
            path.clone(),
            Value::from(resolve_ref(reference.as_str()?, &commit.id)?),
          ))
        })
        .collect()
    })
    .unwrap_or_default();
  Ok((root, commit.id.clone(), files))
}

fn urls(ni: &Ni, root: &str) -> Vec<String> {
  let endpoints = ni.endpoints();
  let mut urls = Vec::new();
  if let Some(ord) = &endpoints.ord {
    urls.push(format!("{ord}/content/{root}"));
  }
  if let Some(indexer) = &endpoints.indexer {
    urls.push(format!("{indexer}/ni/{root}/"));
  }
  urls
}

pub async fn publish(
  ctx: &Ctx,
  dir: &Path,
  request: Publish,
  name: Option<String>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let name = name.as_deref().map(name_arg).transpose()?;
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let request = Publish {
    point_name: name.clone(),
    ..request
  };
  let requested = request.rings.clone().unwrap_or_default();
  let plan = ni.plan_site_publish_dir(dir, request, &options).await?;
  let (root, commit, files) = version_ids(&plan)?;
  // the name pointed at the site in the same plan, and its set
  let set = name.zip(
    plan
      .inscriptions
      .iter()
      .find(|i| i.op.as_deref() == Some("set")),
  );
  let mut json = Map::new();
  json.insert("root".into(), root.clone().into());
  json.insert("commit".into(), commit.clone().into());
  json.insert("files".into(), Value::Object(files));
  if let Some((name, set)) = &set {
    json.insert("name".into(), name.clone().into());
    json.insert("set".into(), set.id.clone().into());
  }
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let urls = urls(&ni, &root);
      let mut lines = vec![
        format!("Published. Site root: {root}"),
        format!("  version   {commit}"),
      ];
      if let Some((name, set)) = &set {
        lines.push(format!("  name      {name} points at it: {}", set.id));
      }
      lines.extend(urls.iter().map(|url| format!("  open      {url}")));
      lines.push(
        "  Check the link after confirmation and indexing. Do not republish while waiting.".into(),
      );
      if !requested.is_empty() {
        lines.push("  Public neighborhoods include the site on confirmation. Independent rings must also list it.".into());
        json.insert("requestedRings".into(), requested.into());
      }
      json.insert("urls".into(), urls.into());
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

/// A site's root: an id, a folder published with noshi, or (when an indexer resolves it) a name.
pub async fn root_of(ctx: &Ctx, ni: &Ni, site: &str, what: &str) -> Result<String, Fail> {
  if site.is_empty() {
    return Err(Fail::new(format!(
      "{what}: which site? (a folder published with noshi, or a root inscription id)"
    )));
  }
  if is_inscription_id(site) {
    return Ok(site.into());
  }
  let path = Path::new(site);
  if path.is_dir() {
    let state = read_state(path)?;
    let Some(root) = state.root else {
      return Err(Fail::new(format!(
        "{site} is not a site root id or a published site folder"
      )));
    };
    let network = ctx.network()?;
    if state.network.as_deref() != Some(network.as_str()) {
      return Err(Fail::new(format!(
        "{site} was published on {}",
        state.network.as_deref().unwrap_or("another network")
      )));
    }
    return Ok(root);
  }
  if let Some(name) = ni_protocol::normalize_name(site)
    && ni.chain().ni.is_some()
    && let Some(info) = ni.name(&name).await?
    && let Some(set) = info.set
  {
    return Ok(set.site);
  }
  Err(Fail::new(format!(
    "{site} is not a site root id or a published site folder"
  )))
}

pub async fn log(ctx: &Ctx, site: &str) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let root = root_of(ctx, &ni, site, "noshi site log").await?;
  ni.chain().ord()?;
  let versions = ni.versions(&root).await?;
  let mut lines = Vec::new();
  let mut json = Vec::new();
  for version in &versions {
    let (message, files) = match &version.op {
      Op::Commit { message, tree, .. } => (message.clone(), tree.len()),
      _ => (None, 0),
    };
    let number = version.number.unwrap_or_default();
    lines.push(format!(
      "v{:<4} {}  block {}  {files} files{}",
      number,
      version.id,
      version.height,
      message
        .as_ref()
        .map(|m| format!("  \"{m}\""))
        .unwrap_or_default()
    ));
    json.push(json!({
      "id": version.id, "number": number, "height": version.height, "message": message, "files": files,
    }));
  }
  if lines.is_empty() {
    lines.push("No versions yet.".into());
  }
  Ok(Done::new(lines, json!({ "root": root, "versions": json })))
}

/// noshi site list: the sites this wallet holds (their roots, by the mirror's owner index), each with its newest version
/// and the names pointing at it.
pub async fn list(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let held = crate::browse::held(&ni).await?;
  let api = ni.chain().ni()?;
  let mut lines = Vec::new();
  let mut sites = Vec::new();
  for root in &held.sites {
    let info = api.site_info(root, "").await?;
    let newest = info.as_ref().and_then(|info| info.versions.last());
    let names = info
      .as_ref()
      .map(|info| info.names.clone())
      .unwrap_or_default();
    lines.push(format!(
      "{}  {}{}",
      escaped(root),
      match newest {
        Some(version) => format!(
          "v{}  block {}{}",
          version.number,
          version.height,
          version
            .message
            .as_ref()
            .map(|m| format!("  \"{}\"", escaped(m)))
            .unwrap_or_default()
        ),
        None => "no versions yet".into(),
      },
      match names.is_empty() {
        true => String::new(),
        false => format!(
          "  {}",
          names
            .iter()
            .map(|n| escaped(n))
            .collect::<Vec<_>>()
            .join(", ")
        ),
      }
    ));
    sites.push(json!({
      "root": root, "names": names,
      "versions": info.as_ref().map_or(0, |info| info.versions.len()),
      "newest": newest.map(|v| json!({ "id": v.id, "number": v.number, "height": v.height, "message": v.message })),
    }));
  }
  if lines.is_empty() {
    lines.push("This wallet holds no sites yet (noshi site publish <folder> makes one)".into());
  }
  Ok(Done::new(lines, json!({ "sites": sites })))
}

pub async fn restore(
  ctx: &Ctx,
  site: &str,
  version: u64,
  rings: Vec<String>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  let root = root_of(ctx, &ni, site, "noshi site restore").await?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_site_restore(
      &root,
      version,
      (!rings.is_empty()).then_some(rings),
      &options,
    )
    .await?;
  let (root, commit, files) = version_ids(&plan)?;
  let mut json = Map::new();
  json.insert("root".into(), root.clone().into());
  json.insert("version".into(), version.into());
  json.insert("commit".into(), commit.clone().into());
  json.insert("files".into(), Value::Object(files));
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let urls = urls(&ni, &root);
      let mut lines = vec![
        format!("Restored version {version} of {root} as its newest"),
        format!("  version   {commit}"),
      ];
      lines.extend(urls.iter().map(|url| format!("  open      {url}")));
      lines.push(
        "  Check the link after confirmation and indexing. Do not republish while waiting.".into(),
      );
      json.insert("urls".into(), urls.into());
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}
