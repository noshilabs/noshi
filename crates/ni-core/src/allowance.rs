// Allowances: what an agent may confirm by itself (docs/APP.md, Agents). A plan an agent wants to confirm is weighed
// against the user's policy, per agent and per network: a mode (allow, ask, deny), a daily budget in litoshis and the
// kinds of plans allowed. The answer is allow, needs approval (the user decides, in the app or at the terminal) or
// deny. What agents confirm by themselves is counted per UTC day in a ledger.
//
// By default every agent asks the user before every spend, on every network: what one may confirm by itself is an
// allowance the user gave it (in the app, or `noshi agents connect`, which gives play money a daily budget). On mainnet
// only an allowance the user gave that agent by name lets it confirm: never one for any agent ("*"). An allowance
// without a list of kinds covers every kind but signing guestbooks and transfers (of names, inscriptions or runes:
// PlanKind::by_default), which only one that lists them does. A message to sign (message.sign: a login, a proof)
// always goes to the user, whatever an allowance lists. Keys never leave the wallet either way: an allowance only
// decides who presses confirm.
//
//   allowances.json   { "allowances": [{ "agent": "*", "network": "playground", "mode": "allow" }, …] }
//   spent.json        { "2026-10-31": { "claude@playground": 20761 } }
//   the OS keychain   { "day": "2026-10-31", "n": 7, "spent": { "claude@mainnet": 20761 }, "seal": "…" }
//
// spent.json is a plain file: an agent with a shell on the same computer (most coding agents have one) could delete it
// or put an older copy back, and its daily budget would start over. So on mainnet and testnet, whose allowances are
// sealed, what agents spent today is kept in the OS keychain too (Tally), where another program reading or changing it
// needs the user (macOS asks), sealed under the wallet's seal key with the entry's name, and counted up with every
// write. A record that is missing, doesn't hold its seal, or is older than the one this process last wrote lets no
// agent confirm by itself there: the user confirms, until they set an allowance again, which starts a new record.
// spent.json still counts every network (the app and `noshi agents policy` show it), and on mainnet and testnet the
// larger of the two counts, so lowering the file changes nothing.

use {
  crate::{
    error::Result,
    network::Network,
    plan::{Plan, PlanKind, format_lit},
    store::{Store, read_json, write_json},
  },
  serde::{Deserialize, Serialize},
  std::collections::BTreeMap,
};

pub const ALLOWANCES: &str = "allowances.json";
pub const SEALS: &str = "seals.json";
pub const SPENT: &str = "spent.json";
/// Days the ledger keeps.
const KEEP_DAYS: usize = 31;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
  /// confirm by itself, within the budget and the kinds
  Allow,
  /// always ask the user
  Ask,
  /// refuse, without asking
  Deny,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Allowance {
  /// an agent's id, or "*" for any agent
  pub agent: String,
  pub network: Network,
  pub mode: Mode,
  /// litoshis it may confirm by itself per UTC day; none means no limit
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub daily_budget: Option<u64>,
  /// the kinds of plans it may confirm by itself; none means every kind but signing guestbooks and transfers
  /// (by_default; rune sends among them)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub kinds: Option<Vec<PlanKind>>,
}

impl Allowance {
  /// Whether it lets its agent confirm a plan of `kind` by itself, budget aside.
  pub fn covers(&self, kind: PlanKind) -> bool {
    match &self.kinds {
      Some(kinds) => kinds.contains(&kind),
      None => kind.by_default(),
    }
  }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Policy {
  pub allowances: Vec<Allowance>,
}

impl Default for Policy {
  fn default() -> Self {
    let any = |network, mode| Allowance {
      agent: "*".into(),
      network,
      mode,
      daily_budget: None,
      kinds: None,
    };
    Self {
      allowances: Network::ALL
        .into_iter()
        .map(|network| any(network, Mode::Ask))
        .collect(),
    }
  }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "decision", rename_all = "kebab-case")]
pub enum Decision {
  Allow,
  NeedsApproval { reason: String },
  Deny { reason: String },
}

