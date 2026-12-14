// Planning one new version of a site, before any key or network is involved (ni-protocol's planVersion): which files
// to inscribe, which to reuse, and the commit op. Inscription 0 is the commit (a child of the root), inscriptions 1,
// 2, … are the new files, which the tree names as i1, i2, …. And site folders as the `ni` CLI reads them, with the
// `.ni.json` that remembers a folder's site.

use {
  crate::error::{Error, Result},
  bitcoin::hashes::{Hash, sha256},
  ni_protocol::{
    MAX_TREE_ENTRIES, Op, commit_op, content_type_for, encode_op, is_inscription_id,
    normalize_path, resolve_ref,
  },
  serde::{Deserialize, Serialize},
  std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::Path,
  },
};

/// A 3.5" floppy: the size GeoCities-style sites are meant to fit (PROTOCOL.md, open question 5).
pub const FLOPPY: usize = 1_474_560;

/// The site's root page is HTML, so it shows up in ord's /collections (JSON wouldn't).
pub const HTML: &str = "text/html;charset=utf-8";

/// ni-sites' router page (packages/sites, routerHtml()): every new site's root, which shows the newest version on any
/// ord gateway. A copy, kept the same by packages/sites/tools/rust-assets.mjs (its test fails when they drift).
pub const ROUTER_HTML: &str = include_str!("../assets/router.html");

/// A template: its name, and each file's path and bytes.
pub type Template = (&'static str, &'static [(&'static str, &'static [u8])]);

/// The starter templates of `noshi site init` (packages/sites/templates), copied the same way.
pub const TEMPLATES: [Template; 4] = [
  (
    "fan",
    &[
      (
        "css/style.css",
        include_bytes!("../assets/templates/fan/css/style.css"),
      ),
      (
        "favicon.ico",
        include_bytes!("../assets/templates/fan/favicon.ico"),
      ),
      (
        "guestbook.html",
        include_bytes!("../assets/templates/fan/guestbook.html"),
      ),
      (
        "index.html",
        include_bytes!("../assets/templates/fan/index.html"),
      ),
    ],
  ),
  (
    "home",
    &[
      (
        "about.html",
        include_bytes!("../assets/templates/home/about.html"),
      ),
      (
        "css/style.css",
        include_bytes!("../assets/templates/home/css/style.css"),
      ),
      (
        "favicon.ico",
        include_bytes!("../assets/templates/home/favicon.ico"),
      ),
      (
        "guestbook.html",
        include_bytes!("../assets/templates/home/guestbook.html"),
      ),
      (
        "img/bg.gif",
        include_bytes!("../assets/templates/home/img/bg.gif"),
      ),
      (
        "index.html",
        include_bytes!("../assets/templates/home/index.html"),
      ),
    ],
  ),
  (
    "links",
    &[
      (
        "css/style.css",
        include_bytes!("../assets/templates/links/css/style.css"),
      ),
      (
        "favicon.ico",
        include_bytes!("../assets/templates/links/favicon.ico"),
      ),
      (
        "index.html",
        include_bytes!("../assets/templates/links/index.html"),
      ),
    ],
  ),
  (
    "recipes",
    &[
      (
        "css/style.css",
        include_bytes!("../assets/templates/recipes/css/style.css"),
      ),
      (
        "favicon.ico",
        include_bytes!("../assets/templates/recipes/favicon.ico"),
      ),
      (
        "guestbook.html",
        include_bytes!("../assets/templates/recipes/guestbook.html"),
      ),
      (
        "index.html",
        include_bytes!("../assets/templates/recipes/index.html"),
      ),
      (
        "pie.html",
        include_bytes!("../assets/templates/recipes/pie.html"),
      ),
    ],
  ),
];

/// A starter template's files, by path (sorted), with their content types.
pub fn template(name: &str) -> Result<BTreeMap<String, SiteFile>> {
  let (_, files) = TEMPLATES.iter().find(|(n, _)| *n == name).ok_or_else(|| {
    Error::invalid(format!(
      "No template \"{name}\" (have: {})",
      TEMPLATES.map(|(n, _)| n).join(", ")
    ))
  })?;
  Ok(
    files
      .iter()
      .map(|(path, body)| {
        (
          path.to_string(),
          SiteFile {
            body: body.to_vec(),
            content_type: Some(content_type_for(path).into()),
          },
        )
      })
      .collect(),
  )
}

