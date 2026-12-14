// Sites: each one is a folder. One the person opened stays where it is and is watched, so files they change in their
// own editor show up in the Files tab as they save; a template's or a blank one's is made under $NI_HOME/app/sites/<id>
// (the drafts, on disk). Publishing reads the folder as the `ni` CLI does, and its .ni.json remembers the site (root,
// newest version, files) in the CLI's format, so the CLI can publish the same folder.
//
// A file's state compares its sha256 with HEAD's file at the same path: HEAD is the newest version on the chain, or
// one sent and not in a block yet (.ni.json's `pending`). Paths are the protocol's (ni-protocol normalize_path), never
// a dotfile (.ni.json, .git) and never through a symlink, so nothing here reaches outside the folder.

use {
  crate::{
    desktop::{Desktop, write_atomic},
    error::{AppError, Result},
    shapes::{
      Changes, DeleteFileRequest, Event, FileContent, Name, NewSiteFrom, NewSiteRequest,
      PickedFile, PickedFolder, ReadFileRequest, RenameFileRequest, Ring, Site, SiteFile,
      SiteRequest, SiteSource, SiteVersion, Template, TemplateRequest, WriteFileRequest,
    },
  },
  base64::{Engine, engine::general_purpose::STANDARD as BASE64},
  ni_core::{
    browse::format_location,
    ni::Ni,
    site::{SiteState, TEMPLATES, read_state, sha256_hex},
  },
  ni_protocol::{Op, Pin, content_type_for, normalize_path},
  notify::{RecursiveMode, Watcher},
  serde::{Deserialize, Serialize},
  std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::SystemTime,
  },
  tokio::sync::mpsc,
};

const SITES: &str = "sites.json";
/// app/sites/<id>: the folders the app makes
const DRAFTS: &str = "sites";
/// app/hashes.json: sha256 of what this wallet inscribed, by id, known before ord has it
const HASHES: &str = "hashes.json";

/// Where a site's files came from.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Source {
  Template {
    template: String,
  },
  Blank,
  /// a folder the person opened, where it is
  Folder,
  /// files the person gave (dropped, or picked one by one), copied into the app's own folder
  Upload,
  /// a version of someone's site, copied into the app's own folder: where it came from, pinned
  Remix {
    from: String,
  },
}

/// One site in app/sites.json.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
  pub id: String,
  pub title: String,
  pub path: PathBuf,
  pub source: Source,
  pub network: String,
  pub created_at: String,
  /// webrings its first version lists, picked when it was made
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub rings: Vec<String>,
  /// a remix's files already on-chain, by sha256: its first publish reuses them instead of inscribing them again
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  pub known: BTreeMap<String, String>,
}

#[derive(Default, Serialize, Deserialize)]
struct Registry {
  sites: Vec<Entry>,
}

/// The folders being watched, and what changed in them.
pub struct Watching {
  watchers: Mutex<HashMap<String, notify::RecommendedWatcher>>,
  changes: mpsc::UnboundedSender<()>,
  pub(crate) changed: Mutex<Option<mpsc::UnboundedReceiver<()>>>,
  /// a file's sha256 while its size and time stay the same
  hashes: Mutex<HashMap<PathBuf, (SystemTime, u64, String)>>,
}

impl Default for Watching {
  fn default() -> Self {
    let (changes, changed) = mpsc::unbounded_channel();
    Self {
      watchers: Mutex::new(HashMap::new()),
      changes,
      changed: Mutex::new(Some(changed)),
      hashes: Mutex::new(HashMap::new()),
    }
  }
}

/// A folder's files as a site has them.
#[derive(Debug, Default)]
pub struct Draft {
  pub files: BTreeMap<String, DraftFile>,
  /// files that can't be in a site: symlinks, names that can't be paths
  pub skipped: usize,
}

#[derive(Debug, Clone)]
pub struct DraftFile {
  pub bytes: u64,
  pub sha256: String,
  pub modified: Option<SystemTime>,
}

/// The versions on the chain (and one sent, not in a block yet), oldest first.
#[derive(Debug, Default)]
pub struct Head {
  pub root: Option<String>,
  pub versions: Vec<SiteVersion>,
  pub tree: BTreeMap<String, String>,
}

