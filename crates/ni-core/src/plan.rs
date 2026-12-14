// The plan/confirm contract (docs/APP.md, "One way to spend"): every face (the app, `ni`, `noshi mcp`) shows a Plan, and
// confirming it gives an Operation, which the journal follows until it is final. JSON is camelCase; amounts are
// litoshis, as integers. The app's review sheet (ui/src/backend/types.ts) and agents get the same JSON.
//
//   Plan       id (the first txid), kind, network, summary (plain lines, as the CLI prints them), feeRate (lit/vB),
//              inscriptions (with the kind of NI op each carries and their bytes), reused files, the transactions with
//              every input and output, fees (their total is what leaves the spendable balance), blocks until done,
//              and whether the coins were picked by hand
//   Operation  id (the plan's), kind, state, txids, name or site, finalHeight, error, createdAt, updatedAt
//
// Beyond what the interface reads, each inscription has its `id` and its op in full (`body`), each transaction its
// `txid` (both known before signing), and fees have `payment` (what a send pays the recipient, part of the total).

use {
  crate::{error::Error, network::Network},
  serde::{Deserialize, Deserializer, Serialize},
  std::{fmt, str::FromStr},
};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum PlanKind {
  #[serde(rename = "name.claim")]
  NameClaim,
  #[serde(rename = "name.set")]
  NameSet,
  #[serde(rename = "name.transfer")]
  NameTransfer,
  #[serde(rename = "site.publish")]
  SitePublish,
  #[serde(rename = "site.restore")]
  SiteRestore,
  #[serde(rename = "ring.create")]
  RingCreate,
  #[serde(rename = "ring.update")]
  RingUpdate,
  #[serde(rename = "guestbook.sign")]
  GuestbookSign,
  #[serde(rename = "guestbook.rules")]
  GuestbookRules,
  #[serde(rename = "inscribe")]
  Inscribe,
  #[serde(rename = "send")]
  Send,
  /// moving an inscription that isn't a name (a site root or version, a webring, any other) to an address
  #[serde(rename = "transfer")]
  Transfer,
  #[serde(rename = "recover")]
  Recover,
  /// minting a rune: one transaction with a mint runestone
  #[serde(rename = "rune.mint")]
  RuneMint,
  /// sending runes to an address: one transaction whose runestone gives the amount to the recipient and the rest back
  #[serde(rename = "rune.send")]
  RuneSend,
  /// etching a new rune, as `ord wallet batch` does: a commit, then after it matures a reveal whose runestone etches it
  #[serde(rename = "rune.etch")]
  RuneEtch,
  /// buying a thing on the Market: the wallet's half of a purchase, which the Market co-signs and sends
  #[serde(rename = "market.buy")]
  MarketBuy,
  /// putting a thing up for sale on the Market: its move into a sale box the wallet can still leave alone, and the terms
  #[serde(rename = "market.list")]
  MarketList,
  /// ending a sale on the Market: a request signed by the thing's key; nothing moves
  #[serde(rename = "market.stop")]
  MarketStop,
  /// splitting a coin of money into several, all the wallet's own: only the fee leaves it
  #[serde(rename = "split")]
  Split,
  /// signing a message with one of the wallet's keys (BIP-322), for a login or a proof: nothing moves and nothing is
  /// paid, and no allowance ever lets an agent do it by itself
  #[serde(rename = "message.sign")]
  MessageSign,
}

impl PlanKind {
  pub const ALL: [PlanKind; 21] = [
    Self::NameClaim,
    Self::NameSet,
    Self::NameTransfer,
    Self::SitePublish,
    Self::SiteRestore,
    Self::RingCreate,
    Self::RingUpdate,
    Self::GuestbookSign,
    Self::GuestbookRules,
    Self::Inscribe,
    Self::Send,
    Self::Transfer,
    Self::Recover,
    Self::RuneMint,
    Self::RuneSend,
    Self::RuneEtch,
    Self::MarketBuy,
    Self::MarketList,
    Self::MarketStop,
    Self::Split,
    Self::MessageSign,
  ];

  /// What an allowance with no list of kinds lets an agent do by itself: every kind but signing guestbooks, which
  /// speaks for the user (as one of their names) after reading strangers' text, and giving away a name, any other
  /// inscription or runes, which a daily budget can't weigh (it costs only the fee and postage): those take the user's
  /// own say-so. So do the Market's kinds: buying from a stranger, setting a price on something of the user's, or
  /// taking it off sale are the user's decisions, whatever they cost. Signing a message is never an agent's to do by
  /// itself, listed or not (allowance.rs, Policy::evaluate): it speaks for the user, for nothing a budget weighs.
  pub fn by_default(self) -> bool {
    !matches!(
      self,
      Self::GuestbookSign
        | Self::NameTransfer
        | Self::Transfer
        | Self::RuneSend
        | Self::MarketBuy
        | Self::MarketList
        | Self::MarketStop
        | Self::MessageSign
    )
  }