impl Policy {
  /// The allowance that applies: the agent's own for the network, else the one for any agent.
  pub fn allowance(&self, agent: &str, network: Network) -> Option<&Allowance> {
    let on = |a: &&Allowance| a.network == network;
    self
      .allowances
      .iter()
      .filter(on)
      .find(|a| a.agent == agent)
      .or_else(|| self.allowances.iter().filter(on).find(|a| a.agent == "*"))
  }

  /// Whether `agent` may confirm `plan` by itself, having confirmed `spent_today` litoshis on its network today.
  pub fn evaluate(&self, agent: &str, plan: &Plan, spent_today: u64) -> Decision {
    let network = plan.network;
    let Some(allowance) = self.allowance(agent, network) else {
      return Decision::NeedsApproval {
        reason: format!("{agent} has no allowance on {network}"),
      };
    };
    match allowance.mode {
      Mode::Deny => {
        return Decision::Deny {
          reason: format!("agents may not confirm plans on {network}"),
        };
      }
      Mode::Ask => {
        return Decision::NeedsApproval {
          reason: format!("on {network}, the user confirms every spend"),
        };
      }
      Mode::Allow if network.is_mainnet() && allowance.agent == "*" => {
        return Decision::NeedsApproval {
          reason: format!(
            "on {network}, only an allowance the user gave {agent} by name lets it confirm"
          ),
        };
      }
      Mode::Allow => {}
    }
    // a signed message speaks for the user (a login, a proof that an address is theirs): only they say yes to it,
    // whatever the allowance lists
    if plan.kind == PlanKind::MessageSign {
      return Decision::NeedsApproval {
        reason: format!("only the user signs a message with this wallet, on {network} as anywhere"),
      };
    }
    if !allowance.covers(plan.kind) {
      return Decision::NeedsApproval {
        reason: format!("{agent} may not {} by itself on {network}", plan.kind),
      };
    }
    // never wrapping: spent.json is a plain file, and a count raised to near a u64's most would wrap under the budget
    if let Some(budget) = allowance.daily_budget
      && spent_today.saturating_add(plan.fees.total) > budget
    {
      return Decision::NeedsApproval {
        reason: format!(
          "{} litoshis would pass {agent}'s daily budget on {network} ({} of {} spent today)",
          format_lit(plan.fees.total),
          format_lit(spent_today),
          format_lit(budget)
        ),
      };
    }
    Decision::Allow
  }
}

/// What agents confirmed by themselves: litoshis by UTC day, then by `agent@network`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Ledger {
  pub days: BTreeMap<String, BTreeMap<String, u64>>,
}

fn who(agent: &str, network: Network) -> String {
  format!("{agent}@{network}")
}

impl Ledger {
  pub fn spent(&self, day: &str, agent: &str, network: Network) -> u64 {
    self
      .days
      .get(day)
      .and_then(|day| day.get(&who(agent, network)))
      .copied()
      .unwrap_or(0)
  }

  /// Counts a confirmed plan, and forgets days older than a month.
  pub fn add(&mut self, day: &str, agent: &str, network: Network, amount: u64) {
    let spent = self
      .days
      .entry(day.into())
      .or_default()
      .entry(who(agent, network))
      .or_default();
    *spent = spent.saturating_add(amount);
    while self.days.len() > KEEP_DAYS {
      let oldest = self.days.keys().next().cloned().expect("not empty");
      self.days.remove(&oldest);
    }
  }

  /// Takes back what was counted for a confirm that sent nothing (Ni::confirm_as counts before it signs).
  pub fn refund(&mut self, day: &str, agent: &str, network: Network, amount: u64) {
    if let Some(spent) = self
      .days
      .get_mut(day)
      .and_then(|day| day.get_mut(&who(agent, network)))
    {
      *spent = spent.saturating_sub(amount);
    }
  }
}

pub fn load_policy(store: &dyn Store) -> Result<Policy> {
  Ok(read_json(store, ALLOWANCES)?.unwrap_or_default())
}