/// SHA-256 of a file's bytes as lowercase hex: the key for reuse.
pub fn sha256_hex(bytes: &[u8]) -> String {
  sha256::Hash::hash(bytes).to_string()
}

/// One file of a site.
#[derive(Clone, Debug, PartialEq)]
pub struct SiteFile {
  pub body: Vec<u8>,
  /// by extension when None (content_type_for)
  pub content_type: Option<String>,
}

/// A version of a site: a commit child of its root.
#[derive(Clone, Debug, PartialEq)]
pub struct Version {
  pub id: String,
  pub height: u32,
  /// counted from the oldest valid commit; None when only HEAD was read
  pub number: Option<u64>,
  pub op: Op,
}

impl Version {
  /// The version's tree with every ref resolved to an absolute id.
  pub fn files(&self) -> BTreeMap<String, String> {
    let Op::Commit { tree, .. } = &self.op else {
      return BTreeMap::new();
    };
    tree
      .iter()
      .filter_map(|(path, reference)| Some((path.clone(), resolve_ref(reference, &self.id)?)))
      .collect()
  }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Role {
  Commit,
  File,
}

/// An inscription of a version: the commit, or a new file.
#[derive(Clone, Debug, PartialEq)]
pub struct VersionInscription {
  pub role: Role,
  pub path: Option<String>,
  pub content_type: String,
  pub body: Vec<u8>,
}

/// What planVersion decides.
#[derive(Clone, Debug, PartialEq)]
pub struct VersionPlan {
  /// the commit first, then the new files in tree order
  pub inscriptions: Vec<VersionInscription>,
  pub op: Op,
  /// paths compared with HEAD
  pub added: Vec<String>,
  pub changed: Vec<String>,
  pub removed: Vec<String>,
  /// paths whose file is already on-chain
  pub reused: Vec<String>,
  /// paths that name another path's file (Publish.aliases): alias → that path
  pub aliases: BTreeMap<String, String>,
  /// webrings the version lists that HEAD didn't (joining them), and those HEAD listed that it doesn't (leaving)
  pub joined: Vec<String>,
  pub left: Vec<String>,
  pub bytes: usize,
}

/// planVersion: the next version of a site. A file is reused when HEAD has the same path with the same hash, or
/// when `known` has its hash. `known` is keyed by content alone, so only list inscriptions whose content type is the
/// one these files would get. New files with the same bytes and content type are inscribed once and share one ref.
/// A version with HEAD's files and other webrings is a version too (joining or leaving a ring): only its commit is
/// inscribed. The same files and the same rings are nothing to publish.
pub fn plan_version(
  files: &BTreeMap<String, SiteFile>,
  head: Option<&Version>,
  head_hashes: &HashMap<String, String>,
  known: &HashMap<String, String>,
  message: Option<String>,
  rings: Option<Vec<String>>,
) -> Result<VersionPlan> {
  plan_version_with(
    files,
    &BTreeMap::new(),
    head,
    head_hashes,
    known,
    message,
    rings,
  )
}

/// plan_version with aliases: more paths, each naming a file of `files` by its path, which get that file's id or
/// same-transaction ref in the tree. An alias can't be a file's own path, can't name another alias or a path the site
/// hasn't got, and counts toward the tree's 1,000 entries.
pub fn plan_version_with(
  files: &BTreeMap<String, SiteFile>,
  aliases: &BTreeMap<String, String>,
  head: Option<&Version>,
  head_hashes: &HashMap<String, String>,
  known: &HashMap<String, String>,
  message: Option<String>,
  rings: Option<Vec<String>>,
) -> Result<VersionPlan> {
  for (alias, path) in aliases {
    if normalize_path(alias) != Some(alias.as_str()) {
      return Err(Error::invalid(format!(
        "\"{alias}\" can't be a site path (see PROTOCOL.md, commit)"
      )));
    }
    if files.contains_key(alias) {
      return Err(Error::invalid(format!(
        "{alias} is a file of the site already, so it can't also be an alias"
      )));
    }
    if aliases.contains_key(path) {
      return Err(Error::invalid(format!(
        "{alias} names {path}, which is an alias itself: name the file's own path"
      )));
    }
    if !files.contains_key(path) {
      return Err(Error::invalid(format!(
        "{alias} names {path}, which isn't a file of the site"
      )));
    }
  }
  if files.len() + aliases.len() > MAX_TREE_ENTRIES {
    return Err(Error::invalid(format!(
      "More than {MAX_TREE_ENTRIES} paths, aliases included"
    )));
  }
  let head_tree = match head {
    None => BTreeMap::new(),
    Some(head) => {
      if !matches!(head.op, Op::Commit { .. }) {
        return Err(Error::invalid("head must be a commit op"));
      }
      if !is_inscription_id(&head.id) {
        return Err(Error::invalid("headId must be the inscription id of head"));
      }
      head.files()
    }
  };

  let mut tree = BTreeMap::new();
  let mut reused = Vec::new();
  let mut fresh: Vec<VersionInscription> = Vec::new();
  // content type + hash → ref, so identical new files are inscribed once
  let mut fresh_ref: HashMap<(String, String), String> = HashMap::new();
  for (path, file) in files {
    if normalize_path(path) != Some(path.as_str()) {
      return Err(Error::invalid(format!("\"{path}\" is not a valid path")));
    }
    let content_type = file
      .content_type
      .clone()
      .unwrap_or_else(|| content_type_for(path).into());
    if content_type.is_empty() {
      return Err(Error::invalid(format!(
        "files[\"{path}\"].contentType must be a string"
      )));
    }
    let sha256 = sha256_hex(&file.body);
    let id = match (head_tree.get(path), head_hashes.get(path)) {
      (Some(id), Some(hash)) if *hash == sha256 => Some(id.clone()),
      _ => match known.get(&sha256) {
        Some(id) if !is_inscription_id(id) => {
          return Err(Error::invalid(format!(
            "known[\"{sha256}\"] must be an inscription id"
          )));
        }
        other => other.cloned(),
      },
    };
    if let Some(id) = id {
      tree.insert(path.clone(), id);
      reused.push(path.clone());
      continue;
    }
    let reference = fresh_ref
      .entry((content_type.clone(), sha256))
      .or_insert_with(|| {
        fresh.push(VersionInscription {
          role: Role::File,
          path: Some(path.clone()),
          content_type,
          body: file.body.clone(),
        });
        format!("i{}", fresh.len())
      })
      .clone();
    tree.insert(path.clone(), reference);
  }
  // each alias takes its file's id or ref, and is reused when that file is
  for (alias, path) in aliases {
    let reference = tree[path].clone();
    if reused.contains(path) {
      reused.push(alias.clone());
    }
    tree.insert(alias.clone(), reference);
  }
  reused.sort();

  let added = tree
    .keys()
    .filter(|p| !head_tree.contains_key(*p))
    .cloned()
    .collect::<Vec<_>>();
  let changed = tree
    .keys()
    .filter(|p| head_tree.get(*p).is_some_and(|id| tree.get(*p) != Some(id)))
    .cloned()
    .collect::<Vec<_>>();
  let removed = head_tree
    .keys()
    .filter(|p| !tree.contains_key(*p))
    .cloned()
    .collect::<Vec<_>>();
  let (joined, left) = ring_changes(head, rings.as_deref());
  if head.is_some()
    && added.is_empty()
    && changed.is_empty()
    && removed.is_empty()
    && head_rings(head) == rings.clone().unwrap_or_default()
  {
    return Err(Error::NothingToPublish);
  }

  let op = commit_op(tree, head.map(|h| h.id.clone()), message, rings)?;
  let mut inscriptions = vec![VersionInscription {
    role: Role::Commit,
    path: None,
    content_type: "application/json".into(),
    body: encode_op(&op)?,
  }];
  inscriptions.extend(fresh);
  let bytes = inscriptions.iter().map(|i| i.body.len()).sum();
  Ok(VersionPlan {
    inscriptions,
    op,
    added,
    changed,
    removed,
    reused,
    aliases: aliases.clone(),
    joined,
    left,
    bytes,
  })
}

/// The webrings a version lists (PROTOCOL.md, commit: `rings`), none when it lists none.
pub fn head_rings(head: Option<&Version>) -> Vec<String> {
  match head.map(|h| &h.op) {
    Some(Op::Commit {
      rings: Some(rings), ..
    }) => rings.clone(),
    _ => Vec::new(),
  }
}

/// The rings `rings` lists that HEAD doesn't, and those HEAD lists that it doesn't, each in its list's order.
fn ring_changes(head: Option<&Version>, rings: Option<&[String]>) -> (Vec<String>, Vec<String>) {
  let before = head_rings(head);
  let after = rings.unwrap_or_default();
  (
    after
      .iter()
      .filter(|r| !before.contains(r))
      .cloned()
      .collect(),
    before
      .iter()
      .filter(|r| !after.contains(r))
      .cloned()
      .collect(),
  )
}

/// A site's next version with HEAD's files as they are and another list of webrings: joining or leaving a ring
/// without touching a file. The tree is HEAD's, every ref resolved to its full id (a tree may name any inscription,
/// PROTOCOL.md, commit), so the commit is the only inscription. The same rings as HEAD's are nothing to publish.
pub fn plan_ring_version(
  head: &Version,
  message: Option<String>,
  rings: Vec<String>,
) -> Result<VersionPlan> {
  if !matches!(head.op, Op::Commit { .. }) {
    return Err(Error::invalid("head must be a commit op"));
  }
  if !is_inscription_id(&head.id) {
    return Err(Error::invalid("headId must be the inscription id of head"));
  }
  let (joined, left) = ring_changes(Some(head), Some(&rings));
  if head_rings(Some(head)) == rings {
    return Err(Error::NothingToPublish);
  }
  let tree = head.files();
  let reused = tree.keys().cloned().collect();
  let op = commit_op(
    tree,
    Some(head.id.clone()),
    message,
    // a version that lists no ring says none, as a first version without --ring does
    (!rings.is_empty()).then_some(rings),
  )?;
  let body = encode_op(&op)?;
  Ok(VersionPlan {
    bytes: body.len(),
    inscriptions: vec![VersionInscription {
      role: Role::Commit,
      path: None,
      content_type: "application/json".into(),
      body,
    }],
    op,
    added: Vec::new(),
    changed: Vec::new(),
    removed: Vec::new(),
    reused,
    aliases: BTreeMap::new(),
    joined,
    left,
  })
}

/// What one reveal of a version's files may weigh in envelopes, of the 400,000 WU a standard transaction may: the rest
/// is margin for the transaction around them and for file_weight's estimate. It also keeps such a reveal under
/// 85,000 vB, so it and a small pair stay within the 101,000 vB a node lets an unconfirmed transaction and its
/// descendants weigh (Litecoin Core's -limitdescendantsize, as Bitcoin Core's).
pub const FILES_ROOM: usize = 340_000;

/// About what an inscription's envelope weighs in a reveal's witness (a byte each): its body, a push for every 520
/// bytes of it, its content type, and the envelope's own opcodes, tags and pointer, generously.
pub fn file_weight(inscription: &VersionInscription) -> usize {
  let body = inscription.body.len();
  body + body.div_ceil(520) * 3 + inscription.content_type.len() + 48
}

/// A version too big for one standard reveal, split as ord's practice is for a set that big: several batches, each a
/// standard transaction. Its new files are packed greedily by size, largest first, each into the first batch with room
/// (first-fit decreasing), and each batch lists its files by their index in `version.inscriptions`, in tree order.
/// None when the whole version, commit and files, fits in one reveal, as most do; then it goes as before, all at once.
pub fn file_batches(version: &VersionPlan) -> Result<Option<Vec<Vec<usize>>>> {
  let whole = version.inscriptions.iter().map(file_weight).sum::<usize>();
  if whole <= FILES_ROOM {
    return Ok(None);
  }
  let mut files = version
    .inscriptions
    .iter()
    .enumerate()
    .filter(|(_, inscription)| inscription.role == Role::File)
    .map(|(i, inscription)| (i, file_weight(inscription)))
    .collect::<Vec<_>>();
  if let Some((i, weight)) = files.iter().find(|(_, weight)| *weight > FILES_ROOM) {
    let path = version.inscriptions[*i].path.as_deref().unwrap_or("a file");
    return Err(Error::invalid(format!(
      "{path} weighs about {weight} WU in a reveal, more than one standard transaction holds of files \
       ({FILES_ROOM} WU of 400,000): make it smaller, or inscribe it with ord past the standard limit and reuse it"
    )));
  }
  files.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
  let mut batches: Vec<(usize, Vec<usize>)> = Vec::new();
  for (i, weight) in files {
    match batches
      .iter_mut()
      .find(|(used, _)| used + weight <= FILES_ROOM)
    {
      Some((used, batch)) => {
        *used += weight;
        batch.push(i);
      }
      None => batches.push((weight, vec![i])),
    }
  }
  let mut batches = batches
    .into_iter()
    .map(|(_, mut batch)| {
      batch.sort_unstable();
      batch
    })
    .collect::<Vec<_>>();
  batches.sort_by_key(|batch| batch[0]);
  Ok(Some(batches))
}

/// The version once its new files are inscribed in reveals of their own (file_batches): the commit alone, its tree
/// naming each of them by its full id (`ids`, by index in `version.inscriptions`) where it said `i<n>`. Aliases name the
/// same ids. A tree may hold any inscription's id (PROTOCOL.md, commit), so nothing else changes.
pub fn named_by_id(version: &VersionPlan, ids: &HashMap<usize, String>) -> Result<VersionPlan> {
  let Op::Commit {
    tree,
    parent,
    message,
    rings,
  } = &version.op
  else {
    return Err(Error::bug("a version's op is a commit"));
  };
  let tree = tree
    .iter()
    .map(|(path, reference)| {
      let id = match reference.strip_prefix('i').map(str::parse::<usize>) {
        Some(Ok(n)) if !is_inscription_id(reference) => ids
          .get(&n)
          .cloned()
          .ok_or_else(|| Error::bug(format!("no id for {path} ({reference})")))?,
        _ => reference.clone(),
      };
      Ok((path.clone(), id))
    })
    .collect::<Result<BTreeMap<_, _>>>()?;
  let op = commit_op(tree, parent.clone(), message.clone(), rings.clone())?;
  Ok(VersionPlan {
    inscriptions: vec![VersionInscription {
      role: Role::Commit,
      path: None,
      content_type: "application/json".into(),
      body: encode_op(&op)?,
    }],
    op,
    ..version.clone()
  })
}

/// A site folder as files: everything under it by relative path, with its content type. Dotfiles and dot-folders
/// (.ni.json, .git, .DS_Store) and node_modules are skipped; a symlink is refused (it could reach outside the folder).
pub fn read_site_dir(dir: &Path) -> Result<(BTreeMap<String, SiteFile>, usize)> {
  let mut files = BTreeMap::new();
  let mut bytes = 0;
  walk(dir, dir, &mut files, &mut bytes)?;
  if files.is_empty() {
    return Err(Error::file(dir, "has no files"));
  }
  if !files.contains_key("index.html") {
    return Err(Error::file(
      dir,
      "has no index.html (the page a site opens with)",
    ));
  }
  Ok((files, bytes))
}

fn walk(
  root: &Path,
  folder: &Path,
  files: &mut BTreeMap<String, SiteFile>,
  bytes: &mut usize,
) -> Result<()> {
  let mut entries = fs::read_dir(folder)
    .map_err(|err| Error::file(folder, err))?
    .collect::<std::io::Result<Vec<_>>>()
    .map_err(|err| Error::file(folder, err))?;
  entries.sort_by_key(|entry| entry.file_name());
  for entry in entries {
    let name = entry.file_name().to_string_lossy().into_owned();
    if name.starts_with('.') || name == "node_modules" {
      continue;
    }
    let full = entry.path();
    let kind = fs::symlink_metadata(&full).map_err(|err| Error::file(&full, err))?;
    if kind.is_symlink() {
      return Err(Error::file(&full, "is a symlink; copy the file in instead"));
    }
    if kind.is_dir() {
      walk(root, &full, files, bytes)?;
      continue;
    }
    if !kind.is_file() {
      continue;
    }
    let path = full
      .strip_prefix(root)
      .expect("under the root")
      .components()
      .map(|c| c.as_os_str().to_string_lossy())
      .collect::<Vec<_>>()
      .join("/");
    if normalize_path(&path) != Some(path.as_str()) {
      return Err(Error::invalid(format!(
        "\"{path}\" can't be a site path (see PROTOCOL.md, commit)"
      )));
    }
    let body = fs::read(&full).map_err(|err| Error::file(&full, err))?;
    if body.is_empty() {
      return Err(Error::invalid(format!(
        "{path} is empty; ord can't serve an empty file"
      )));
    }
    *bytes += body.len();
    files.insert(
      path.clone(),
      SiteFile {
        body,
        content_type: Some(content_type_for(&path).into()),
      },
    );
    if files.len() > MAX_TREE_ENTRIES {
      return Err(Error::invalid(format!(
        "More than {MAX_TREE_ENTRIES} files"
      )));
    }
  }
  Ok(())
}

/// A version sent but maybe not in a block yet.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Pending {
  pub commit: String,
  pub reveal: String,
}