  pub fn as_str(self) -> &'static str {
    match self {
      Self::NameClaim => "name.claim",
      Self::NameSet => "name.set",
      Self::NameTransfer => "name.transfer",
      Self::SitePublish => "site.publish",
      Self::SiteRestore => "site.restore",
      Self::RingCreate => "ring.create",
      Self::RingUpdate => "ring.update",
      Self::GuestbookSign => "guestbook.sign",
      Self::GuestbookRules => "guestbook.rules",
      Self::Inscribe => "inscribe",
      Self::Send => "send",
      Self::Transfer => "transfer",
      Self::Recover => "recover",
      Self::RuneMint => "rune.mint",
      Self::RuneSend => "rune.send",
      Self::RuneEtch => "rune.etch",
      Self::MarketBuy => "market.buy",
      Self::MarketList => "market.list",
      Self::MarketStop => "market.stop",
      Self::Split => "split",
      Self::MessageSign => "message.sign",
    }
  }
}

impl fmt::Display for PlanKind {
  fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
    f.write_str(self.as_str())
  }
}

impl FromStr for PlanKind {
  type Err = Error;

  fn from_str(s: &str) -> Result<Self, Error> {
    Self::ALL
      .into_iter()
      .find(|kind| kind.as_str() == s)
      .ok_or_else(|| Error::invalid(format!("Unknown plan kind \"{s}\"")))
  }
}

/// A new inscription in a plan.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanInscription {
  /// its place among the plan's inscriptions, from 0
  pub index: usize,
  pub id: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub path: Option<String>,
  pub content_type: String,
  pub bytes: usize,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub parent: Option<String>,
  /// the kind of NI op it carries: name, set, commit, ring, sign or guestbook
  #[serde(
    default,
    skip_serializing_if = "Option::is_none",
    deserialize_with = "op_kind"
  )]
  pub op: Option<String>,
  /// that op in full, as JSON (the inscription's body)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub body: Option<serde_json::Value>,
  /// the body's size before compression; `bytes` is what is inscribed
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub raw_bytes: Option<usize>,
  /// ord's content encoding (tag 9), when the body is compressed: br or gzip
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub encoding: Option<String>,
  /// the CBOR metadata's size (tag 5), apart from the body
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub metadata_bytes: Option<usize>,
  /// its sat in its output, when it isn't the output's first (ord's pointer, tag 2, points there)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub pointer: Option<u64>,
  /// SHA-256 hex digest of the inscribed body bytes, so `noshi approve` verifies exact content rather than byte length alone
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub sha256: Option<String>,
}

/// An op's kind; a plan kept before 2026-10-31 (the app's, an agent's request) has the whole op here.
fn op_kind<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<String>, D::Error> {
  Ok(
    match Option::<serde_json::Value>::deserialize(deserializer)? {
      Some(serde_json::Value::String(kind)) => Some(kind),
      Some(op) => op["op"].as_str().map(String::from),
      None => None,
    },
  )
}