pub fn save_policy(store: &dyn Store, policy: &Policy) -> Result<()> {
  write_json(store, ALLOWANCES, policy)
}

/// Whether the allowances that let agents confirm by themselves on a network count only when sealed: mainnet, and
/// testnet, whose allowances take the passphrase to change. The playground and regtest are play money, as easy as before.
pub fn sealed_network(network: Network) -> bool {
  matches!(network, Network::Mainnet | Network::Testnet)
}

/// Whether an allowance counts only with its seal: one that lets its agent confirm by itself on a sealed network.
pub fn needs_seal(allowance: &Allowance) -> bool {
  allowance.mode == Mode::Allow && sealed_network(allowance.network)
}

/// The seals of the allowances that need one, by `agent@network`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Seals {
  pub seals: BTreeMap<String, String>,
}

impl Seals {
  /// Whether `allowance` carries its own seal under `key`: the seal of these exact words, for this agent and network.
  pub fn holds(&self, key: &[u8; 32], allowance: &Allowance) -> bool {
    let Some(kept) = self.seals.get(&who(&allowance.agent, allowance.network)) else {
      return false;
    };
    same(kept, &seal(key, allowance))
  }

  /// Seals `allowance` under `key`.
  pub fn put(&mut self, key: &[u8; 32], allowance: &Allowance) {
    self.seals.insert(
      who(&allowance.agent, allowance.network),
      seal(key, allowance),
    );
  }
}

/// An allowance's seal: HMAC-SHA256 under `key` of a label and the allowance's JSON (agent, network, mode, daily
/// budget and kinds, as allowances.json keeps them), as hex.
pub fn seal(key: &[u8; 32], allowance: &Allowance) -> String {
  use bitcoin::hashes::{Hash, HashEngine, Hmac, HmacEngine, sha256};
  let mut engine = HmacEngine::<sha256::Hash>::new(key);
  engine.input(b"ni/allowance/v1\n");
  engine.input(&serde_json::to_vec(allowance).expect("an allowance is JSON"));
  hex::encode(Hmac::<sha256::Hash>::from_engine(engine).to_byte_array())
}

/// What the user is told about an allowance that needs a seal and hasn't a good one.
pub fn unsealed_reason(allowance: &Allowance) -> String {
  format!(
    "{}'s allowance on {} isn't sealed with the wallet's passphrase (it was edited, or set without the wallet \
     unlocked), so the user confirms it; `noshi --network {} agents policy set --agent {} …` seals it again",
    allowance.agent, allowance.network, allowance.network, allowance.agent
  )
}

pub fn load_seals(store: &dyn Store) -> Result<Seals> {
  Ok(read_json(store, SEALS)?.unwrap_or_default())
}

pub fn save_seals(store: &dyn Store, seals: &Seals) -> Result<()> {
  write_json(store, SEALS, seals)
}

/// What agents confirmed by themselves today on the networks whose allowances are sealed, as the OS keychain keeps it
/// (Ni::keep_tally_in): one day, so the entry stays small (Windows' Credential Manager holds 2,560 bytes).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Tally {
  /// the UTC day it counts
  pub day: String,
  /// how many times it was written, never less than before: a copy put back is older than the last one written
  pub n: u64,
  /// litoshis by `agent@network`
  pub spent: BTreeMap<String, u64>,
}

/// A tally as the keychain keeps it: with its seal.
#[derive(Serialize, Deserialize)]
struct SealedTally {
  #[serde(flatten)]
  tally: Tally,
  seal: String,
}

/// Why a tally from the keychain doesn't count.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Untallied {
  /// nothing in the keychain: removed, or never made
  Missing,
  /// it doesn't read, or doesn't hold its seal: written by something other than this wallet
  Unsealed,
  /// older than the one this process last wrote or read: an old copy put back
  RolledBack,
  /// from a day after the wallet's clock
  Later,
}