/// What a site folder's `.ni.json` remembers (the `ni` CLI's format): its network, root, last version and files.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SiteState {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub network: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub root: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub commit: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub files: Option<BTreeMap<String, String>>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub pending: Option<Pending>,
}

const STATE: &str = ".ni.json";

/// A folder's `.ni.json`, or an empty state for a new site.
pub fn read_state(dir: &Path) -> Result<SiteState> {
  match fs::read(dir.join(STATE)) {
    Ok(bytes) => serde_json::from_slice(&bytes).map_err(|err| Error::file(dir.join(STATE), err)),
    Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(SiteState::default()),
    Err(err) => Err(Error::file(dir.join(STATE), err)),
  }
}

pub fn write_state(dir: &Path, state: &SiteState) -> Result<()> {
  crate::store::write_json_file(&dir.join(STATE), state)
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn router_and_templates() {
    assert!(ROUTER_HTML.contains("data-ni-router"));
    let home = template("home").unwrap();
    assert_eq!(
      home.keys().collect::<Vec<_>>(),
      [
        "about.html",
        "css/style.css",
        "favicon.ico",
        "guestbook.html",
        "img/bg.gif",
        "index.html"
      ]
    );
    assert_eq!(
      TEMPLATES.map(|(name, _)| name),
      ["fan", "home", "links", "recipes"]
    );
    assert_eq!(
      home["img/bg.gif"].content_type.as_deref(),
      Some("image/gif")
    );
    assert!(template("nope").is_err());
    // every file in assets/templates is compiled in
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("assets/templates");
    for (name, files) in TEMPLATES {
      let (on_disk, _) = read_site_dir(&dir.join(name)).unwrap();
      assert_eq!(
        on_disk.keys().collect::<Vec<_>>(),
        files.iter().map(|(p, _)| p).collect::<Vec<_>>()
      );
      for (path, body) in files {
        assert_eq!(on_disk[*path].body, *body, "{name}/{path}");
      }
    }
  }

  fn files(pairs: &[(&str, &str)]) -> BTreeMap<String, SiteFile> {
    pairs
      .iter()
      .map(|(path, body)| {
        (
          path.to_string(),
          SiteFile {
            body: body.as_bytes().to_vec(),
            content_type: None,
          },
        )
      })
      .collect()
  }

  #[test]
  fn a_version_too_big_for_one_reveal_is_split_into_batches() {
    // a small site goes as before: no batches
    let small = plan_version(
      &files(&[("index.html", "<h1>hi</h1>")]),
      None,
      &HashMap::new(),
      &HashMap::new(),
      None,
      None,
    )
    .unwrap();
    assert_eq!(file_batches(&small).unwrap(), None);

    // 1 MB in files of 150, 120, 100, 90 and 60 KB (twice each), and an alias
    let kb = |n: usize, c: char| c.to_string().repeat(n * 1000);
    let mut site = BTreeMap::new();
    for (i, size) in [150, 120, 100, 90, 60, 150, 120, 100, 90, 60]
      .iter()
      .enumerate()
    {
      site.insert(
        format!("f{i}.html"),
        SiteFile {
          body: kb(*size, char::from(b'a' + i as u8)).into_bytes(),
          content_type: None,
        },
      );
    }
    let aliases = BTreeMap::from([("same.html".to_string(), "f0.html".to_string())]);
    let version = plan_version_with(
      &site,
      &aliases,
      None,
      &HashMap::new(),
      &HashMap::new(),
      None,
      None,
    )
    .unwrap();
    let batches = file_batches(&version).unwrap().unwrap();
    // largest first, each into the first batch with room: every file once, every batch within the room
    let mut all = batches.concat();
    all.sort_unstable();
    assert_eq!(all, (1..=10).collect::<Vec<_>>());
    for batch in &batches {
      let weight = batch
        .iter()
        .map(|i| file_weight(&version.inscriptions[*i]))
        .sum::<usize>();
      assert!(weight <= FILES_ROOM, "{weight}");
      assert!(batch.windows(2).all(|w| w[0] < w[1]), "in tree order");
    }
    assert_eq!(batches.len(), 4);

    // the commit alone, naming every file (and the alias) by its full id
    let ids = (1..=10)
      .map(|i| (i, format!("{}i{}", "e".repeat(64), i)))
      .collect::<HashMap<_, _>>();
    let named = named_by_id(&version, &ids).unwrap();
    assert_eq!(named.inscriptions.len(), 1);
    assert_eq!(named.inscriptions[0].role, Role::Commit);
    let Op::Commit { tree, .. } = &named.op else {
      panic!()
    };
    assert_eq!(tree.len(), 11);
    assert!(tree.values().all(|id| is_inscription_id(id)));
    assert_eq!(tree["same.html"], tree["f0.html"]);
    assert_eq!(named.added, version.added);

    // a file no reveal can hold is refused, by name
    let huge = files(&[("big.bin", &"x".repeat(FILES_ROOM))]);
    let version = plan_version(&huge, None, &HashMap::new(), &HashMap::new(), None, None).unwrap();
    let err = file_batches(&version).unwrap_err().to_string();
    assert!(err.contains("big.bin"), "{err}");
  }

  #[test]
  fn first_and_next_versions() {
    let v1 = plan_version(
      &files(&[
        ("index.html", "<h1>hi</h1>"),
        ("a.html", "same"),
        ("b.html", "same"),
      ]),
      None,
      &HashMap::new(),
      &HashMap::new(),
      Some("first".into()),
      None,
    )
    .unwrap();
    // identical new files share one inscription; i1 is the first new file in tree order
    assert_eq!(v1.inscriptions.len(), 3);
    assert_eq!(
      String::from_utf8(v1.inscriptions[0].body.clone()).unwrap(),
      r#"{"p":"ni","op":"commit","tree":{"a.html":"i1","b.html":"i1","index.html":"i2"},"message":"first"}"#
    );
    assert_eq!(v1.added, ["a.html", "b.html", "index.html"]);

    let head = Version {
      id: format!("{}i0", "c".repeat(64)),
      height: 10,
      number: None,
      op: v1.op.clone(),
    };
    let hashes = head
      .files()
      .keys()
      .map(|p| (p.clone(), sha256_hex(b"same")))
      .collect::<HashMap<_, _>>();
    let v2 = plan_version(
      &files(&[("index.html", "<h1>bye</h1>"), ("a.html", "same")]),
      Some(&head),
      &hashes,
      &HashMap::new(),
      None,
      None,
    )
    .unwrap();
    assert_eq!(v2.reused, ["a.html"]);
    assert_eq!(v2.changed, ["index.html"]);
    assert_eq!(v2.removed, ["b.html"]);
    assert_eq!(v2.inscriptions.len(), 2);
    let Op::Commit { tree, parent, .. } = &v2.op else {
      panic!()
    };
    assert_eq!(tree["a.html"], format!("{}i1", "c".repeat(64)));
    assert_eq!(tree["index.html"], "i1");
    assert_eq!(parent.as_deref(), Some(head.id.as_str()));
    assert!(matches!(
      plan_version(
        &files(&[
          ("a.html", "same"),
          ("b.html", "same"),
          ("index.html", "<h1>hi</h1>")
        ]),
        Some(&head),
        &{
          let mut h = hashes.clone();
          h.insert("index.html".into(), sha256_hex(b"<h1>hi</h1>"));
          h
        },
        &HashMap::new(),
        None,
        None
      ),
      Err(Error::NothingToPublish)
    ));
  }

  /// Joining or leaving a webring is a version of its own: the same files, other rings, only the commit inscribed.
  #[test]
  fn a_version_that_changes_only_its_rings() {
    let ring = |c: &str| format!("{}i0", c.repeat(64));
    let site = files(&[("index.html", "<h1>hi</h1>"), ("a.html", "same")]);
    let v1 = plan_version(
      &site,
      None,
      &HashMap::new(),
      &HashMap::new(),
      None,
      Some(vec![ring("1")]),
    )
    .unwrap();
    assert_eq!(v1.joined, [ring("1")]);
    let head = Version {
      id: format!("{}i0", "c".repeat(64)),
      height: 10,
      number: None,
      op: v1.op.clone(),
    };
    let hashes = [
      ("index.html".to_string(), sha256_hex(b"<h1>hi</h1>")),
      ("a.html".to_string(), sha256_hex(b"same")),
    ]
    .into_iter()
    .collect::<HashMap<_, _>>();
    let next = |rings: Option<Vec<String>>| {
      plan_version(&site, Some(&head), &hashes, &HashMap::new(), None, rings)
    };
    // the same files and the same rings: nothing to publish
    assert!(matches!(
      next(Some(vec![ring("1")])),
      Err(Error::NothingToPublish)
    ));
    // another ring beside it: every file reused, the commit alone
    let joined = next(Some(vec![ring("1"), ring("2")])).unwrap();
    assert_eq!(joined.inscriptions.len(), 1);
    assert_eq!(joined.reused, ["a.html", "index.html"]);
    assert_eq!(
      (joined.joined.clone(), joined.left.clone()),
      (vec![ring("2")], vec![])
    );
    // no ring at all: it leaves the one it listed
    let left = next(None).unwrap();
    assert_eq!((left.joined, left.left), (vec![], vec![ring("1")]));
    let Op::Commit { rings, .. } = &left.op else {
      panic!()
    };
    assert_eq!(rings, &None);

    // from HEAD alone, without the files: its tree by full ids, its parent HEAD
    let only = plan_ring_version(&head, Some("Joined".into()), vec![ring("1"), ring("2")]).unwrap();
    assert_eq!(only.inscriptions.len(), 1);
    assert_eq!(only.inscriptions[0].role, Role::Commit);
    assert_eq!(only.joined, [ring("2")]);
    let Op::Commit {
      tree,
      parent,
      rings,
      message,
    } = &only.op
    else {
      panic!()
    };
    assert_eq!(tree, &head.files());
    assert!(tree.values().all(|id| is_inscription_id(id)));
    assert_eq!(parent.as_deref(), Some(head.id.as_str()));
    assert_eq!(rings.as_deref(), Some(&[ring("1"), ring("2")][..]));
    assert_eq!(message.as_deref(), Some("Joined"));
    // leaving the last ring says none
    let none = plan_ring_version(&head, None, Vec::new()).unwrap();
    assert_eq!(none.left, [ring("1")]);
    assert!(
      !String::from_utf8(none.inscriptions[0].body.clone())
        .unwrap()
        .contains("rings")
    );
    assert!(matches!(
      plan_ring_version(&head, None, vec![ring("1")]),
      Err(Error::NothingToPublish)
    ));
  }
}
