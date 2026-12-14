// Errors say what went wrong in words a person can act on: they reach the app's review sheet, the CLI and agents as
// they are. They never hold a secret (no phrase, passphrase, key or RPC login), so they can be logged.

use ni_protocol::OpError;

pub type Result<T, E = Error> = std::result::Result<T, E>;

#[derive(Debug, thiserror::Error)]
pub enum Error {
  /// The caller asked for something that can't be done as asked: a bad address, name, amount, fee rate, path.
  #[error("{0}")]
  Invalid(String),

  /// An op that breaks the protocol's rules (ni-protocol says which).
  #[error("{0}")]
  Op(#[from] OpError),

  #[error("Not enough funds: need {needed} litoshis, have {available}")]
  InsufficientFunds { needed: u64, available: u64 },

  #[error("{name} is taken (registration {registration}); the first one counts")]
  NameTaken { name: String, registration: String },

  #[error("Nothing to publish: the files are the same as the newest version")]
  NothingToPublish,

  /// Something this needs is not set up: a server for the network, a wallet.
  #[error("{0}")]
  Setup(String),

  #[error("No wallet here yet: create or import one")]
  NoWallet,

  /// Nothing on the chain (or on this network's servers) answers to it: an inscription, a page, a webring.
  #[error("{0}")]
  NotFound(String),

  #[error("The wallet is locked: unlock it with its passphrase")]
  Locked,

  #[error("Wrong passphrase")]
  WrongPassphrase,

  #[error("Can't reach {url}: {reason}")]
  Unreachable { url: String, reason: String },

  #[error("{url} answered HTTP {status}{}", detail(.body))]
  Http {
    url: String,
    status: u16,
    body: String,
  },

  /// A server answered, but not with what it should have.
  #[error("{url} sent something unexpected: {reason}")]
  BadReply { url: String, reason: String },

  #[error("The node: {method}: {message}")]
  Rpc {
    method: String,
    code: i64,
    message: String,
  },

  #[error("The node refuses the {what}: {reason}")]
  Rejected { what: String, reason: String },

  /// The plan was built on coins or chain state that changed since: plan it again.
  #[error("This plan is out of date ({0}); plan it again")]
  Stale(String),

  #[error("No plan {0}: plans are kept until they are confirmed, for 30 minutes at most")]
  UnknownPlan(String),

  /// A transaction somebody else laid out that the wallet will not sign (effect.rs says why).
  #[error("Not signed: {0}")]
  Refused(String),

  /// A plan an agent may not confirm by itself; the user can.
  #[error("{0}")]
  NotAllowed(String),

  /// A local file or folder.
  #[error("{path}: {reason}")]
  File { path: String, reason: String },

  /// A check that failed where it never should: the wallet stops rather than send something it didn't plan.
  #[error("Stopped before sending anything: {0}")]
  Bug(String),

  /// A transaction whose fee is past the absurd-fee guards (tx::MAX_TX_FEE and MAX_FEE_RATE, Litecoin Core's
  /// -maxtxfee and HIGH_TX_FEE_PER_KB): never signed unless the person raised the limit.
  #[error("{0}")]
  FeeTooHigh(String),
}

fn detail(body: &str) -> String {
  let body = body.trim();
  if body.is_empty() {
    return String::new();
  }
  let short = body.chars().take(200).collect::<String>();
  format!(": {short}")
}

impl Error {
  pub(crate) fn invalid(message: impl Into<String>) -> Self {
    Self::Invalid(message.into())
  }

  pub(crate) fn not_found(message: impl Into<String>) -> Self {
    Self::NotFound(message.into())
  }

  /// A server didn't answer at all (or a proxy in front of it said so): what a browser shows as "can't reach".
  pub fn unreachable(&self) -> bool {
    matches!(self, Self::Unreachable { .. })
      || matches!(self, Self::Http { status, .. } if matches!(status, 502..=504))
  }

  pub(crate) fn bug(message: impl Into<String>) -> Self {
    Self::Bug(message.into())
  }

  pub(crate) fn file(path: impl AsRef<std::path::Path>, reason: impl ToString) -> Self {
    Self::File {
      path: path.as_ref().display().to_string(),
      reason: reason.to_string(),
    }
  }

  /// A short, stable name for the kind of error, for `--json` and agents.
  pub fn code(&self) -> &'static str {
    match self {
      Self::Invalid(_) | Self::Op(_) => "invalid",
      Self::InsufficientFunds { .. } => "insufficient-funds",
      Self::NameTaken { .. } => "name-taken",
      Self::NothingToPublish => "nothing-to-publish",
      Self::Setup(_) => "setup",
      Self::NoWallet => "no-wallet",
      Self::NotFound(_) => "not-found",
      Self::Locked => "locked",
      Self::WrongPassphrase => "wrong-passphrase",
      Self::Unreachable { .. } | Self::Http { .. } | Self::BadReply { .. } => "network",
      Self::Rpc { .. } => "node",
      Self::Rejected { .. } => "rejected",
      Self::Stale(_) => "stale",
      Self::UnknownPlan(_) => "unknown-plan",
      Self::NotAllowed(_) => "not-allowed",
      Self::Refused(_) => "refused",
      Self::File { .. } => "file",
      Self::Bug(_) => "bug",
      Self::FeeTooHigh(_) => "fee-too-high",
    }
  }
}