impl Tally {
  pub fn spent(&self, day: &str, agent: &str, network: Network) -> u64 {
    if self.day != day {
      return 0;
    }
    self.spent.get(&who(agent, network)).copied().unwrap_or(0)
  }

  /// Counts a confirmed plan; a new day starts from nothing.
  pub fn add(&mut self, day: &str, agent: &str, network: Network, amount: u64) {
    if self.day != day {
      self.day = day.into();
      self.spent.clear();
    }
    let spent = self.spent.entry(who(agent, network)).or_default();
    *spent = spent.saturating_add(amount);
  }

  /// Takes back what was counted for a confirm that sent nothing.
  pub fn refund(&mut self, day: &str, agent: &str, network: Network, amount: u64) {
    if self.day == day
      && let Some(spent) = self.spent.get_mut(&who(agent, network))
    {
      *spent = spent.saturating_sub(amount);
    }
  }

  /// The keychain entry: its JSON with its seal, under `key`, for `account` (the entry's name, so it holds for no
  /// other home).
  pub fn sealed(&self, key: &[u8; 32], account: &str) -> String {
    serde_json::to_string(&SealedTally {
      tally: self.clone(),
      seal: tally_seal(key, account, self),
    })
    .expect("a tally is JSON")
  }

  /// The count a keychain entry says it is at, sealed or not; 0 when it doesn't read.
  pub fn count_of(kept: Option<&str>) -> u64 {
    kept
      .and_then(|kept| serde_json::from_str::<SealedTally>(kept).ok())
      .map_or(0, |kept| kept.tally.n)
  }

  /// The tally in a keychain entry, if it holds its seal under `key` for `account`, is no older than `seen` (the
  /// newest this process wrote or read) and no later than `today`.
  pub fn open(
    kept: Option<&str>,
    key: &[u8; 32],
    account: &str,
    seen: u64,
    today: &str,
  ) -> std::result::Result<Tally, Untallied> {
    let kept = kept.ok_or(Untallied::Missing)?;
    let SealedTally { tally, seal } =
      serde_json::from_str(kept).map_err(|_| Untallied::Unsealed)?;
    if !same(&seal, &tally_seal(key, account, &tally)) {
      return Err(Untallied::Unsealed);
    }
    if tally.n < seen {
      return Err(Untallied::RolledBack);
    }
    if tally.day.as_str() > today {
      return Err(Untallied::Later);
    }
    Ok(tally)
  }
}

/// A tally's seal: HMAC-SHA256 under `key` of a label, the keychain entry's name and the tally's JSON, as hex.
fn tally_seal(key: &[u8; 32], account: &str, tally: &Tally) -> String {
  use bitcoin::hashes::{Hash, HashEngine, Hmac, HmacEngine, sha256};
  let mut engine = HmacEngine::<sha256::Hash>::new(key);
  engine.input(b"ni/tally/v1\n");
  engine.input(account.as_bytes());
  engine.input(b"\n");
  engine.input(&serde_json::to_vec(tally).expect("a tally is JSON"));
  hex::encode(Hmac::<sha256::Hash>::from_engine(engine).to_byte_array())
}

/// What the user is told when the record of agents' spending on real money doesn't count.
pub fn untallied_reason(why: Untallied, agent: &str, network: Network) -> String {
  let what =
    "the record of what agents spent today on mainnet and testnet, kept in the OS keychain,";
  let why = match why {
    Untallied::Missing => format!("{what} isn't there (removed, or never made)"),
    Untallied::Unsealed => format!("{what} was changed by something other than this wallet"),
    Untallied::RolledBack => {
      format!("{what} is older than the one this wallet last wrote (put back)")
    }
    Untallied::Later => format!("{what} is from a later day than the wallet's clock"),
  };
  format!(
    "{why}, so the user confirms it; `noshi --network {network} agents policy set --agent {agent} …` (or setting it \
     in the app) starts a new record"
  )
}

/// Two seals compared without stopping at the first difference.
fn same(kept: &str, made: &str) -> bool {
  kept.len() == made.len()
    && kept
      .bytes()
      .zip(made.bytes())
      .fold(0u8, |differs, (a, b)| differs | (a ^ b))
      == 0
}