/// A file a version keeps from the chain instead of inscribing it again.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Reused {
  pub path: String,
  pub id: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TxRole {
  Commit,
  Reveal,
  Send,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum InputKind {
  /// spendable money
  Coin,
  /// an output holding an inscription: a parent, or what a transfer moves; or one holding the runes a rune send moves
  Parent,
  /// a commit output, spent by its reveal or swept back
  Commit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum OutputKind {
  /// holds inscriptions (new ones, a parent going back, an inscription moving), or runes (minted, sent, kept)
  Postage,
  Change,
  /// a tip (plans made while the wallet charged a service fee say "service-fee")
  #[serde(alias = "service-fee")]
  Tip,
  Payment,
  Commit,
  /// a runestone (OP_RETURN, no value): what a rune mint, send or etching says
  Runestone,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxInput {
  /// `<txid>:<vout>`
  pub outpoint: String,
  pub value: u64,
  pub address: String,
  pub kind: InputKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TxOutput {
  pub address: String,
  pub value: u64,
  pub kind: OutputKind,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanTx {
  pub role: TxRole,
  pub txid: String,
  pub vsize: usize,
  pub fee: u64,
  pub inputs: Vec<TxInput>,
  pub outputs: Vec<TxOutput>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum PaymentKind {
  /// a gift to The New Internet the person chose; never added by itself
  Tip,
}

/// What a plan pays someone besides the network and a send's recipient: one output of one of its transactions.
/// Confirm checks each against the transaction it signs, and that the transactions pay nothing else like it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
  pub kind: PaymentKind,
  pub address: String,
  /// litoshis
  pub amount: u64,
  /// which of the plan's transactions pays it (an index into `txs`), and which of its outputs
  pub tx: usize,
  pub vout: u32,
}

/// What a plan costs, in litoshis.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fees {
  /// every transaction's fee
  pub network: u64,
  /// what stays in the outputs that hold the new inscriptions; for a rune send, what coins add to the runes' outputs
  pub postage: u64,
  /// the tip, when the person added one (plans made while the wallet charged a service fee say "service")
  #[serde(default, alias = "service")]
  pub tip: u64,
  /// about what the tip is in US dollars, when it is real money and a public price source answered
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub tip_usd: Option<f64>,
  /// what a send pays its recipient
  #[serde(default)]
  pub payment: u64,
  /// what leaves the wallet's spendable money: all of the above
  pub total: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
  pub id: String,
  pub kind: PlanKind,
  pub network: Network,
  pub summary: Vec<String>,
  pub fee_rate: f64,
  pub inscriptions: Vec<PlanInscription>,
  pub reused: Vec<Reused>,
  pub txs: Vec<PlanTx>,
  pub fees: Fees,
  /// what it pays besides the network and a send's recipient: a tip, when the person added one
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub payments: Vec<Payment>,
  /// blocks until it is done: confirmed
  pub blocks: u32,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub expires_at: Option<String>,
  /// the coins were picked by hand (coin control), not by the wallet
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub picked_by_hand: Option<bool>,
  /// the wallet account it spends from (accounts.rs): only that account's wallet confirms it
  #[serde(default)]
  pub account: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OpState {
  Planned,
  /// signed and journaled, not sent yet
  Signed,
  /// a name's commit is out; its reveal waits for the commit's block
  Committed,
  /// everything is sent
  Revealed,
  /// everything is in a block
  Confirmed,
  /// nothing can undo it any more: for a name, nothing can beat it (commit height + 6)
  Final,
  /// a transaction was refused; nothing more was sent
  Failed,
  /// a commit whose reveal can't go through any more: recover its coins
  Stuck,
}

impl OpState {
  pub fn is_done(self) -> bool {
    matches!(self, Self::Final | Self::Failed)
  }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
  pub id: String,
  pub kind: PlanKind,
  pub state: OpState,
  pub txids: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub name: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub site: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub final_height: Option<u32>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub error: Option<String>,
  /// What it did with money, from the plan it was confirmed from: kept with the operation, so the history says it
  /// without the plan (an operation the `ni` CLI wrote has none)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub money: Option<Money>,
  /// a message signed (message.sign): the BIP-322 signature, base64, as UniSat's signMessage gives it
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub signature: Option<String>,
  pub created_at: String,
  pub updated_at: String,
}

/// An operation's money, in litoshis: what left the wallet's spendable coins, the network's part of it, and what a
/// payment brought someone else, with where it went.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Money {
  pub spent: u64,
  pub fee: u64,
  pub paid: u64,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub to: Option<String>,
}

impl Money {
  /// A plan's money: its totals, and the first payment's address.
  pub fn of(plan: &Plan) -> Self {
    Self {
      spent: plan.fees.total,
      fee: plan.fees.network,
      paid: plan.fees.payment,
      to: plan
        .txs
        .iter()
        .flat_map(|tx| &tx.outputs)
        .find(|o| o.kind == OutputKind::Payment)
        .map(|o| o.address.clone()),
    }
  }
}

// --- words, as the `ni` CLI prints them (packages/skill/src/format.js) ---

/// "10,496"
pub fn format_lit(n: u64) -> String {
  let digits = n.to_string();
  let mut out = String::new();
  for (i, c) in digits.chars().enumerate() {
    if i > 0 && (digits.len() - i).is_multiple_of(3) {
      out.push(',');
    }
    out.push(c);
  }
  out
}

/// "1,250.5" for "1250.5": a decimal amount (a rune's, a token's) with its whole part grouped by thousands, its
/// fraction as written.
pub fn grouped(amount: &str) -> String {
  let (whole, fraction) = amount.split_once('.').unwrap_or((amount, ""));
  let mut out = match whole.parse::<u128>() {
    Ok(n) if whole.bytes().all(|b| b.is_ascii_digit()) => {
      let digits = n.to_string();
      let mut out = String::new();
      for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
          out.push(',');
        }
        out.push(c);
      }
      out
    }
    _ => whole.to_string(),
  };
  if !fraction.is_empty() {
    out.push('.');
    out.push_str(fraction);
  }
  out
}

/// "0.00010496" for 10,496 litoshis (1 LTC = 100,000,000 litoshis).
pub fn format_ltc(lit: u64) -> String {
  format!("{}.{:08}", lit / 100_000_000, lit % 100_000_000)
}

/// Litoshis from an LTC amount in decimal ("0.01", "2.5").
pub fn parse_ltc(text: &str) -> Result<u64, Error> {
  let bad = || Error::invalid(format!("\"{text}\" is not an LTC amount (like 0.01)"));
  let text = text.trim();
  let (whole, frac) = text.split_once('.').unwrap_or((text, ""));
  let whole_ok = !whole.is_empty()
    && whole.len() <= 8
    && whole.bytes().all(|b| b.is_ascii_digit())
    && (whole == "0" || !whole.starts_with('0'));
  let frac_ok = frac.len() <= 8
    && frac.bytes().all(|b| b.is_ascii_digit())
    && (!frac.is_empty() || !text.contains('.'));
  if !whole_ok || !frac_ok {
    return Err(bad());
  }
  let lit = whole.parse::<u64>().map_err(|_| bad())? * 100_000_000
    + format!("{frac:0<8}").parse::<u64>().map_err(|_| bad())?;
  if lit == 0 {
    return Err(Error::invalid(format!(
      "\"{text}\" is not a positive amount"
    )));
  }
  Ok(lit)
}

/// "1.2 KB", "830 B"
pub fn format_bytes(n: usize) -> String {
  if n < 1000 {
    format!("{n} B")
  } else if n < 1_000_000 {
    format!("{:.1} KB", n as f64 / 1000.0)
  } else {
    format!("{:.2} MB", n as f64 / 1_000_000.0)
  }
}

/// Minutes per block, for "about N minutes".
pub const MINUTES_PER_BLOCK: f64 = 2.5;

/// "2 blocks (about 5 minutes)"
pub fn format_blocks(n: u32) -> String {
  format!(
    "{n} block{} (about {} minutes)",
    if n == 1 { "" } else { "s" },
    f64::from(n) * MINUTES_PER_BLOCK
  )
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn words() {
    assert_eq!(format_lit(10_496), "10,496");
    assert_eq!(format_lit(999), "999");
    assert_eq!(format_lit(1_000_000), "1,000,000");
    // amounts as written, the whole part grouped and the fraction left as it is
    assert_eq!(grouped("1250"), "1,250");
    assert_eq!(grouped("21000000.12345"), "21,000,000.12345");
    assert_eq!(grouped("25.5"), "25.5");
    assert_eq!(grouped("0.001"), "0.001");
    assert_eq!(grouped("-5"), "-5");
    assert_eq!(format_ltc(10_496), "0.00010496");
    assert_eq!(format_ltc(250_000_000), "2.50000000");
    assert_eq!(parse_ltc("0.01").unwrap(), 1_000_000);
    assert_eq!(parse_ltc(" 2.5 ").unwrap(), 250_000_000);
    assert_eq!(parse_ltc("1").unwrap(), 100_000_000);
    for bad in ["", "0", "01", "1.", ".5", "1.000000001", "-1", "1e3", "x"] {
      assert!(parse_ltc(bad).is_err(), "{bad}");
    }
    assert_eq!(format_bytes(830), "830 B");
    assert_eq!(format_bytes(1234), "1.2 KB");
    assert_eq!(format_blocks(1), "1 block (about 2.5 minutes)");
    assert_eq!(format_blocks(7), "7 blocks (about 17.5 minutes)");
    let kind: PlanKind = "site.publish".parse().unwrap();
    assert_eq!(serde_json::to_string(&kind).unwrap(), "\"site.publish\"");
    assert_eq!(serde_json::to_string(&OutputKind::Tip).unwrap(), "\"tip\"");
  }

  #[test]
  fn inscriptions_with_their_op() {
    let set = serde_json::json!({ "p": "ni", "op": "set", "site": "ab" });
    let inscription = |op: serde_json::Value| {
      serde_json::from_value::<PlanInscription>(serde_json::json!({
        "index": 0, "id": "x", "contentType": "application/json", "bytes": 40, "op": op }))
      .unwrap()
    };
    let now = inscription(serde_json::Value::from("set"));
    assert_eq!(now.op.as_deref(), Some("set"));
    // a plan kept before the op moved to `body`
    assert_eq!(inscription(set.clone()).op.as_deref(), Some("set"));
    let json = serde_json::to_value(PlanInscription {
      body: Some(set.clone()),
      ..now
    })
    .unwrap();
    assert_eq!(json["op"], "set");
    assert_eq!(json["body"], set);
  }
}