/// Skipped when reading a folder: hidden files and folders, and node_modules.
fn hidden(name: &str) -> bool {
  name.starts_with('.') || name == "node_modules"
}

fn text_type(content_type: &str) -> bool {
  let base = content_type.split(';').next().unwrap_or_default().trim();
  base.starts_with("text/")
    || [
      "application/json",
      "application/javascript",
      "application/xml",
      "image/svg+xml",
      "application/manifest+json",
    ]
    .contains(&base)
}

fn changes(before: Option<&BTreeMap<String, String>>, after: &BTreeMap<String, String>) -> Changes {
  let empty = BTreeMap::new();
  let before = before.unwrap_or(&empty);
  Changes {
    added: after.keys().filter(|p| !before.contains_key(*p)).count(),
    changed: after
      .iter()
      .filter(|(p, id)| before.get(*p).is_some_and(|b| b != *id))
      .count(),
    removed: before.keys().filter(|p| !after.contains_key(*p)).count(),
  }
}

/// A site path inside `dir`: the protocol's rules, no dotfile, nothing through a symlink.
pub fn site_path(dir: &Path, path: &str) -> Result<PathBuf> {
  if normalize_path(path) != Some(path) || path.split('/').any(hidden) {
    return Err(AppError::invalid(format!(
      "\"{path}\" can't be a file of a site: letters, digits and - _ . ~ in each part, separated by /, and no part \
       starting with a dot"
    )));
  }
  let mut at = dir.to_path_buf();
  for part in path.split('/') {
    at.push(part);
    if fs::symlink_metadata(&at).is_ok_and(|m| m.file_type().is_symlink()) {
      return Err(AppError::invalid(format!(
        "{} is a symlink: copy the file in instead",
        at.display()
      )));
    }
  }
  Ok(at)
}

impl Desktop {
  pub(crate) fn site_entries(&self) -> Result<Vec<Entry>> {
    Ok(self.read_app::<Registry>(SITES)?.unwrap_or_default().sites)
  }

  fn save_entries(&self, sites: Vec<Entry>) -> Result<()> {
    self.write_app(SITES, &Registry { sites })
  }

  /// The sites on the network in use, newest first.
  fn entries_here(&self) -> Result<Vec<Entry>> {
    let network = self.network_in_use();
    let mut sites = self
      .site_entries()?
      .into_iter()
      .filter(|s| s.network == network.as_str())
      .collect::<Vec<_>>();
    sites.reverse();
    Ok(sites)
  }

  pub(crate) fn entry(&self, id: &str) -> Result<Entry> {
    self
      .site_entries()?
      .into_iter()
      .find(|s| s.id == id)
      .ok_or_else(|| AppError::not_found("That site is not in this app"))
  }

  /// Starts watching every site's folder; a change in one reaches the interface as a `sites` event (run_watch).
  pub fn watch_all(&self) {
    for entry in self.site_entries().unwrap_or_default() {
      self.watch(&entry);
    }
  }

