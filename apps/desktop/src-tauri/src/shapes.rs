// The interface's shapes (ui/src/backend/types.ts) that ni-core has no type for: serde camelCase, amounts as integer
// litoshis, times as RFC 3339 in UTC. A field typed `| null` there is an Option that is always written; an optional
// one (`?`) is left out when it is None. Plan, Operation and NetworkView (network(), ni_core::netview) are ni-core's
// own, as they are.

use {
  ni_core::{
    netview::NetworkView,
    plan::{Operation, Plan, PlanKind},
  },
  serde::{Deserialize, Serialize},
  serde_json::Value,
  std::collections::BTreeMap,
};

// ---------------------------------------------------------------- chain

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EndpointStatus {
  pub role: String,
  pub url: String,
  pub ok: bool,
  pub height: Option<u32>,
  pub latency_ms: Option<u64>,
  pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FeeEstimates {
  pub slow: f64,
  pub normal: f64,
  pub fast: f64,
  pub minimum: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChainStatus {
  pub network: String,
  pub height: u32,
  pub indexed_height: u32,
  pub tip_at: String,
  pub block_seconds: u32,
  pub sync: &'static str,
  pub endpoints: Vec<EndpointStatus>,
  pub in_flight: usize,
  pub fees: FeeEstimates,
  pub version: String,
  /// where a tip goes on this network. Absent where the project has no tip address: nothing can be tipped there,
  /// and the interface offers none
  #[serde(skip_serializing_if = "Option::is_none")]
  pub tip_address: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct SearchResult {
  pub kind: &'static str,
  pub id: String,
  pub title: String,
  pub detail: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SearchRequest {
  pub query: String,
  #[serde(default)]
  pub limit: Option<usize>,
}

// ---------------------------------------------------------------- wallet

#[derive(Clone, Debug, Default, Serialize)]
pub struct Balance {
  /// confirmed plain coins, and the wallet's own change on its way (settling)
  pub spendable: u64,
  pub unconfirmed: u64,
  pub inscribed: u64,
  pub frozen: u64,
  /// the part of spendable that is the wallet's own change, not in a block yet
  #[serde(skip_serializing_if = "Option::is_none")]
  pub settling: Option<u64>,
  /// plain coins an app's purchase this wallet signed spends, until it is sent, released or 30 minutes on
  #[serde(skip_serializing_if = "Option::is_none")]
  pub held: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WalletInfo {
  pub id: String,
  pub label: String,
  pub network: String,
  pub locked: bool,
  pub receive_address: String,
  /// where inscriptions come in, apart from coins
  #[serde(skip_serializing_if = "Option::is_none")]
  pub inscription_address: Option<String>,
  pub balance: Balance,
  pub backed_up: bool,
  /// false: made by the name-first setup, no passphrase yet; absent: it has one
  #[serde(skip_serializing_if = "Option::is_none")]
  pub has_passphrase: Option<bool>,
  pub keystore: &'static str,
  pub created_at: String,
  /// the account in use (accounts.rs): its number, as m/86'/coin'/N'
  pub account: u32,
  /// what the account is called
  pub account_name: String,
  /// every account of the wallet, the one in use marked
  pub accounts: Vec<ni_core::accounts::Account>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddAccountRequest {
  #[serde(default)]
  pub name: Option<String>,
  /// the wallet's passphrase, which derives the new account's keys; a quiet wallet's comes from the keychain
  #[serde(default)]
  pub passphrase: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRequest {
  pub index: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameAccountRequest {
  pub index: u32,
  pub name: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPhrase {
  pub draft_id: String,
  pub words: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWalletRequest {
  pub draft_id: String,
  pub network: String,
  #[serde(default)]
  pub label: Option<String>,
  #[serde(default)]
  pub passphrase: Option<String>,
  /// the name-first setup, on the playground only: no words shown and no passphrase yet
  #[serde(default)]
  pub quiet: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportWalletRequest {
  pub phrase: String,
  pub network: String,
  #[serde(default)]
  pub label: Option<String>,
  #[serde(default)]
  pub passphrase: Option<String>,
  /// BIP86's account (m/86'/coin'/account'); 0 unless the phrase used another one elsewhere
  #[serde(default)]
  pub account: Option<u32>,
}

#[derive(Deserialize)]
pub struct UnlockRequest {
  pub passphrase: String,
  /// "Remember on this computer": the passphrase in the OS keychain, as `noshi unlock --remember` keeps it
  #[serde(default)]
  pub remember: Option<bool>,
}

#[derive(Deserialize)]
pub struct PassphraseRequest {
  pub passphrase: String,
}

/// A new passphrase, with the current one.
#[derive(Deserialize)]
pub struct SetPassphraseRequest {
  pub passphrase: String,
  #[serde(default)]
  pub current: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub struct ReceiveRequest {
  #[serde(default)]
  pub fresh: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Rune {
  pub name: String,
  pub amount: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Coin {
  pub outpoint: String,
  pub value: u64,
  pub address: String,
  pub height: Option<u32>,
  pub kind: &'static str,
  pub inscriptions: Vec<String>,
  pub runes: Vec<Rune>,
  pub frozen: bool,
  /// held for an app's purchase this wallet signed
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub held: bool,
  /// in a sale box of the wallet's after a purchase that didn't go through (ni-core's Coin.boxed): the person's and
  /// still for sale, never money; plan_market_home brings it back
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub boxed: bool,
  pub label: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateCoinRequest {
  pub outpoint: String,
  #[serde(default)]
  pub frozen: Option<bool>,
  /// absent: unchanged; null or empty: removed
  #[serde(default, deserialize_with = "some_or_null")]
  pub label: Option<Option<String>>,
}

fn some_or_null<'de, D: serde::Deserializer<'de>>(
  d: D,
) -> std::result::Result<Option<Option<String>>, D::Error> {
  Option::<String>::deserialize(d).map(Some)
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HeldInscription {
  pub id: String,
  pub number: i64,
  pub content_type: String,
  pub bytes: u64,
  pub outpoint: String,
  pub value: u64,
  pub height: Option<u32>,
  pub parent: Option<String>,
  pub role: &'static str,
  pub label: String,
  pub created_at: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Drip {
  pub txid: String,
  pub amount: u64,
}

// ---------------------------------------------------------------- names

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Name {
  pub name: String,
  pub state: &'static str,
  pub registration_id: String,
  pub owner: String,
  pub site: Option<String>,
  pub records: BTreeMap<String, String>,
  /// the block of its registration, once it is in one
  pub reveal_height: Option<u32>,
  pub operation_id: Option<String>,
  pub updated_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameLookup {
  pub name: String,
  pub state: &'static str,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub owner: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub site: Option<Option<String>>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub registration_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameEvent {
  pub kind: &'static str,
  pub height: Option<u32>,
  pub txid: Option<String>,
  pub inscription_id: Option<String>,
  pub detail: String,
  pub at: String,
}

#[derive(Debug, Deserialize)]
pub struct NameRequest {
  pub name: String,
}

// ---------------------------------------------------------------- sites

#[derive(Clone, Debug, Default, Serialize)]
pub struct Changes {
  pub added: usize,
  pub changed: usize,
  pub removed: usize,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteVersion {
  pub number: u64,
  pub commit_id: String,
  pub height: Option<u32>,
  pub message: Option<String>,
  pub rings: Vec<String>,
  pub tree: BTreeMap<String, String>,
  pub parent: Option<String>,
  pub at: String,
  pub changes: Changes,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum SiteSource {
  Template {
    template: String,
  },
  Blank,
  Folder {
    path: String,
    watching: bool,
  },
  /// a version of anyone's site, by its pinned location ("bob.ltc@5/"): the first version's note credits it
  Remix {
    from: String,
  },
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Site {
  pub id: String,
  pub root: Option<String>,
  pub title: String,
  pub name: Option<String>,
  pub head: Option<SiteVersion>,
  pub versions: usize,
  pub files: usize,
  pub bytes: u64,
  pub changes: usize,
  pub rings: Vec<String>,
  pub source: SiteSource,
  pub updated_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiteFile {
  pub path: String,
  pub content_type: String,
  pub bytes: u64,
  pub state: &'static str,
  pub inscription_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
  pub path: String,
  pub content_type: String,
  pub bytes: u64,
  pub text: Option<String>,
  pub base64: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct SiteRequest {
  pub id: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct ReadFileRequest {
  pub id: String,
  pub path: String,
  #[serde(default)]
  pub version: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct WriteFileRequest {
  pub id: String,
  pub path: String,
  #[serde(default)]
  pub text: Option<String>,
  #[serde(default)]
  pub base64: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct RenameFileRequest {
  pub id: String,
  pub from: String,
  pub to: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct DeleteFileRequest {
  pub id: String,
  pub path: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadFile {
  pub path: String,
  pub base64: String,
  #[serde(default)]
  pub content_type: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum NewSiteFrom {
  Template {
    template: String,
  },
  Blank,
  Folder {
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    files: Option<Vec<UploadFile>>,
  },
  /// a copy of a version of anyone's site, by its location ("bob.ltc", "bob.ltc@5/"): its files keep their
  /// inscriptions, so the first publish inscribes only what changed
  Remix {
    from: String,
  },
}

#[derive(Clone, Debug, Deserialize)]
pub struct NewSiteRequest {
  pub title: String,
  pub from: NewSiteFrom,
  /// webrings the site lists from its first version (a neighborhood, Newcomers)
  #[serde(default)]
  pub rings: Option<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct TemplateRequest {
  pub id: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Template {
  pub id: String,
  pub title: String,
  pub about: String,
  pub files: usize,
  pub bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Ring {
  pub id: String,
  pub title: String,
  pub members: Vec<String>,
  pub mine: bool,
  pub height: Option<u32>,
}

/// A folder picked for a new site, before it is one (desktop only): what the New site screen shows.
#[derive(Clone, Debug, Serialize)]
pub struct PickedFolder {
  pub path: String,
  pub name: String,
  pub files: Vec<PickedFile>,
  pub skipped: usize,
}

#[derive(Clone, Debug, Serialize)]
pub struct PickedFile {
  pub path: String,
  pub bytes: u64,
}

// ---------------------------------------------------------------- plans

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimRequest {
  pub name: String,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimManyRequest {
  pub names: Vec<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NameSetRequest {
  pub name: String,
  #[serde(default)]
  pub site: Option<String>,
  #[serde(default)]
  pub records: serde_json::Map<String, Value>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferRequest {
  pub name: String,
  pub to: String,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishRequest {
  pub id: String,
  #[serde(default)]
  pub message: Option<String>,
  #[serde(default)]
  pub rings: Option<Vec<String>>,
  #[serde(default)]
  pub point_name: Option<String>,
  /// what a new site's root says of its makers and sources, for good (`site publish --creator …`)
  #[serde(default)]
  pub credits: Option<Credits>,
  /// more paths for files of the site: alias → the path of the file it names (`site publish --alias`)
  #[serde(default)]
  pub aliases: Option<BTreeMap<String, String>>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// A new site's credits, Dublin Core keys its root keeps (PROTOCOL.md, served at /r/metadata/<root>): who made it, when
/// its makers date it, where it comes from, who holds its rights. Each left out when empty.
#[derive(Debug, Default, Deserialize)]
pub struct Credits {
  #[serde(default)]
  pub creator: Option<String>,
  #[serde(default)]
  pub created: Option<String>,
  #[serde(default)]
  pub source: Option<String>,
  #[serde(default)]
  pub rights: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreRequest {
  pub id: String,
  pub version: u64,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RingCreateRequest {
  pub title: String,
  pub members: Vec<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RingUpdateRequest {
  pub ring: String,
  pub title: String,
  pub members: Vec<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InscribeFile {
  pub name: String,
  pub content_type: String,
  pub base64: String,
  /// the inscription whose content this one shows (ord's delegate, tag 11): then no content of its own is needed
  #[serde(default)]
  pub delegate: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InscribeRequest {
  pub files: Vec<InscribeFile>,
  #[serde(default)]
  pub layout: Option<String>,
  #[serde(default)]
  pub destination: Option<String>,
  #[serde(default)]
  pub postage: Option<u64>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
  #[serde(default)]
  pub compression: Option<String>,
  #[serde(default)]
  pub metadata: Option<Value>,
  #[serde(default)]
  pub parents: Option<Vec<String>>,
  #[serde(default)]
  pub pointer: Option<u64>,
  #[serde(default)]
  pub coins: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum SendAmount {
  Lit(u64),
  All(String),
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
  pub to: String,
  pub amount: SendAmount,
  #[serde(default)]
  pub fee_rate: Option<f64>,
  #[serde(default)]
  pub coins: Option<Vec<String>>,
}

/// Any inscription the wallet holds, its whole output, to an address (ni-core's plan_inscription_send); withOthers
/// says the person saw the other inscriptions and runes on its output and sends them too.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InscriptionSendRequest {
  pub id: String,
  pub to: String,
  #[serde(default)]
  pub with_others: bool,
  #[serde(default)]
  pub fee_rate: Option<f64>,
  #[serde(default)]
  pub coins: Option<Vec<String>>,
}

/// A coin of money split in the wallet: `into` equal coins, or one per amount (litoshis) with change back; the coin
/// named, or the largest spendable one.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SplitRequest {
  #[serde(default)]
  pub coin: Option<String>,
  #[serde(default)]
  pub into: Option<usize>,
  #[serde(default)]
  pub amounts: Option<Vec<u64>>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// A message to sign (BIP-322) with one of the wallet's addresses, its inscription address by default.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageSignRequest {
  pub message: String,
  #[serde(default)]
  pub address: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoverRequest {
  pub operation_id: String,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanIdRequest {
  pub plan_id: String,
  /// mainnet, a spend over Settings.confirmAbove: the password again
  #[serde(default)]
  pub passphrase: Option<String>,
}

// ---------------------------------------------------------------- activity

#[derive(Debug, Default, Deserialize)]
pub struct LimitRequest {
  #[serde(default)]
  pub limit: Option<usize>,
}

/// On or off.
#[derive(Debug, Deserialize)]
pub struct OnRequest {
  pub on: bool,
}

/// A moment: seconds since 1970; on Bitcoin's files, `chain` "bitcoin".
#[derive(Debug, Deserialize)]
pub struct TimeRequest {
  pub time: u64,
  #[serde(default)]
  pub chain: Option<String>,
}

/// Which chain's lists: this network's (none), or "bitcoin" (Endpoints::bitcoin).
#[derive(Debug, Default, Deserialize)]
pub struct ChainRequest {
  #[serde(default)]
  pub chain: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct IdRequest {
  pub id: String,
  /// approveRequest: as confirm's
  #[serde(default)]
  pub passphrase: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct OperationStep {
  pub state: String,
  pub at: String,
  pub height: Option<u32>,
  pub note: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationDetail {
  pub operation: Operation,
  pub plan: Option<Plan>,
  pub steps: Vec<OperationStep>,
  pub agent_id: Option<String>,
  /// an etching whose commit is maturing: where it is, and when its reveal goes out
  pub etch: Option<EtchWait>,
}

/// An etching's wait, as ord counts it: a named rune is etched only by a reveal whose commit is 6 blocks old, the
/// reveal's own block counted, so the reveal goes out once the commit is 5 blocks deep (ni-core's etch.rs, MATURE).
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EtchWait {
  /// the commit's block; None while it waits for one
  pub commit_height: Option<u32>,
  /// the block the commit is 5 deep at, when the reveal goes out (to land in the next)
  pub reveal_at: Option<u32>,
}

// ---------------------------------------------------------------- agents

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
  pub id: String,
  pub name: String,
  pub client: &'static str,
  pub status: &'static str,
  pub transport: &'static str,
  pub version: Option<String>,
  pub first_seen_at: String,
  pub last_seen_at: String,
  pub revoked: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Allowance {
  pub agent_id: String,
  pub network: String,
  pub mode: &'static str,
  pub daily_budget: u64,
  pub spent_today: u64,
  pub actions: Vec<PlanKind>,
  pub resets_at: String,
  pub updated_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AllowanceUpdate {
  pub agent_id: String,
  pub network: String,
  pub mode: String,
  pub daily_budget: u64,
  pub actions: Vec<PlanKind>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequest {
  pub id: String,
  pub agent_id: String,
  pub plan: Box<Plan>,
  pub note: Option<String>,
  pub reason: String,
  pub state: &'static str,
  pub created_at: String,
  pub decided_at: Option<String>,
  pub operation_id: Option<String>,
  /// the app's site a publish or restore is for
  #[serde(skip_serializing_if = "Option::is_none")]
  pub site: Option<String>,
  /// a publish or restore: the version its plan was made on top of
  #[serde(skip_serializing_if = "Option::is_none")]
  pub base: Option<u64>,
  /// out of date while it waits: a coin it spends is gone, or its site has a newer version
  #[serde(skip_serializing_if = "Option::is_none")]
  pub stale: Option<Stale>,
  /// the person asked for it to be planned again (redoRequest), and the new plan isn't here yet
  #[serde(skip_serializing_if = "Option::is_none")]
  pub redoing: Option<bool>,
}

/// Why a waiting request is out of date.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Stale {
  /// coins or head
  pub reason: &'static str,
  pub detail: String,
  /// head: the site's newest version now
  #[serde(skip_serializing_if = "Option::is_none")]
  pub head: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
  pub id: String,
  pub agent_id: String,
  pub at: String,
  pub network: String,
  pub tool: String,
  pub summary: String,
  pub outcome: &'static str,
  pub amount: Option<u64>,
  pub operation_id: Option<String>,
  /// "you": the person, in the app; absent: the agent
  #[serde(skip_serializing_if = "Option::is_none")]
  pub by: Option<&'static str>,
  /// the request it belongs to: the ask, its re-plans and the decision share it
  #[serde(skip_serializing_if = "Option::is_none")]
  pub request_id: Option<String>,
  /// a plan made again: the old plan's txids, then the new one's
  #[serde(skip_serializing_if = "Option::is_none")]
  pub replan: Option<ni_agent::Replan>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditRequest {
  #[serde(default)]
  pub agent_id: Option<String>,
  #[serde(default)]
  pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct DeclineRequest {
  pub id: String,
  #[serde(default)]
  pub reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct AgentSetup {
  pub command: String,
  pub args: Vec<String>,
  pub env: BTreeMap<String, String>,
}

// ---------------------------------------------------------------- settings

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Endpoints {
  pub ord: String,
  pub esplora: Option<String>,
  pub rpc: Option<String>,
  pub indexer: Option<String>,
  pub faucet: Option<String>,
  pub explorer: Option<String>,
  /// The network's domain for site hosts (PROTOCOL.md, Site hosts): Share links go to https://<name's label>.<it>/.
  /// None until the project has its domain; then the mirror's /ni/<name>/. In an update, absent leaves it as it is
  /// and null clears it.
  #[serde(
    rename = "sitesDomain",
    default,
    deserialize_with = "some_or_null",
    skip_serializing_if = "Option::is_none"
  )]
  pub sites_domain: Option<Option<String>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fees {
  pub preset: String,
  pub custom_rate: f64,
  pub postage: u64,
  pub max_fee_rate: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Appearance {
  pub theme: String,
  pub unit: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
  pub network: String,
  pub endpoints: BTreeMap<String, Endpoints>,
  pub fees: Fees,
  pub advanced: bool,
  pub appearance: Appearance,
  pub lock_after_minutes: u32,
  /// Mainnet: a spend over this many litoshis asks for the password again as it is confirmed; 0 asks every time
  pub confirm_above: u64,
  /// The passphrase is in the OS keychain ("Remember on this computer"): the app unlocks by itself when it starts,
  /// and `noshi mcp` can confirm by agents' allowances
  pub remember_passphrase: bool,
  /// the tip added to what you inscribe or mint, in litoshis; 0 (the default) is none
  pub tip: u64,
  /// the sites allowed to see this wallet (Connect), by origin: each can be disconnected
  pub apps: Vec<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeesUpdate {
  #[serde(default)]
  pub preset: Option<String>,
  #[serde(default)]
  pub custom_rate: Option<f64>,
  #[serde(default)]
  pub postage: Option<u64>,
  #[serde(default)]
  pub max_fee_rate: Option<f64>,
}

#[derive(Debug, Default, Deserialize)]
pub struct AppearanceUpdate {
  #[serde(default)]
  pub theme: Option<String>,
  #[serde(default)]
  pub unit: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsUpdate {
  #[serde(default)]
  pub network: Option<String>,
  #[serde(default)]
  pub endpoints: Option<BTreeMap<String, Endpoints>>,
  #[serde(default)]
  pub fees: Option<FeesUpdate>,
  #[serde(default)]
  pub advanced: Option<bool>,
  #[serde(default)]
  pub appearance: Option<AppearanceUpdate>,
  #[serde(default)]
  pub lock_after_minutes: Option<u32>,
  #[serde(default)]
  pub confirm_above: Option<u64>,
  /// false forgets a remembered passphrase; remembering one goes through unlock (it needs the passphrase)
  #[serde(default)]
  pub remember_passphrase: Option<bool>,
  #[serde(default)]
  pub tip: Option<u64>,
}

/// The tip for the plan being reviewed: an amount in litoshis (0 for none), or null for the setting's.
#[derive(Debug, Deserialize)]
pub struct PlanTipRequest {
  #[serde(default)]
  pub tip: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub struct CheckEndpointRequest {
  pub role: String,
  pub url: String,
}

// ---------------------------------------------------------------- browsing (ni-core's browse.rs has the answers)

#[derive(Debug, Deserialize)]
pub struct ResolveRequest {
  pub input: String,
}

#[derive(Debug, Deserialize)]
pub struct LocationRequest {
  pub location: String,
}

/// A page of the network's tokens of one standard (`rune` or `ltc20`), from the last page's `next`.
#[derive(Debug, Default, Deserialize)]
pub struct TokensRequest {
  pub standard: String,
  #[serde(default)]
  pub cursor: Option<String>,
}

/// A page of the network's names: `before` a registration's id.
#[derive(Debug, Default, Deserialize)]
pub struct NamesRequest {
  #[serde(default)]
  pub before: Option<String>,
  #[serde(default)]
  pub limit: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
pub struct FilesRequest {
  /// "bitcoin" for Bitcoin's files (Endpoints::bitcoin); this network's without one
  #[serde(default)]
  pub chain: Option<String>,
  /// a kind (image) or a type (image/gif): every file without one
  #[serde(default, rename = "type")]
  pub of: Option<String>,
  /// a file's id: the files older than it
  #[serde(default)]
  pub before: Option<String>,
  #[serde(default)]
  pub limit: Option<u32>,
}

#[derive(Debug, Default, Deserialize)]
pub struct FeedRequest {
  /// a height: entries below it
  #[serde(default)]
  pub before: Option<u32>,
  #[serde(default)]
  pub limit: Option<u32>,
  /// following (the sites bookmarked to follow) or rings (the webrings this wallet holds or its sites list)
  #[serde(default)]
  pub only: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub struct RandomRequest {
  #[serde(default)]
  pub not: Option<Vec<String>>,
  #[serde(default)]
  pub ring: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct NetworkSearchRequest {
  pub query: String,
  #[serde(default)]
  pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct BookmarkRequest {
  pub location: String,
  pub title: String,
  #[serde(default)]
  pub folder: Option<String>,
  #[serde(default)]
  pub follow: Option<bool>,
}

/// A recipient for the address book (ni-core's contacts.rs).
#[derive(Debug, Deserialize)]
pub struct ContactRequest {
  pub label: String,
  pub address: String,
}

#[derive(Debug, Deserialize)]
pub struct ContactUpdateRequest {
  pub id: String,
  #[serde(default)]
  pub label: Option<String>,
  #[serde(default)]
  pub address: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct BookmarkUpdateRequest {
  pub id: String,
  #[serde(default)]
  pub title: Option<String>,
  /// absent: unchanged; null: out of any folder
  #[serde(default, deserialize_with = "some_or_null")]
  pub folder: Option<Option<String>>,
  #[serde(default)]
  pub follow: Option<bool>,
}

#[derive(Debug, Deserialize)]
pub struct VisitRequest {
  pub location: String,
  pub title: String,
}

/// A site's guestbook, a page of it: newest first, older than the sign `before`.
#[derive(Debug, Deserialize)]
pub struct GuestbookRequest {
  /// a name pointing at the site, or its root id
  pub name: String,
  #[serde(default)]
  pub before: Option<String>,
  #[serde(default)]
  pub limit: Option<u32>,
}

/// A guestbook's rules, from its site's holder (PROTOCOL.md, `guestbook`): what is left out is kept.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GuestbookRulesRequest {
  /// a name pointing at the site, or its root id
  pub site: String,
  /// anyone, names or nobody
  #[serde(default)]
  pub signers: Option<String>,
  /// the whole new list of sign ids and names to hide
  #[serde(default)]
  pub hide: Option<Vec<String>>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// Sign Guestbook: a `sign` op for a site (PROTOCOL.md, `sign`), anonymous or as one of this wallet's names.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignRequest {
  /// the site: a name pointing at it, or its root id
  pub site: String,
  pub message: String,
  /// a name this wallet holds, to sign as
  #[serde(default)]
  pub from: Option<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

// ---------------------------------------------------------------- events

/// What `ni://event` carries (BackendEvent).
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
  Operation {
    operation: Operation,
  },
  Block {
    height: u32,
    at: String,
  },
  Request {
    request: AgentRequest,
  },
  Wallet,
  Sites,
  Settings {
    settings: Settings,
  },
  /// The network view again while the Network screen is open (network.rs): on a new block, or when the mempool, the
  /// indexes or the wallet's transactions changed. `changed` names the parts that did: node, mempool, blocks, index,
  /// ours, problems (where it came from, what is unknown, what didn't answer); all of them after a network switch.
  Network {
    network: Box<NetworkView>,
    changed: Vec<String>,
  },
  /// A site's frame went to another page, by the window's navigation hook (sitehost.rs), never by the page's word:
  /// where the Go to bar says it is ("bob.ltc/about.html"), and the frame's URL in the site's own origin. A hint: the
  /// hook can't tell the site's frame from a frame within it (an <iframe>, a <frameset>), whose page sends it too.
  Page {
    location: String,
    url: String,
  },
}

// --- what an app in noshi's frame asks of the wallet (asks.rs) ---

/// Which app asks: its exact origin, as noshi checked the message's.
#[derive(Debug, Default, Deserialize)]
pub struct AppRequest {
  pub app: String,
}

/// Connect's answer.
#[derive(Debug, Default, Deserialize)]
pub struct AppAllowRequest {
  pub app: String,
  pub allow: bool,
}

/// Coins to buy something with that costs `amount` litoshis.
#[derive(Debug, Default, Deserialize)]
pub struct AppCoinsRequest {
  pub app: String,
  pub amount: u64,
}

/// The key a thing is sold under: `id` the inscription, or the address things are at.
#[derive(Debug, Default, Deserialize)]
pub struct AppSellerRequest {
  pub app: String,
  #[serde(default)]
  pub id: Option<String>,
}

/// Transactions the app hands over (PSBTs, base64) and what it says they are for.
#[derive(Debug, Default, Deserialize)]
pub struct AppLookRequest {
  pub app: String,
  pub psbts: Vec<String>,
  #[serde(default)]
  pub intent: serde_json::Value,
}

/// A look, by its id.
#[derive(Debug, Default, Deserialize)]
pub struct AppIdRequest {
  pub app: String,
  pub id: String,
}

/// The sheet's button, with the password where mainnet asks for it.
#[derive(Debug, Default, Deserialize)]
pub struct AppSignRequest {
  pub app: String,
  pub id: String,
  #[serde(default)]
  pub passphrase: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct AppSigned {
  /// base64, in the order they were handed over
  pub psbts: Vec<String>,
  /// a purchase's txid
  pub txid: Option<String>,
}

/// The app says a purchase it was handed signed didn't go out.
#[derive(Debug, Default, Deserialize)]
pub struct AppReleaseRequest {
  pub app: String,
  pub txid: String,
}

#[derive(Debug, Serialize)]
pub struct AppReleased {
  /// none of its coins was spent: they are the wallet's again, and nothing was paid
  pub released: bool,
}

/// An LTC-20 transfer the app asks the wallet to inscribe for a listing: the Market's `inscribe-transfer` request.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInscribeTransferRequest {
  pub app: String,
  pub tick: String,
  pub amount: String,
  pub address: String,
  pub content_type: String,
  pub body: String,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// A thing to bring home from its sale box (ni-core's plan_market_home): its inscription id, a name, or the box coin's
/// outpoint (a rune lot has no id).
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketHomeRequest {
  pub thing: String,
  /// what the wallet calls it ("alice.ltc", "avatar.svg"), for the plan's headline: ni-core names it by its id
  #[serde(default)]
  pub label: Option<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// Stop selling at the terms with this txid.
#[derive(Debug, Default, Deserialize)]
pub struct AppWithdrawRequest {
  pub app: String,
  pub terms: String,
  /// the listing's id the Market gave it (64 hex): the request names it beside the terms
  pub listing: String,
}

#[derive(Debug, Serialize)]
pub struct AppWithdrawn {
  /// the signed request, hex
  pub request: String,
}

// ---------------------------------------------------------------- tokens: runes and LTC-20 (tokens.rs)

/// A rune, by its name (spacers optional) or its id (`<block>:<tx>`).
#[derive(Debug, Default, Deserialize)]
pub struct RuneRequest {
  pub rune: String,
}

/// A rune as ord has it, for the mint and send screens. Amounts are decimal text in the rune's own units (its
/// divisibility applied), counts as ord sent them: both can pass what a float holds.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneDetail {
  pub id: String,
  /// with its spacers, as ord writes it
  pub name: String,
  pub symbol: Option<String>,
  pub divisibility: u8,
  /// a mint in the next block counts: its terms are open and its cap isn't reached
  pub mintable: bool,
  /// what one mint gives, when its terms say
  pub per_mint: Option<String>,
  /// how many mints there have been
  pub mints: Option<String>,
  /// how many mints its terms allow
  pub cap: Option<String>,
}

/// A rune minted once, or `repeat` times (UniSat's repeat mint), a transaction each.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneMintRequest {
  pub rune: String,
  #[serde(default)]
  pub repeat: Option<u32>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// `amount` of `rune` in its own units ("12.5"), to `to`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneSendRequest {
  pub rune: String,
  pub amount: String,
  pub to: String,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// One rune to several recipients in one transaction, as `ord wallet split` sends it and `noshi rune send <rune>
/// <address>:<amount>...` does: each recipient's amount, in the rune's own units, on an output of its own, in the
/// order given.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneSendBatchRequest {
  pub rune: String,
  pub recipients: Vec<RuneRecipient>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// A recipient of a rune send: its address, and `amount` ("12.5") of the rune.
#[derive(Debug, Deserialize)]
pub struct RuneRecipient {
  pub to: String,
  pub amount: String,
}

/// A new rune, as `noshi rune etch` takes it (ni-core's EtchRequest): its name with spacers, one character for its
/// symbol, its decimals, what the etcher gets at once, the open mint if anyone may mint it, turbo, and the parents its
/// inscription is a child of. Amounts are decimal text in the rune's own units, a cap as text too (a u128 can pass
/// what a float holds).
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneEtchRequest {
  pub rune: String,
  #[serde(default)]
  pub symbol: Option<String>,
  #[serde(default)]
  pub divisibility: u8,
  #[serde(default)]
  pub premine: Option<String>,
  #[serde(default)]
  pub mint: Option<EtchMint>,
  /// takes part in future runestone upgrades (ord's turbo)
  #[serde(default)]
  pub turbo: bool,
  /// the inscription the etching rides on; its name as plain text when there is none
  #[serde(default)]
  pub file: Option<EtchFileRequest>,
  /// inscriptions this wallet holds that the etching's inscription is a child of (ord's batch `parents`), by id
  #[serde(default)]
  pub parents: Vec<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// An open mint: `cap` mints of `amount` each, from block `start_height` to `end_height` (the end not included), and
/// from `start_offset` to `end_offset` blocks after the etching (ord's `+N`), each end left out for no limit.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EtchMint {
  pub amount: String,
  pub cap: String,
  #[serde(default)]
  pub start_height: Option<u64>,
  #[serde(default)]
  pub end_height: Option<u64>,
  #[serde(default)]
  pub start_offset: Option<u64>,
  #[serde(default)]
  pub end_offset: Option<u64>,
}

/// The etching's inscription, as a file to inscribe is sent (InscribeRequest's files).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EtchFileRequest {
  pub name: String,
  #[serde(default)]
  pub content_type: Option<String>,
  pub base64: String,
}

/// An LTC-20 token by its tick (4 bytes, any case).
#[derive(Debug, Default, Deserialize)]
pub struct TickRequest {
  pub tick: String,
}

/// An LTC-20 message: `op` deploy (`max`, and `lim` and `dec` when wanted), mint or transfer (`amt`). Amounts are
/// decimal text, as the message carries them. A mint may be `repeat`ed, the same mint inscribed that many times at once.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ltc20Request {
  pub op: String,
  pub tick: String,
  #[serde(default)]
  pub max: Option<String>,
  #[serde(default)]
  pub lim: Option<String>,
  #[serde(default)]
  pub dec: Option<u8>,
  #[serde(default)]
  pub amt: Option<String>,
  #[serde(default)]
  pub repeat: Option<usize>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// Several transfers of one LTC-20 token inscribed at once (each a step 1), as UniSat inscribes several: an amount
/// each, decimal text.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ltc20BatchRequest {
  pub tick: String,
  pub amounts: Vec<String>,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// A transfer's second step: the transfer inscription, sent to `to`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ltc20SendRequest {
  pub inscription: String,
  pub to: String,
  #[serde(default)]
  pub fee_rate: Option<f64>,
}

/// The wallet's LTC-20, at the one address its messages speak for (the inscription address): what the mirror counts
/// there, and the transfers inscribed and not sent yet.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ltc20Wallet {
  pub address: String,
  /// the mirror counts LTC-20: without it nothing can be checked, so nothing is planned
  pub counted: bool,
  pub balances: Vec<ni_core::clients::Ltc20Held>,
  /// the mirror lists the transfers waiting at the address; without it they are the app's own record, unchecked
  pub listed: bool,
  pub transfers: Vec<Ltc20Waiting>,
}

/// A transfer inscription not sent yet.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Ltc20Waiting {
  pub inscription: String,
  pub number: Option<i64>,
  pub tick: String,
  pub amount: String,
  /// `ready`: counted by the index, to send; `inscribing`: not in a block yet; `unchecked`: in a block, on a mirror
  /// that can't say whether it counts; `uncounted`: in a block, and the index didn't count it (sending it moves
  /// nothing)
  pub state: &'static str,
  /// the output the index counts it by, where the mirror listed it
  #[serde(skip)]
  pub outpoint: Option<String>,
}
