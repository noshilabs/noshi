// What a command rejects with: the interface's BackendErrorShape (ui/src/backend/types.ts), `{ code, message, short? }`.
// `code` is the interface's word for what it does next (`locked` opens the unlock field, `insufficient-funds` the
// funding box with `short`, `expired` plans again); `core` is ni-core's Error::code() as it is, for logs and agents.
// Messages are ni-core's, written for people, and never hold a secret.

use {ni_core::Error, serde::Serialize};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AppError {
  pub code: &'static str,
  pub message: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub short: Option<u64>,
  pub core: &'static str,
}

pub type Result<T, E = AppError> = std::result::Result<T, E>;

impl AppError {
  fn new(code: &'static str, message: impl Into<String>) -> Self {
    Self {
      code,
      message: message.into(),
      short: None,
      core: code,
    }
  }

  pub fn invalid(message: impl Into<String>) -> Self {
    Self::new("invalid", message)
  }

  pub fn not_found(message: impl Into<String>) -> Self {
    Self::new("not-found", message)
  }

  pub fn conflict(message: impl Into<String>) -> Self {
    Self::new("conflict", message)
  }

  pub fn denied(message: impl Into<String>) -> Self {
    Self::new("denied", message)
  }

  pub fn expired(message: impl Into<String>) -> Self {
    Self::new("expired", message)
  }

  /// A fee over Settings' highest fee rate: the review says so on its own, with a slower speed to pick and the limit
  /// in Preferences to raise. The core's own cap (as Bitcoin Core's maxfeerate and maxtxfee refuse one) is "fee-cap",
  /// which Preferences can't raise.
  pub fn fee_limit(message: impl Into<String>) -> Self {
    Self::new("fee-limit", message)
  }

  /// Mainnet, over Settings.confirmAbove: the spend needs the password with it (the interface asks for it).
  pub fn passphrase(message: impl Into<String>) -> Self {
    Self::new("passphrase", message)
  }

  /// Money missing: the interface opens the funding box with `short`.
  pub fn insufficient(short: u64, message: impl Into<String>) -> Self {
    Self {
      short: Some(short),
      ..Self::new("insufficient-funds", message)
    }
  }

  pub fn internal(message: impl Into<String>) -> Self {
    Self::new("internal", message)
  }

  /// Stop came first (stop): the call gave up, and what it had asked for with it.
  pub fn cancelled(message: impl Into<String>) -> Self {
    Self::new("cancelled", message)
  }

  /// A local file or folder that couldn't be read or written.
  pub fn file(path: impl AsRef<std::path::Path>, err: impl std::fmt::Display) -> Self {
    Self::new("invalid", format!("{}: {err}", path.as_ref().display()))
  }
}

impl std::fmt::Display for AppError {
  fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
    f.write_str(&self.message)
  }
}

impl std::error::Error for AppError {}

impl From<Error> for AppError {
  fn from(err: Error) -> Self {
    let core = err.code();
    let code = match core {
      "invalid" | "nothing-to-publish" | "setup" | "file" => "invalid",
      "insufficient-funds" => "insufficient-funds",
      "name-taken" | "rejected" | "reveal-window" => "conflict",
      "no-wallet" | "not-found" => "not-found",
      "locked" => "locked",
      "wrong-passphrase" | "not-allowed" | "refused" => "denied",
      "network" | "node" => "network",
      "stale" | "unknown-plan" => "expired",
      // the core's fee caps, by whatever name the core gives them: every one of its codes for a fee says so. Not
      // "fee-limit": Preferences can't raise them, only `config set maxFee` or --max-fee, as the message says
      fee if fee.contains("fee") => "fee-cap",
      _ => "internal",
    };
    let short = match &err {
      Error::InsufficientFunds { needed, available } => Some(needed.saturating_sub(*available)),
      _ => None,
    };
    Self {
      code,
      message: err.to_string(),
      short,
      core,
    }
  }
}

impl From<std::io::Error> for AppError {
  fn from(err: std::io::Error) -> Self {
    Self::internal(err.to_string())
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn codes_the_interface_acts_on() {
    let err = AppError::from(Error::InsufficientFunds {
      needed: 30_000,
      available: 12_000,
    });
    assert_eq!(
      (err.code, err.core, err.short),
      ("insufficient-funds", "insufficient-funds", Some(18_000))
    );
    assert_eq!(AppError::from(Error::Locked).code, "locked");
    let stale = AppError::from(Error::Stale("the coin x:0 was spent".into()));
    assert_eq!((stale.code, stale.core), ("expired", "stale"));
    assert_eq!(AppError::from(Error::WrongPassphrase).code, "denied");
    assert_eq!(AppError::passphrase("type it").code, "passphrase");
    assert_eq!(AppError::fee_limit("over").code, "fee-limit");
    // the core's cap: not the Settings limit, since Preferences can't raise it
    let cap = AppError::from(Error::FeeTooHigh("pays 0.2 LTC".into()));
    assert_eq!((cap.code, cap.core), ("fee-cap", "fee-too-high"));
    let gone = AppError::from(Error::NotFound(
      "No inscription x on this network's ord".into(),
    ));
    assert_eq!((gone.code, gone.core), ("not-found", "not-found"));
    let unreachable = AppError::from(Error::Unreachable {
      url: "http://mirror.test".into(),
      reason: "no connection".into(),
    });
    assert_eq!(unreachable.code, "network");
    let json = serde_json::to_value(AppError::from(Error::NoWallet)).unwrap();
    assert_eq!(json["code"], "not-found");
    assert_eq!(json["core"], "no-wallet");
    assert!(json.get("short").is_none());
  }
}
