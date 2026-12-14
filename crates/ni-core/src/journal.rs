// The journal, in two parts:
//
//   journal/<txid>.json      every signed transaction, written before it is sent, in the `ni` CLI's format, so a send
//                            that fails halfway can be retried and a commit whose reveal never confirms can be swept
//                            back, by either implementation. One entry per commit and reveal (or per transaction),
//                            keyed by its first txid, signed → sent (an older claim's went signed → committed → sent,
//                            its reveal held back a block). The reveal's single-use key is never written: with it,
//                            anyone holding the journal could spend the commit output.
//   operations/<id>.json     ours: one record per confirmed plan, the Operation shown in Activity, with the journal
//                            entries it is made of. Entries the `ni` CLI wrote have none; they show as operations of
//                            their own.

use {
  crate::{
    error::{Error, Result},
    plan::{OpState, Operation, PlanKind},
    send::CommitOutput,
    site::SiteState,
    store::{Store, read_json, write_json},
  },
  serde::{Deserialize, Serialize},
  serde_json::{Map, Value},
};

pub const JOURNAL: &str = "journal";
pub const OPERATIONS: &str = "operations";

/// A transaction an entry names: the reveal of a commit.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TxRef {
  pub txid: String,
}

/// An entry's signed transactions, as hex: a commit and its reveal, or one transaction.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Hexes {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub commit: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub reveal: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub tx: Option<String>,
}

pub const SIGNED: &str = "signed";
pub const COMMITTED: &str = "committed";
pub const SENT: &str = "sent";
pub const RECOVERED: &str = "recovered";

/// A journal entry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
  pub id: String,
  pub created: String,
  pub state: String,
  /// site, version, name, set, ring, sign, guestbook, inscribe, etch, send, transfer or recover
  pub kind: String,
  pub network: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub commit: Option<CommitOutput>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub reveal: Option<TxRef>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub ids: Option<Vec<String>>,
  #[serde(default)]
  pub hex: Hexes,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub txid: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub updated: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub recovered_by: Option<String>,
  /// fields this doesn't know, kept as they are (and ours: `operation`, the record it belongs to)
  #[serde(flatten)]
  pub extra: Map<String, Value>,
}

impl Entry {
  /// The record this entry belongs to, if ours wrote it.
  pub fn operation(&self) -> Option<&str> {
    self.extra.get("operation").and_then(Value::as_str)
  }

  /// Every txid, in sending order.
  pub fn txids(&self) -> Vec<String> {
    match (&self.commit, &self.reveal, &self.txid) {
      (Some(commit), reveal, _) => {
        let mut txids = vec![commit.txid.to_string()];
        txids.extend(reveal.as_ref().map(|r| r.txid.clone()));
        txids
      }
      (None, _, Some(txid)) => vec![txid.clone()],
      _ => Vec::new(),
    }
  }
}