pub fn load_ledger(store: &dyn Store) -> Result<Ledger> {
  Ok(read_json(store, SPENT)?.unwrap_or_default())
}

pub fn save_ledger(store: &dyn Store, ledger: &Ledger) -> Result<()> {
  write_json(store, SPENT, ledger)
}

#[cfg(test)]
mod tests {
  use {super::*, crate::plan::Fees};

  fn plan(network: Network, kind: PlanKind, total: u64) -> Plan {
    Plan {
      id: "0".repeat(64),
      kind,
      network,
      summary: vec![],
      fee_rate: 1.0,
      inscriptions: vec![],
      reused: vec![],
      txs: vec![],
      fees: Fees {
        total,
        ..Fees::default()
      },
      payments: vec![],
      blocks: 1,
      expires_at: None,
      picked_by_hand: None,
      account: 0,
    }
  }

  #[test]
  fn defaults_budgets_and_kinds() {
    // a new agent asks before every spend, everywhere
    let policy = Policy::default();
    let claim = |network| plan(network, PlanKind::NameClaim, 10_313);
    for network in Network::ALL {
      assert!(matches!(
        policy.evaluate("claude", &claim(network), 0),
        Decision::NeedsApproval { .. }
      ));
    }
    // play money by itself, but a guestbook sign only where it is listed
    let play = Policy {
      allowances: vec![Allowance {
        agent: "claude".into(),
        network: Network::Playground,
        mode: Mode::Allow,
        daily_budget: None,
        kinds: None,
      }],
    };
    assert_eq!(
      play.evaluate("claude", &claim(Network::Playground), 10_000_000),
      Decision::Allow
    );
    let sign = plan(Network::Playground, PlanKind::GuestbookSign, 10_400);
    assert!(matches!(
      play.evaluate("claude", &sign, 0),
      Decision::NeedsApproval { .. }
    ));
    let mut listed = play.clone();
    listed.allowances[0].kinds = Some(vec![PlanKind::GuestbookSign]);
    assert_eq!(listed.evaluate("claude", &sign, 0), Decision::Allow);
    // giving a name, a site or runes away costs only the fee (and postage), so no budget weighs it: only an allowance
    // that lists it
    for kind in [
      PlanKind::NameTransfer,
      PlanKind::Transfer,
      PlanKind::RuneSend,
    ] {
      let away = plan(Network::Playground, kind, 300);
      assert!(matches!(
        play.evaluate("claude", &away, 0),
        Decision::NeedsApproval { .. }
      ));
      let mut listed = play.clone();
      listed.allowances[0].kinds = Some(vec![kind]);
      assert_eq!(listed.evaluate("claude", &away, 0), Decision::Allow);
    }
    assert_eq!(
      play.evaluate("claude", &plan(Network::Playground, PlanKind::Send, 300), 0),
      Decision::Allow
    );
    // a split costs only its fee, all of it the wallet's own: by itself, within the budget
    assert_eq!(
      play.evaluate(
        "claude",
        &plan(Network::Playground, PlanKind::Split, 300),
        0
      ),
      Decision::Allow
    );
    // a message signed speaks for the user, for nothing: never by itself, listed or not, on play money too
    let message = plan(Network::Playground, PlanKind::MessageSign, 0);
    let mut listed = play.clone();
    listed.allowances[0].kinds = Some(vec![PlanKind::MessageSign]);
    for policy in [&play, &listed] {
      let Decision::NeedsApproval { reason } = policy.evaluate("claude", &message, 0) else {
        panic!("an agent signed a message by itself")
      };
      assert!(reason.contains("only the user signs a message"), "{reason}");
    }

    let mut policy = Policy::default();
    policy.allowances.push(Allowance {
      agent: "claude".into(),
      network: Network::Mainnet,
      mode: Mode::Allow,
      daily_budget: Some(50_000),
      kinds: Some(vec![PlanKind::NameClaim, PlanKind::SitePublish]),
    });
    policy.allowances.push(Allowance {
      agent: "cursor".into(),
      network: Network::Playground,
      mode: Mode::Deny,
      daily_budget: None,
      kinds: None,
    });
    assert_eq!(
      policy.evaluate("claude", &claim(Network::Mainnet), 30_000),
      Decision::Allow
    );
    let Decision::NeedsApproval { reason } =
      policy.evaluate("claude", &claim(Network::Mainnet), 40_000)
    else {
      panic!()
    };
    assert_eq!(
      reason,
      "10,313 litoshis would pass claude's daily budget on mainnet (40,000 of 50,000 spent today)"
    );
    assert!(matches!(
      policy.evaluate("claude", &plan(Network::Mainnet, PlanKind::Send, 1), 0),
      Decision::NeedsApproval { .. }
    ));
    // a count raised past what a u64 holds with the plan (spent.json is a plain file) never wraps under the budget
    for spent in [u64::MAX, u64::MAX - 10_312] {
      assert!(matches!(
        policy.evaluate("claude", &claim(Network::Mainnet), spent),
        Decision::NeedsApproval { .. }
      ));
    }
    // another agent gets the default for mainnet; cursor is denied on the playground
    assert!(matches!(
      policy.evaluate("other", &claim(Network::Mainnet), 0),
      Decision::NeedsApproval { .. }
    ));
    assert!(matches!(
      policy.evaluate("cursor", &claim(Network::Playground), 0),
      Decision::Deny { .. }
    ));
    assert!(matches!(
      Policy { allowances: vec![] }.evaluate("claude", &claim(Network::Regtest), 0),
      Decision::NeedsApproval { .. }
    ));
    // on mainnet, an allowance for any agent never lets one confirm by itself
    let anyone = Policy {
      allowances: vec![Allowance {
        agent: "*".into(),
        network: Network::Mainnet,
        mode: Mode::Allow,
        daily_budget: None,
        kinds: None,
      }],
    };
    assert!(matches!(
      anyone.evaluate("claude", &claim(Network::Mainnet), 0),
      Decision::NeedsApproval { .. }
    ));

    let mut ledger = Ledger::default();
    ledger.add("2026-10-31", "claude", Network::Mainnet, 10_313);
    ledger.add("2026-10-31", "claude", Network::Mainnet, 100);
    assert_eq!(
      ledger.spent("2026-10-31", "claude", Network::Mainnet),
      10_413
    );
    assert_eq!(ledger.spent("2026-10-31", "claude", Network::Playground), 0);
    let mut raised = ledger.clone();
    raised.add("2026-10-31", "claude", Network::Mainnet, u64::MAX);
    assert_eq!(
      raised.spent("2026-10-31", "claude", Network::Mainnet),
      u64::MAX
    );
    assert_eq!(ledger.spent("2026-11-01", "claude", Network::Mainnet), 0);
    for day in 1..=40 {
      ledger.add(&format!("2026-12-{day:02}"), "a", Network::Regtest, 1);
    }
    assert_eq!(ledger.days.len(), KEEP_DAYS);
    assert_eq!(
      serde_json::to_value(Decision::NeedsApproval { reason: "x".into() }).unwrap(),
      serde_json::json!({ "decision": "needs-approval", "reason": "x" })
    );
  }