  pub(crate) fn watch(&self, entry: &Entry) {
    let mut watchers = self.sites.watchers.lock().expect("not poisoned");
    if watchers.contains_key(&entry.id) || !entry.path.is_dir() {
      return;
    }
    let changes = self.sites.changes.clone();
    let made = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
      let Ok(event) = event else {
        return;
      };
      if matches!(event.kind, notify::EventKind::Access(_)) {
        return;
      }
      let noise = event.paths.iter().all(|p| {
        p.components()
          .any(|c| matches!(c.as_os_str().to_str(), Some(".git" | "node_modules")))
      });
      if !noise {
        let _ = changes.send(());
      }
    });
    if let Ok(mut watcher) = made
      && watcher.watch(&entry.path, RecursiveMode::Recursive).is_ok()
    {
      watchers.insert(entry.id.clone(), watcher);
    }
  }

  /// Turns bursts of file changes into one `sites` event each (an editor's save is several).
  pub async fn run_watch(&self) {
    let Some(mut changed) = self.sites.changed.lock().expect("not poisoned").take() else {
      return;
    };
    while changed.recv().await.is_some() {
      tokio::time::sleep(std::time::Duration::from_millis(150)).await;
      while changed.try_recv().is_ok() {}
      self.emit(Event::Sites);
    }
  }

  /// A folder's files, with their sha256 (kept while a file's size and time stay the same).
  pub fn scan(&self, dir: &Path) -> Result<Draft> {
    let mut draft = Draft::default();
    if !dir.is_dir() {
      return Ok(draft);
    }
    self.walk(dir, dir, &mut draft)?;
    Ok(draft)
  }

  fn walk(&self, root: &Path, folder: &Path, draft: &mut Draft) -> Result<()> {
    let mut entries = fs::read_dir(folder)
      .map_err(|err| AppError::file(folder, err))?
      .filter_map(|e| e.ok())
      .collect::<Vec<_>>();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
      let name = entry.file_name().to_string_lossy().into_owned();
      if hidden(&name) {
        continue;
      }
      let full = entry.path();
      let Ok(meta) = fs::symlink_metadata(&full) else {
        continue;
      };
      if meta.file_type().is_symlink() {
        draft.skipped += 1;
        continue;
      }
      if meta.is_dir() {
        self.walk(root, &full, draft)?;
        continue;
      }
      if !meta.is_file() {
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
        draft.skipped += 1;
        continue;
      }
      let modified = meta.modified().ok();
      let size = meta.len();
      let known = modified.and_then(|time| {
        let hashes = self.sites.hashes.lock().expect("not poisoned");
        hashes
          .get(&full)
          .filter(|(t, len, _)| *t == time && *len == size)
          .map(|(_, _, hash)| hash.clone())
      });
      let sha256 = match known {
        Some(hash) => hash,
        None => {
          let Ok(body) = fs::read(&full) else {
            continue;
          };
          let hash = sha256_hex(&body);
          if let Some(time) = modified {
            self
              .sites
              .hashes
              .lock()
              .expect("not poisoned")
              .insert(full.clone(), (time, size, hash.clone()));
          }
          hash
        }
      };
      draft.files.insert(
        path,
        DraftFile {
          bytes: size,
          sha256,
          modified,
        },
      );
    }
    Ok(())
  }

  /// sha256 of inscriptions' contents: published here (app/hashes.json), seen before, or fetched from ord.
  async fn hashes(&self, ni: &Ni, ids: &[String]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let saved = self
      .read_app::<HashMap<String, String>>(HASHES)
      .ok()
      .flatten()
      .unwrap_or_default();
    let mut missing = Vec::new();
    {
      let state = self.state.lock().expect("not poisoned");
      for id in ids {
        match state.cache.hashes.get(id).or_else(|| saved.get(id)) {
          Some(hash) => {
            out.insert(id.clone(), hash.clone());
          }
          None => missing.push(id.clone()),
        }
      }
    }
    if !missing.is_empty()
      && let Ok(contents) = ni.chain().contents(&missing).await
    {
      let mut state = self.state.lock().expect("not poisoned");
      for (id, content) in missing.iter().zip(contents) {
        if let Ok(body) = content.bytes() {
          let hash = sha256_hex(&body);
          state.cache.hashes.insert(id.clone(), hash.clone());
          out.insert(id.clone(), hash);
        }
      }
    }
    out
  }

  /// Remembers what was inscribed, by id, before ord can serve it.
  pub(crate) fn save_hashes(&self, hashes: &[(String, String)]) -> Result<()> {
    if hashes.is_empty() {
      return Ok(());
    }
    let mut saved = self
      .read_app::<HashMap<String, String>>(HASHES)?
      .unwrap_or_default();
    for (id, hash) in hashes {
      saved.insert(id.clone(), hash.clone());
    }
    self.write_app(HASHES, &saved)
  }

  /// A site's versions on the chain, kept until the next block.
  async fn chain_versions(&self, ni: &Ni, root: &str) -> Result<Vec<ni_core::site::Version>> {
    if let Some(versions) = self
      .state
      .lock()
      .expect("not poisoned")
      .cache
      .versions
      .get(root)
    {
      return Ok(versions.clone());
    }
    let versions = ni.versions(root).await?;
    self
      .state
      .lock()
      .expect("not poisoned")
      .cache
      .versions
      .insert(root.into(), versions.clone());
    Ok(versions)
  }

  pub(crate) async fn head(&self, ni: &Ni, entry: &Entry) -> Head {
    let state = read_state(&entry.path).unwrap_or_default();
    if state.network.as_deref() != Some(ni.network().as_str()) {
      return Head::default();
    }
    let mut versions: Vec<SiteVersion> = Vec::new();
    if let Some(root) = &state.root
      && let Ok(on_chain) = self.chain_versions(ni, root).await
    {
      for version in on_chain {
        let (message, rings, parent) = match &version.op {
          Op::Commit {
            message,
            rings,
            parent,
            ..
          } => (
            message.clone(),
            rings.clone().unwrap_or_default(),
            parent.clone(),
          ),
          _ => (None, Vec::new(), None),
        };
        let tree = version.files();
        let at = self
          .inscription_meta(ni, &version.id)
          .await
          .and_then(|m| m["timestamp"].as_u64())
          .map_or_else(|| self.now(), crate::chain::iso_seconds);
        versions.push(SiteVersion {
          number: version.number.unwrap_or(versions.len() as u64 + 1),
          changes: changes(versions.last().map(|v| &v.tree), &tree),
          commit_id: version.id,
          height: Some(version.height),
          message,
          rings,
          tree,
          parent,
          at,
        });
      }
    }
    if let (Some(pending), Some(files)) = (&state.pending, &state.files)
      && !versions.iter().any(|v| v.commit_id == pending.commit)
    {
      let sent = self.sent_version(ni, &pending.reveal);
      versions.push(SiteVersion {
        number: versions.last().map_or(1, |v| v.number + 1),
        changes: changes(versions.last().map(|v| &v.tree), files),
        commit_id: pending.commit.clone(),
        height: None,
        message: sent.as_ref().and_then(|(message, _, _)| message.clone()),
        rings: sent
          .as_ref()
          .map(|(_, rings, _)| rings.clone())
          .or_else(|| versions.last().map(|v| v.rings.clone()))
          .unwrap_or_default(),
        tree: files.clone(),
        parent: versions.last().map(|v| v.commit_id.clone()),
        at: sent.map_or_else(|| self.now(), |(_, _, at)| at),
      });
    }
    let tree = versions
      .last()
      .map(|v| v.tree.clone())
      .or(state.files)
      .unwrap_or_default();
    Head {
      root: state.root,
      versions,
      tree,
    }
  }

  /// A version this wallet sent, from the plan it was confirmed from: its message, rings and when.
  fn sent_version(&self, ni: &Ni, reveal: &str) -> Option<(Option<String>, Vec<String>, String)> {
    let op = ni
      .operations()
      .ok()?
      .into_iter()
      .find(|o| o.txids.iter().any(|t| t == reveal))?;
    let plan = self.saved_plan(&op.id)?;
    let commit = plan["inscriptions"]
      .as_array()?
      .iter()
      .find(|i| i["op"] == "commit")?
      .clone();
    let message = commit["body"]["message"].as_str().map(String::from);
    let rings = commit["body"]["rings"]
      .as_array()
      .map(|r| {
        r.iter()
          .filter_map(|x| x.as_str().map(String::from))
          .collect()
      })
      .unwrap_or_default();
    Some((message, rings, op.created_at))
  }

  /// Each file of the draft against HEAD, and HEAD's files the draft no longer has. A path of HEAD's tree that names
  /// the same inscription as a path the draft still has is an alias (`site publish --alias`, the publish dialog's),
  /// not a file removed: the dialog keeps it for the next version.
  async fn file_states(&self, ni: &Ni, draft: &Draft, head: &Head) -> Vec<SiteFile> {
    let ids = draft
      .files
      .keys()
      .filter_map(|p| head.tree.get(p).cloned())
      .collect::<Vec<_>>();
    let hashes = self.hashes(ni, &ids).await;
    let mut out = draft
      .files
      .iter()
      .map(|(path, file)| {
        let id = head.tree.get(path).cloned();
        SiteFile {
          state: match &id {
            None => "new",
            Some(id) if hashes.get(id) == Some(&file.sha256) => "same",
            Some(_) => "changed",
          },
          path: path.clone(),
          content_type: content_type_for(path).into(),
          bytes: file.bytes,
          inscription_id: id,
        }
      })
      .collect::<Vec<_>>();
    for (path, id) in &head.tree {
      let alias = head
        .tree
        .iter()
        .any(|(other, same)| same == id && draft.files.contains_key(other));
      if !draft.files.contains_key(path) && !alias {
        out.push(SiteFile {
          path: path.clone(),
          content_type: content_type_for(path).into(),
          bytes: 0,
          state: "removed",
          inscription_id: Some(id.clone()),
        });
      }
    }
    out
  }

  async fn summary(&self, ni: &Ni, entry: &Entry, names: &[Name]) -> Result<Site> {
    let draft = self.scan(&entry.path)?;
    let head = self.head(ni, entry).await;
    let files = self.file_states(ni, &draft, &head).await;
    let live = files.iter().filter(|f| f.state != "removed");
    let updated = draft
      .files
      .values()
      .filter_map(|f| f.modified)
      .max()
      .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
      .map_or_else(
        || entry.created_at.clone(),
        |d| ni_core::store::iso_time(d.as_millis() as u64),
      );
    Ok(Site {
      id: entry.id.clone(),
      name: head.root.as_ref().and_then(|root| {
        names
          .iter()
          .find(|n| n.site.as_deref() == Some(root.as_str()))
          .map(|n| n.name.clone())
      }),
      root: head.root.clone(),
      title: entry.title.clone(),
      rings: head
        .versions
        .last()
        .map(|v| v.rings.clone())
        .unwrap_or_default(),
      versions: head.versions.len(),
      head: head.versions.last().cloned(),
      files: live.clone().count(),
      bytes: live.map(|f| f.bytes).sum(),
      changes: files.iter().filter(|f| f.state != "same").count(),
      source: match &entry.source {
        Source::Template { template } => SiteSource::Template {
          template: template.clone(),
        },
        Source::Blank => SiteSource::Blank,
        Source::Remix { from } => SiteSource::Remix { from: from.clone() },
        Source::Folder | Source::Upload => SiteSource::Folder {
          path: entry.path.display().to_string(),
          watching: self
            .sites
            .watchers
            .lock()
            .expect("not poisoned")
            .contains_key(&entry.id),
        },
      },
      updated_at: updated,
    })
  }

  pub async fn sites(&self) -> Result<Vec<Site>> {
    let ni = self.ni();
    let names = self.names().await.unwrap_or_default();
    let mut out = Vec::new();
    for entry in self.entries_here()? {
      out.push(self.summary(&ni, &entry, &names).await?);
    }
    Ok(out)
  }

  pub async fn site(&self, req: SiteRequest) -> Result<Site> {
    let entry = self.entry(&req.id)?;
    let names = self.names().await.unwrap_or_default();
    self.summary(&self.ni(), &entry, &names).await
  }

  pub async fn site_files(&self, req: SiteRequest) -> Result<Vec<SiteFile>> {
    let entry = self.entry(&req.id)?;
    let ni = self.ni();
    let draft = self.scan(&entry.path)?;
    let head = self.head(&ni, &entry).await;
    Ok(self.file_states(&ni, &draft, &head).await)
  }

  fn content(path: &str, content_type: String, body: &[u8]) -> FileContent {
    FileContent {
      path: path.into(),
      text: text_type(&content_type)
        .then(|| String::from_utf8(body.to_vec()).ok())
        .flatten(),
      content_type,
      bytes: body.len() as u64,
      base64: BASE64.encode(body),
    }
  }

  pub async fn read_file(&self, req: ReadFileRequest) -> Result<FileContent> {
    let entry = self.entry(&req.id)?;
    let ni = self.ni();
    let id = match req.version {
      None => {
        let file = site_path(&entry.path, &req.path)?;
        match fs::read(&file) {
          Ok(body) => {
            return Ok(Self::content(
              &req.path,
              content_type_for(&req.path).into(),
              &body,
            ));
          }
          // a file removed since HEAD: HEAD's
          Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            self.head(&ni, &entry).await.tree.get(&req.path).cloned()
          }
          Err(err) => return Err(AppError::file(&file, err)),
        }
      }
      Some(number) => {
        let head = self.head(&ni, &entry).await;
        let version = head
          .versions
          .iter()
          .find(|v| v.number == number)
          .ok_or_else(|| AppError::not_found(format!("There is no version {number}")))?;
        version.tree.get(&req.path).cloned()
      }
    };
    let id = id.ok_or_else(|| AppError::not_found(format!("{} is not in this site", req.path)))?;
    let content = ni.chain().content(&id).await?;
    let body = content.bytes()?;
    let content_type = content
      .content_type
      .clone()
      .unwrap_or_else(|| content_type_for(&req.path).into());
    Ok(Self::content(&req.path, content_type, &body))
  }

  pub async fn write_file(&self, req: WriteFileRequest) -> Result<SiteFile> {
    let entry = self.entry(&req.id)?;
    let file = site_path(&entry.path, &req.path)?;
    let body = match (req.text, req.base64) {
      (Some(text), _) => text.into_bytes(),
      (None, Some(base64)) => BASE64
        .decode(base64.trim())
        .map_err(|_| AppError::invalid("The file isn't base64"))?,
      (None, None) => return Err(AppError::invalid("Nothing to write")),
    };
    write_atomic(&file, &body)?;
    self.emit(Event::Sites);
    let ni = self.ni();
    let head = self.head(&ni, &entry).await;
    let draft = self.scan(&entry.path)?;
    self
      .file_states(&ni, &draft, &head)
      .await
      .into_iter()
      .find(|f| f.path == req.path)
      .ok_or_else(|| AppError::internal(format!("{} was written but can't be read back", req.path)))
  }

  pub async fn rename_file(&self, req: RenameFileRequest) -> Result<()> {
    let entry = self.entry(&req.id)?;
    let from = site_path(&entry.path, &req.from)?;
    let to = site_path(&entry.path, &req.to)?;
    if !from.is_file() {
      return Err(AppError::not_found(format!(
        "{} is not in this site",
        req.from
      )));
    }
    if to.exists() {
      return Err(AppError::conflict(format!(
        "There is already a file called {}",
        req.to
      )));
    }
    if let Some(dir) = to.parent() {
      fs::create_dir_all(dir).map_err(|err| AppError::file(dir, err))?;
    }
    fs::rename(&from, &to).map_err(|err| AppError::file(&from, err))?;
    self.emit(Event::Sites);
    Ok(())
  }

  pub async fn delete_file(&self, req: DeleteFileRequest) -> Result<()> {
    let entry = self.entry(&req.id)?;
    let file = site_path(&entry.path, &req.path)?;
    match fs::remove_file(&file) {
      Ok(()) => {}
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
      Err(err) => return Err(AppError::file(&file, err)),
    }
    self.emit(Event::Sites);
    Ok(())
  }

  /// Writes a tree's files into the folder (from the chain) and removes the site files it doesn't have.
  pub(crate) async fn write_tree(
    &self,
    ni: &Ni,
    entry: &Entry,
    tree: &BTreeMap<String, String>,
  ) -> Result<()> {
    let ids = tree.values().cloned().collect::<Vec<_>>();
    let contents = ni.chain().contents(&ids).await?;
    let mut hashes = Vec::new();
    for ((path, id), content) in tree.iter().zip(contents) {
      let body = content.bytes()?;
      hashes.push((id.clone(), sha256_hex(&body)));
      write_atomic(&site_path(&entry.path, path)?, &body)?;
    }
    for path in self.scan(&entry.path)?.files.keys() {
      if !tree.contains_key(path) {
        let file = site_path(&entry.path, path)?;
        fs::remove_file(&file).map_err(|err| AppError::file(&file, err))?;
      }
    }
    self.save_hashes(&hashes)
  }

  pub async fn discard_changes(&self, req: SiteRequest) -> Result<()> {
    let entry = self.entry(&req.id)?;
    let ni = self.ni();
    let head = self.head(&ni, &entry).await;
    if head.tree.is_empty() {
      return Err(AppError::invalid(
        "This site has no published version to go back to",
      ));
    }
    self.write_tree(&ni, &entry, &head.tree).await?;
    self.emit(Event::Sites);
    Ok(())
  }

  pub async fn versions(&self, req: SiteRequest) -> Result<Vec<SiteVersion>> {
    let entry = self.entry(&req.id)?;
    let mut versions = self.head(&self.ni(), &entry).await.versions;
    versions.reverse();
    Ok(versions)
  }

  pub async fn templates(&self) -> Result<Vec<Template>> {
    Ok(
      TEMPLATES
        .iter()
        .map(|(id, files)| {
          // the words the interface's mock has for them (ui/src/backend/fixtures.ts)
          let (title, about) = match *id {
            "home" => (
              "GeoCities home page",
              "Starfield, a beveled box, About Me and a guestbook.",
            ),
            "fan" => (
              "Fan club",
              "Deep space, a marquee, the facts every fan knows, and a guestbook to join.",
            ),
            "links" => (
              "Cool links",
              "A hotlist of the sites you love, in a table, gray like the browser.",
            ),
            "recipes" => (
              "Recipe box",
              "Red gingham, family recipes on index cards, and how they turned out.",
            ),
            other => (other, ""),
          };
          Template {
            id: (*id).into(),
            title: title.into(),
            about: about.into(),
            files: files.len(),
            bytes: files.iter().map(|(_, body)| body.len() as u64).sum(),
          }
        })
        .collect(),
    )
  }

  /// A template's files, for New Site's picture of it before a site is made from it; "blank" is the blank page.
  pub async fn template_files(&self, req: TemplateRequest) -> Result<Vec<FileContent>> {
    if req.id == "blank" {
      return Ok(vec![Self::content(
        "index.html",
        content_type_for("index.html").into(),
        blank_page("My Page").as_bytes(),
      )]);
    }
    let files = ni_core::site::template(&req.id)
      .map_err(|_| AppError::not_found(format!("There is no template \"{}\"", req.id)))?;
    Ok(
      files
        .iter()
        .map(|(path, file)| Self::content(path, content_type_for(path).into(), &file.body))
        .collect(),
    )
  }

  /// A folder the person picked, as the New site screen shows it before it is a site.
  pub fn inspect_folder(&self, path: &Path) -> Result<PickedFolder> {
    let path = fs::canonicalize(path).map_err(|err| AppError::file(path, err))?;
    if !path.is_dir() {
      return Err(AppError::invalid(format!(
        "{} is not a folder",
        path.display()
      )));
    }
    let draft = self.scan(&path)?;
    Ok(PickedFolder {
      name: path
        .file_name()
        .map_or_else(|| "folder".into(), |n| n.to_string_lossy().into_owned()),
      files: draft
        .files
        .iter()
        .map(|(path, f)| PickedFile {
          path: path.clone(),
          bytes: f.bytes,
        })
        .collect(),
      skipped: draft.skipped,
      path: path.display().to_string(),
    })
  }

  pub async fn create_site(&self, req: NewSiteRequest) -> Result<Site> {
    let ni = self.ni();
    if !ni.has_wallet()? {
      return Err(AppError::not_found("There is no wallet yet"));
    }
    let title = Some(req.title.trim())
      .filter(|t| !t.is_empty())
      .unwrap_or("Untitled site")
      .to_string();
    let id = format!(
      "site_{}",
      &sha256_hex(format!("{}{title}{:?}", self.now_ms(), std::time::Instant::now()).as_bytes())
        [..12]
    );
    let own = self.app_path(DRAFTS).join(&id);
    let mut sites = self.site_entries()?;
    let mut known = BTreeMap::new();
    let (path, source) = match req.from {
      NewSiteFrom::Remix { from } => {
        let target = ni.resolve(&from).await?;
        let (Some(tree), Some(version)) = (target.tree.clone(), target.version.clone()) else {
          return Err(AppError::invalid(format!(
            "{from} has no published version to remix"
          )));
        };
        for (path, id) in &tree {
          let page = ni.page(id).await?;
          write_atomic(&site_path(&own, path)?, &page.body)?;
          known.insert(sha256_hex(&page.body), id.clone());
        }
        // pinned, so the credit says which version it was
        let from = match (&target.name, &target.ids.commit) {
          (Some(name), _) => format_location(name, "index.html", Pin::Version(version.number)),
          (None, Some(commit)) => commit.clone(),
          (None, None) => target.location.clone(),
        };
        (own, Source::Remix { from })
      }
      NewSiteFrom::Template { template } if template != "blank" => {
        let files = ni_core::site::template(&template)?;
        for (path, file) in files {
          // the site's title in its front page's <title>, as the mock does it
          let body = match path.as_str() {
            "index.html" => titled(&file.body, &title),
            _ => file.body,
          };
          write_atomic(&site_path(&own, &path)?, &body)?;
        }
        (own, Source::Template { template })
      }
      NewSiteFrom::Template { .. } | NewSiteFrom::Blank => {
        write_atomic(&own.join("index.html"), blank_page(&title).as_bytes())?;
        (own, Source::Blank)
      }
      NewSiteFrom::Folder {
        path: Some(path), ..
      } if Path::new(&path).is_absolute() => {
        let path = fs::canonicalize(&path).map_err(|err| AppError::file(&path, err))?;
        if !path.is_dir() {
          return Err(AppError::invalid(format!(
            "{} is not a folder",
            path.display()
          )));
        }
        if let Some(other) = sites
          .iter()
          .find(|s| s.path == path && s.network == ni.network().as_str())
        {
          return Err(AppError::conflict(format!(
            "That folder is already the site \"{}\"",
            other.title
          )));
        }
        (path, Source::Folder)
      }
      NewSiteFrom::Folder { files, .. } => {
        let files = files.unwrap_or_default();
        if files.is_empty() {
          return Err(AppError::invalid("That folder has no files"));
        }
        for file in files {
          let body = BASE64
            .decode(file.base64.trim())
            .map_err(|_| AppError::invalid(format!("{} isn't base64", file.path)))?;
          write_atomic(&site_path(&own, &file.path)?, &body)?;
        }
        (own, Source::Upload)
      }
    };
    let entry = Entry {
      id,
      title,
      path,
      source,
      network: ni.network().as_str().into(),
      created_at: self.now(),
      rings: req.rings.unwrap_or_default(),
      known,
    };
    sites.push(entry.clone());
    self.save_entries(sites)?;
    self.watch(&entry);
    self.emit(Event::Sites);
    let names = self.names().await.unwrap_or_default();
    self.summary(&ni, &entry, &names).await
  }

  /// The webrings this wallet holds, by the mirror's owner index.
  pub async fn rings(&self) -> Result<Vec<Ring>> {
    let ni = self.ni();
    let Some(owner) = self.owned(&ni).await else {
      return Ok(Vec::new());
    };
    let Some(api) = ni.chain().ni.as_ref() else {
      return Ok(Vec::new());
    };
    let mut out = Vec::new();
    for id in owner["rings"].as_array().into_iter().flatten() {
      let Some(id) = id.as_str() else {
        continue;
      };
      let Ok(Some(ring)) = api.ring(id).await else {
        continue;
      };
      out.push(Ring {
        id: id.into(),
        title: ring["title"].as_str().unwrap_or_default().into(),
        // the ring's own list, as its newest update has it
        members: ring["sites"]
          .as_array()
          .map(|m| {
            m.iter()
              .filter_map(|x| x["member"].as_str().map(String::from))
              .collect()
          })
          .unwrap_or_default(),
        mine: true,
        height: ring["height"].as_u64().map(|h| h as u32),
      });
    }
    Ok(out)
  }

  /// What .ni.json says once a version is sent: written by ni-core for a publish, by the app for a restore.
  pub(crate) fn write_site_state(&self, entry: &Entry, state: &SiteState) -> Result<()> {
    Ok(ni_core::site::write_state(&entry.path, state)?)
  }
}

fn escape_html(text: &str) -> String {
  text
    .replace('&', "&amp;")
    .replace('<', "&lt;")
    .replace('>', "&gt;")
}

fn blank_page(title: &str) -> String {
  let title = escape_html(title);
  format!(
    "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<title>{title}</title>\n</head>\n<body>\n\
     <h1>{title}</h1>\n<p>Welcome to my page.</p>\n</body>\n</html>\n"
  )
}

/// A page with `title` in its <title> (the first one; a page without one is left as it is).
fn titled(page: &[u8], title: &str) -> Vec<u8> {
  let text = String::from_utf8_lossy(page);
  let lower = text.to_ascii_lowercase();
  let Some(open) = lower.find("<title") else {
    return page.to_vec();
  };
  let (Some(start), Some(end)) = (
    lower[open..].find('>').map(|i| open + i + 1),
    lower[open..].find("</title>").map(|i| open + i),
  ) else {
    return page.to_vec();
  };
  if end < start {
    return page.to_vec();
  }
  format!("{}{}{}", &text[..start], escape_html(title), &text[end..]).into_bytes()
}