fn is_txid(id: &str) -> bool {
  id.len() == 64 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn key(dir: &str, id: &str) -> Result<String> {
  if !is_txid(id) {
    return Err(Error::bug(format!("bad journal id {id}")));
  }
  Ok(format!("{dir}/{id}.json"))
}

/// Records an entry before anything is sent.
pub fn record(store: &dyn Store, entry: &Entry) -> Result<()> {
  write_json(store, &key(JOURNAL, &entry.id)?, entry)
}

/// One entry.
pub fn entry(store: &dyn Store, id: &str) -> Result<Option<Entry>> {
  read_json(store, &key(JOURNAL, id)?)
}

/// Changes an entry's fields and stamps it `updated`.
pub fn update(
  store: &dyn Store,
  id: &str,
  now: &str,
  patch: impl FnOnce(&mut Entry),
) -> Result<Entry> {
  let mut entry = entry(store, id)?.ok_or_else(|| Error::bug(format!("no journal entry {id}")))?;
  patch(&mut entry);
  entry.updated = Some(now.into());
  record(store, &entry)?;
  Ok(entry)
}

/// Every entry, oldest first.
pub fn entries(store: &dyn Store) -> Result<Vec<Entry>> {
  let mut all = Vec::new();
  for name in store.list(JOURNAL)? {
    let Some(id) = name.strip_suffix(".json").filter(|id| is_txid(id)) else {
      continue;
    };
    // an entry that doesn't read (another tool's, a half-edited file) is left alone, not fatal
    if let Ok(Some(entry)) = entry(store, id) {
      all.push(entry);
    }
  }
  all.sort_by(|a, b| a.created.cmp(&b.created));
  Ok(all)
}

/// The journal entries and operation records that don't read (another tool's, a half-edited file), in words. Every
/// list leaves them out, so a signed transaction in one would drop out of recovery unseen: the status names them.
pub fn unreadable(store: &dyn Store) -> Vec<String> {
  let mut found = Vec::new();
  for dir in [JOURNAL, OPERATIONS] {
    for name in store.list(dir).unwrap_or_default() {
      let Some(id) = name.strip_suffix(".json").filter(|id| is_txid(id)) else {
        continue;
      };
      let read = if dir == JOURNAL {
        entry(store, id).map(|_| ())
      } else {
        load_operation(store, id).map(|_| ())
      };
      if let Err(err) = read {
        found.push(format!(
          "{} can't be read, so it is left out: {err}",
          store.location(&format!("{dir}/{name}"))
        ));
      }
    }
  }
  found
}

/// A part of an operation: one journal entry.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Step {
  /// the journal entry's id (its first txid)
  pub entry: String,
  /// the entry's kind (site, version, name, …)
  pub kind: String,
}

/// What operations/<id>.json holds: the Operation, and what following it needs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationRecord {
  #[serde(flatten)]
  pub operation: Operation,
  pub network: String,
  pub steps: Vec<Step>,
  /// the height of the block the operation's last transaction is in, once it is
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub confirmed_height: Option<u32>,
  /// the agent that confirmed it, if one did
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub agent: Option<String>,
  /// a site folder to remember the new version in (its .ni.json), once sent
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub site_dir: Option<String>,
  /// what the folder's .ni.json says once the version is out, for a publish whose steps go out over several blocks
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub site_state: Option<SiteState>,
}

pub fn save_operation(store: &dyn Store, record: &OperationRecord) -> Result<()> {
  write_json(store, &key(OPERATIONS, &record.operation.id)?, record)
}

pub fn load_operation(store: &dyn Store, id: &str) -> Result<Option<OperationRecord>> {
  read_json(store, &key(OPERATIONS, id)?)
}

/// Every operation record, oldest first.
pub fn operation_records(store: &dyn Store) -> Result<Vec<OperationRecord>> {
  let mut all = Vec::new();
  for name in store.list(OPERATIONS)? {
    let Some(id) = name.strip_suffix(".json").filter(|id| is_txid(id)) else {
      continue;
    };
    if let Ok(Some(record)) = load_operation(store, id) {
      all.push(record);
    }
  }
  all.sort_by(|a, b| a.operation.created_at.cmp(&b.operation.created_at));
  Ok(all)
}

/// An entry the `ni` CLI wrote, as an Operation (what it can say about it from the entry alone).
pub fn entry_operation(entry: &Entry) -> Operation {
  let kind = match entry.kind.as_str() {
    "name" => PlanKind::NameClaim,
    "set" => PlanKind::NameSet,
    "site" | "version" => PlanKind::SitePublish,
    "ring" => PlanKind::RingCreate,
    "sign" => PlanKind::GuestbookSign,
    "guestbook" => PlanKind::GuestbookRules,
    "send" => PlanKind::Send,
    "recover" => PlanKind::Recover,
    "transfer" => PlanKind::NameTransfer,
    "etch" => PlanKind::RuneEtch,
    _ => PlanKind::Inscribe,
  };
  let state = match entry.state.as_str() {
    SIGNED => OpState::Signed,
    COMMITTED => OpState::Committed,
    RECOVERED => OpState::Stuck,
    _ => OpState::Revealed,
  };
  Operation {
    id: entry.id.clone(),
    kind,
    state,
    txids: entry.txids(),
    name: None,
    site: None,
    final_height: None,
    money: None,
    signature: None,
    error: (entry.state == RECOVERED).then(|| {
      format!(
        "Its commit was swept back{}",
        entry
          .recovered_by
          .as_ref()
          .map(|t| format!(" by {t}"))
          .unwrap_or_default()
      )
    }),
    created_at: entry.created.clone(),
    updated_at: entry
      .updated
      .clone()
      .unwrap_or_else(|| entry.created.clone()),
  }
}