  #[test]
  fn a_tally_holds_only_as_this_wallet_wrote_it() {
    let (key, account, day) = ([7u8; 32], "agents' spending for /home/a/.ni", "2026-12-09");
    let mut tally = Tally {
      day: day.into(),
      n: 41,
      ..Tally::default()
    };
    tally.add(day, "claude", Network::Mainnet, 20_000);
    tally.add(day, "claude", Network::Mainnet, 154);
    assert_eq!(tally.spent(day, "claude", Network::Mainnet), 20_154);
    assert_eq!(tally.spent(day, "claude", Network::Testnet), 0);
    assert_eq!(tally.spent("2026-12-10", "claude", Network::Mainnet), 0);
    let kept = tally.sealed(&key, account);
    assert_eq!(Tally::count_of(Some(&kept)), 41);
    assert_eq!(
      Tally::open(Some(&kept), &key, account, 41, day),
      Ok(tally.clone())
    );
    // nothing there, another key, another home, an edited count, an older count than seen, a later day
    assert_eq!(
      Tally::open(None, &key, account, 0, day),
      Err(Untallied::Missing)
    );
    assert_eq!(
      Tally::open(Some(&kept), &[8u8; 32], account, 0, day),
      Err(Untallied::Unsealed)
    );
    assert_eq!(
      Tally::open(
        Some(&kept),
        &key,
        "agents' spending for /home/b/.ni",
        0,
        day
      ),
      Err(Untallied::Unsealed)
    );
    let edited = kept.replace("20154", "0");
    assert_ne!(edited, kept);
    assert_eq!(
      Tally::open(Some(&edited), &key, account, 0, day),
      Err(Untallied::Unsealed)
    );
    assert_eq!(
      Tally::open(Some("{}"), &key, account, 0, day),
      Err(Untallied::Unsealed)
    );
    assert_eq!(
      Tally::open(Some(&kept), &key, account, 42, day),
      Err(Untallied::RolledBack)
    );
    assert_eq!(
      Tally::open(Some(&kept), &key, account, 0, "2026-12-08"),
      Err(Untallied::Later)
    );
    // a new day starts from nothing, and a refund never goes below it
    tally.add("2026-12-10", "cursor", Network::Testnet, 5);
    assert_eq!(tally.spent.len(), 1);
    tally.refund("2026-12-10", "cursor", Network::Testnet, 9);
    assert_eq!(tally.spent("2026-12-10", "cursor", Network::Testnet), 0);
    assert!(
      untallied_reason(Untallied::RolledBack, "claude", Network::Mainnet)
        .contains("noshi --network mainnet agents policy set --agent claude")
    );
  }