#[cfg(test)]
mod tests {
  use {super::*, crate::store::MemStore};

  // An entry as the `ni` CLI writes it (packages/skill/src/journal.js, recordFlow for a name)
  const CLI_ENTRY: &str = r#"{
  "id": "1111111111111111111111111111111111111111111111111111111111111111",
  "created": "2026-10-30T12:00:00.000Z",
  "state": "committed",
  "kind": "name",
  "network": "regtest",
  "commit": {
    "txid": "1111111111111111111111111111111111111111111111111111111111111111",
    "vout": 0,
    "value": 10154,
    "address": "rltc1pmy6lkyhjxlaf9yplvjtrzthgs9xzxxj6pvvzzhxzt4lnfj4d4fgqguaf8a",
    "tree": {
      "internalKey": "50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0",
      "merkleRoot": "aa",
      "reveal": { "script": "bb", "controlBlock": "cc" },
      "recovery": { "script": "dd", "controlBlock": "ee" }
    }
  },
  "reveal": { "txid": "2222222222222222222222222222222222222222222222222222222222222222" },
  "ids": ["2222222222222222222222222222222222222222222222222222222222222222i0"],
  "window": { "minDepth": 1, "maxAge": 6 },
  "hex": { "commit": "00", "reveal": "01" },
  "updated": "2026-10-30T12:00:01.000Z",
  "somethingNew": [1, 2]
}
"#;

  #[test]
  fn reads_and_keeps_the_clis_entries() {
    let store = MemStore::new();
    let id = "1".repeat(64);
    store
      .write(&format!("journal/{id}.json"), CLI_ENTRY.as_bytes())
      .unwrap();
    store.write("journal/notes.txt", b"not an entry").unwrap();
    let all = entries(&store).unwrap();
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].txids(), [id.clone(), "2".repeat(64)]);
    let operation = entry_operation(&all[0]);
    assert_eq!(operation.kind, PlanKind::NameClaim);
    assert_eq!(operation.state, OpState::Committed);
    update(&store, &id, "2026-10-31T00:00:00.000Z", |e| {
      e.state = SENT.into();
    })
    .unwrap();
    let text =
      String::from_utf8(store.read(&format!("journal/{id}.json")).unwrap().unwrap()).unwrap();
    let json: Value = serde_json::from_str(&text).unwrap();
    // what the CLI reads is where it expects it, and what we don't know survives
    assert_eq!(json["state"], "sent");
    assert_eq!(json["window"]["maxAge"], 6);
    assert_eq!(json["commit"]["tree"]["reveal"]["controlBlock"], "cc");
    assert_eq!(json["somethingNew"], serde_json::json!([1, 2]));
    assert!(unreadable(&store).is_empty());
    // a half-written entry and a broken record are left out of the lists, and named
    let broken = "3".repeat(64);
    store
      .write(&format!("journal/{broken}.json"), b"{\"id\":")
      .unwrap();
    store
      .write(&format!("operations/{broken}.json"), b"[]")
      .unwrap();
    assert_eq!(entries(&store).unwrap().len(), 1);
    let named = unreadable(&store);
    assert_eq!(named.len(), 2);
    assert!(named[0].contains(&format!("journal/{broken}.json")));
    assert!(named[1].contains(&format!("operations/{broken}.json")));
  }
}