  #[test]
  fn seals_hold_only_for_the_words_sealed() {
    let key = [7u8; 32];
    let mine = Allowance {
      agent: "claude".into(),
      network: Network::Mainnet,
      mode: Mode::Allow,
      daily_budget: Some(50_000),
      kinds: Some(vec![PlanKind::NameClaim]),
    };
    assert!(needs_seal(&mine));
    // play money and allowances that only ask or refuse need none
    let play = Allowance {
      network: Network::Playground,
      ..mine.clone()
    };
    assert!(!needs_seal(&play));
    let ask = Allowance {
      mode: Mode::Ask,
      ..mine.clone()
    };
    assert!(!needs_seal(&ask));
    assert!(needs_seal(&Allowance {
      network: Network::Testnet,
      ..mine.clone()
    }));

    let mut seals = Seals::default();
    assert!(!seals.holds(&key, &mine), "nothing sealed yet");
    seals.put(&key, &mine);
    assert!(seals.holds(&key, &mine));
    // a bigger budget, more kinds, another agent's name, another network or another key: none holds
    let edits = [
      Allowance {
        daily_budget: Some(5_000_000),
        ..mine.clone()
      },
      Allowance {
        daily_budget: None,
        ..mine.clone()
      },
      Allowance {
        kinds: None,
        ..mine.clone()
      },
      Allowance {
        agent: "cursor".into(),
        ..mine.clone()
      },
      Allowance {
        network: Network::Testnet,
        ..mine.clone()
      },
    ];
    for edited in &edits {
      assert!(!seals.holds(&key, edited), "{edited:?}");
    }
    assert!(!seals.holds(&[8u8; 32], &mine));
    // a seal moved under another agent's entry doesn't hold for it either
    let mut moved = seals.clone();
    let kept = moved.seals["claude@mainnet"].clone();
    moved.seals.insert("cursor@mainnet".into(), kept);
    assert!(!moved.holds(&key, &edits[3]));
    assert!(
      unsealed_reason(&mine).contains("noshi --network mainnet agents policy set --agent claude")
    );
  }
}
