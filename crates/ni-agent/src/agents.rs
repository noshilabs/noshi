// The tools, run on the wallet (docs/APP.md, Agents). Reads and plans need no passphrase (a locked wallet plans with
// its public keys); confirm goes through ni-core's confirm_as, the user's allowance for this agent on that network,
// and what the allowance doesn't cover goes to an Approver. Every plan, confirm, approval, denial and cancel is a line
// in the audit log.
//
//   Wallets      where each network's Ni comes from: the CLI's HomeWallets opens $NI_HOME and unlocks it from the
//                OS keychain when the user remembered the passphrase for agents; the app hands over its own
//   Handler      one tool call → a ToolResult (JSON, or an error with its code and what to do next): Agents runs
//                them here; bridge::serve and mcp::McpServer take any Handler
//   plan_tool    a plan tool's arguments → a Plan; `noshi approve` plans a request again with it

use {
  crate::{
    approvals::{Approval, ApprovalRequest, Approver, approval_id},
    audit::{Audit, AuditEntry, Outcome},
    keychain::{self, SecretStore},
    tools,
  },
  async_trait::async_trait,
  base64::Engine,
  ni_core::{
    Error, Network, Result,
    allowance::Mode,
    chain::Place,
    ltc20::Ltc20,
    netview::LIVE_BLOCKS,
    ni::{AgentConfirm, Ni, Options},
    plan::Plan,
    plans::{
      About, Batch, Compression, Inscribe, InscribeFile, Metadata, NameSet, NewRing, Publish,
      RingChange, Rules, Sign,
    },
    send::Amount,
    site::SiteFile,
    store::{Clock, SystemClock, iso_time},
  },
  ni_protocol::{Op, Signers, is_inscription_id, normalize_name, normalize_path},
  serde_json::{Map, Value, json},
  std::{
    collections::{BTreeMap, HashMap},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
  },
};

/// A tool's answer: its JSON, or an error as `{ error, code, next }`.
#[derive(Clone, Debug, PartialEq)]
pub struct ToolResult {
  pub value: Value,
  pub is_error: bool,
}

impl ToolResult {
  pub fn ok(value: Value) -> Self {
    Self {
      value,
      is_error: false,
    }
  }

  /// An error in words an agent can act on: what went wrong, ni-core's code for it, and what to do next.
  pub fn error(err: &Error) -> Self {
    let mut value = json!({ "error": err.to_string(), "code": err.code() });
    if let Some(next) = next_step(err.code()) {
      value["next"] = next.into();
    }
    Self {
      value,
      is_error: true,
    }
  }

  /// MCP's CallToolResult as JSON: a result as structuredContent and as text; an error as text, flagged.
  pub fn to_call_result(&self) -> Value {
    let text = json!([{ "type": "text", "text": self.value.to_string() }]);
    if self.is_error {
      json!({ "content": text, "isError": true })
    } else {
      json!({ "content": text, "structuredContent": self.value, "isError": false })
    }
  }

  /// A CallToolResult (from the app's bridge) back as a ToolResult.
  pub fn from_call_result(result: &Value) -> Self {
    let is_error = result["isError"].as_bool().unwrap_or(false);
    let value = match &result["structuredContent"] {
      Value::Null => result["content"][0]["text"]
        .as_str()
        .and_then(|text| serde_json::from_str(text).ok())
        .unwrap_or(Value::Null),
      value => value.clone(),
    };
    Self { value, is_error }
  }
}

/// What an agent should do about an error, by its code.
fn next_step(code: &str) -> Option<&'static str> {
  Some(match code {
    "locked" => {
      "The wallet can't plan for agents yet: ask the user to run `noshi unlock` once in a terminal (then agents plan, and \
the user approves each confirm with `noshi approve`), or `noshi unlock --remember` to let agents confirm by their \
allowances."
    }
    "no-wallet" => {
      "There is no wallet yet: ask the user to run `noshi wallet create` (or `noshi wallet import`) in a terminal. Never \
ask for their recovery phrase."
    }
    "insufficient-funds" => {
      "Not enough money: on the playground, call faucet; otherwise ask the user to send LTC to the receive address \
(addresses)."
    }
    "stale" | "unknown-plan" => {
      "Plan it again: plans last 30 minutes, and are refused when their coins or the chain moved on."
    }
    "name-taken" => "Pick another name (lookup_name says whether one is free).",
    "setup" => {
      "A server isn't set for this network: ask the user to check `noshi status` and `noshi config`."
    }
    "network" | "node" => "A server didn't answer: try again in a moment.",
    "nothing-to-publish" => "Nothing changed since the newest version: edit the files first.",
    "reveal-window" => {
      "Too late for this name's reveal: plan_recover brings the coins back; then claim the name again."
    }
    "fee-too-high" => {
      "The fee is past the wallet's absurd-fee limit (Litecoin Core's -maxtxfee: 0.1 LTC a transaction unless the \
user raised it). Plan it again at a lower fee_rate, or tell the user: only they can raise the limit (`noshi config set \
maxFee <LTC>`), never an agent."
    }
    _ => return None,
  })
}

/// Runs one tool call for an agent.
#[async_trait]
pub trait Handler: Send + Sync {
  async fn call(&self, agent: &str, name: &str, arguments: Map<String, Value>) -> ToolResult;
}

/// Where each network's wallet comes from.
#[async_trait]
pub trait Wallets: Send + Sync {
  /// The network a call without one uses.
  fn default_network(&self) -> Network;

  /// A network's wallet, the same one on every call (it holds the plans waiting for a confirm).
  async fn open(&self, network: Network) -> Result<Arc<Ni>>;

  /// The wallets opened so far.
  async fn opened(&self) -> Vec<Arc<Ni>>;
}

/// The CLI's wallets: $NI_HOME's config for each network, unlocked from the OS keychain only when the user remembered
/// the passphrase for agents (`noshi unlock --remember`); locked otherwise, so they plan and the user confirms.
pub struct HomeWallets {
  home: PathBuf,
  network: Network,
  keychain: Option<Arc<dyn SecretStore>>,
  /// the account asked for (`noshi --account N mcp`); None: the one in use (accounts.rs), looked up at each call, so
  /// a switch in the app or the terminal moves agents with it
  account: Option<u32>,
  opened: tokio::sync::Mutex<BTreeMap<Opened, Arc<Ni>>>,
}

/// A wallet HomeWallets opened: its network and account (None: no wallet yet).
type Opened = (Network, Option<u32>);

impl HomeWallets {
  pub fn new(home: PathBuf, network: Network, keychain: Option<Arc<dyn SecretStore>>) -> Self {
    Self {
      home,
      network,
      keychain,
      account: None,
      opened: tokio::sync::Mutex::new(BTreeMap::new()),
    }
  }

  /// The same, on one account only.
  pub fn on_account(mut self, account: Option<u32>) -> Self {
    self.account = account;
    self
  }
}

#[async_trait]
impl Wallets for HomeWallets {
  fn default_network(&self) -> Network {
    self.network
  }

  async fn open(&self, network: Network) -> Result<Arc<Ni>> {
    let mut opened = self.opened.lock().await;
    let account = match self.account {
      Some(account) => Some(account),
      None => ni_core::accounts::current_account(&ni_core::store::FsStore::new(&self.home))?,
    };
    if let Some(ni) = opened.get(&(network, account)) {
      return Ok(ni.clone());
    }
    let ni = Arc::new(Ni::open_account(
      Some(self.home.clone()),
      Some(network),
      account,
    )?);
    // what agents spend on mainnet and testnet is counted where an agent's shell can't reset it (allowance.rs)
    if let Some(store) = &self.keychain {
      ni.keep_tally_in(store.clone(), keychain::tally_account(&self.home));
    }
    let remembered = match &self.keychain {
      Some(store) if ni.has_wallet()? => keychain::recall(store.as_ref(), &self.home)
        .unwrap_or_else(|err| {
          eprintln!(
            "noshi mcp: no passphrase from the OS keychain ({err}): agents' confirms wait for the user"
          );
          None
        }),
      _ => None,
    };
    if let Some(passphrase) = remembered {
      let unlocking = ni.clone();
      // scrypt takes about a second
      let unlocked = tokio::task::spawn_blocking(move || unlocking.unlock(&passphrase))
        .await
        .map_err(|err| Error::Bug(err.to_string()))?;
      if let Err(err) = unlocked {
        eprintln!(
          "noshi mcp: the passphrase remembered for agents doesn't open the wallet ({err}): agents' confirms wait for \
the user until `noshi unlock --remember` is run again"
        );
      }
    }
    opened.insert((network, account), ni.clone());
    Ok(ni)
  }

  async fn opened(&self) -> Vec<Arc<Ni>> {
    self.opened.lock().await.values().cloned().collect()
  }
}

/// The tools, run on the wallets, with the approver and the audit log.
pub struct Agents {
  wallets: Arc<dyn Wallets>,
  approver: Arc<dyn Approver>,
  audit: Audit,
  /// each plan's tool and arguments, for its approval request
  requests: Mutex<HashMap<String, Request>>,
}

/// A plan tool's name and arguments.
type Request = (String, Map<String, Value>);

impl Agents {
  pub fn new(wallets: Arc<dyn Wallets>, approver: Arc<dyn Approver>, audit: Audit) -> Self {
    Self {
      wallets,
      approver,
      audit,
      requests: Mutex::new(HashMap::new()),
    }
  }

  fn log(&self, entry: AuditEntry) {
    if let Err(err) = self.audit.append(&entry) {
      eprintln!("ni: the audit log: {err}");
    }
  }

  async fn run(&self, agent: &str, name: &str, mut arguments: Map<String, Value>) -> Result<Value> {
    let tool =
      tools::find(name).ok_or_else(|| Error::Invalid(format!("There is no tool {name}")))?;
    let known = tool.input["properties"]
      .as_object()
      .cloned()
      .unwrap_or_default();
    if let Some(unknown) = arguments.keys().find(|key| !known.contains_key(*key)) {
      return Err(Error::Invalid(format!(
        "{name} takes no \"{unknown}\" (it takes: {})",
        known.keys().cloned().collect::<Vec<_>>().join(", ")
      )));
    }
    let network = match arguments.remove("network") {
      None | Some(Value::Null) => self.wallets.default_network(),
      Some(Value::String(network)) => network.parse()?,
      Some(_) => return Err(Error::Invalid("network: a string".into())),
    };
    match name {
      "confirm" => return self.confirm(agent, &arguments).await,
      "cancel" => return self.cancel(agent, &arguments).await,
      _ => {}
    }
    let ni = self.wallets.open(network).await?;
    let ni = ni.as_ref();
    Ok(match name {
      "status" => self.status(ni, agent).await?,
      "network_status" => {
        let blocks = match whole(&arguments, "blocks")? {
          None => LIVE_BLOCKS,
          Some(n @ 1..=30) => n as usize,
          Some(_) => return Err(Error::Invalid("blocks: 1 to 30".into())),
        };
        serde_json::to_value(ni.network_view(blocks).await?).map_err(bug)?
      }
      "balance" => {
        let mut balance = serde_json::to_value(ni.balance().await?).map_err(bug)?;
        balance["network"] = network.as_str().into();
        reorder(balance, "network")
      }
      "addresses" => {
        let (receive, change) = ni.addresses()?;
        let mut addresses = json!({ "network": network, "receive": receive, "change": change });
        // a keystore without public keys yet (the JavaScript ni's, before its first unlock here) has none to say
        if let Ok(inscriptions) = ni.inscription_address() {
          addresses["inscriptions"] = inscriptions.into();
        }
        addresses
      }
      "coins" => json!({ "network": network, "coins": ni.coins().await? }),
      "lookup_name" => lookup_name(ni, &string(&arguments, "name")?).await?,
      "site_versions" => site_versions(ni, &string(&arguments, "site")?).await?,
      "guestbook" => {
        let site = string(&arguments, "site")?;
        let limit = match whole(&arguments, "limit")? {
          None => None,
          Some(n @ 1..=1000) => Some(n as u32),
          Some(_) => return Err(Error::Invalid("limit: 1 to 1000".into())),
        };
        let before = optional_string(&arguments, "before")?;
        let book = ni
          .guestbook(&site, limit, before.as_deref())
          .await?
          .ok_or_else(|| {
            Error::Invalid(format!(
              "The indexer lists no guestbook for {site}: it doesn't list guestbooks yet, or knows no such site"
            ))
          })?;
        serde_json::to_value(book).map_err(bug)?
      }
      "activity" => {
        let follow = arguments
          .get("follow")
          .and_then(Value::as_bool)
          .unwrap_or(false);
        let operations = match optional_string(&arguments, "id")? {
          Some(id) if follow => vec![ni.advance(&id).await?],
          Some(id) => vec![
            ni.operation(&id)?
              .ok_or_else(|| Error::Invalid(format!("No operation {id}")))?,
          ],
          None => {
            if follow {
              ni.advance_all().await?;
            }
            ni.operations()?
          }
        };
        json!({ "network": network, "operations": operations })
      }
      "lookup_inscription" => {
        let id = string(&arguments, "id")?;
        ni.chain()
          .ord()?
          .inscription_json(&id)
          .await?
          .ok_or_else(|| {
            Error::Invalid(format!("{id} is not an inscription (or not indexed yet)"))
          })?
      }
      "lookup_ring" => {
        let ring = string(&arguments, "ring")?;
        ni.chain()
          .ni()?
          .ring(&ring)
          .await?
          .ok_or_else(|| Error::Invalid(format!("{ring} is not a webring")))?
      }
      "lookup_owner" => {
        let address = string(&arguments, "address")?;
        ni.chain()
          .ni()?
          .owner(&address)
          .await?
          .ok_or_else(|| Error::Invalid(format!("The indexer knows nothing about {address}")))?
      }
      "ltc20" => {
        let address = match optional_string(&arguments, "address")? {
          Some(address) => address,
          None => ni.inscription_address()?,
        };
        let mirror = ni.chain().ni()?;
        let tokens = mirror
          .ltc20_balances(&address)
          .await?
          .ok_or_else(|| Error::Setup(format!("{network} doesn't count LTC-20")))?;
        let transfers = ni.ltc20_transfers(Some(&address)).await?;
        let token = match optional_string(&arguments, "tick")? {
          Some(tick) => {
            serde_json::to_value(mirror.ltc20_token(&tick.to_lowercase()).await?).map_err(bug)?
          }
          None => Value::Null,
        };
        json!({ "network": network, "address": address, "tokens": tokens, "transfers": transfers, "token": token })
      }
      "rune_balance" => {
        let runes = ni.rune_balance().await?;
        json!({ "network": network, "runes": runes })
      }
      "names" => {
        let limit = whole(&arguments, "limit")?.unwrap_or(20);
        let limit = u32::try_from(limit.clamp(1, 1000)).unwrap_or(20);
        let page = ni
          .names(optional_string(&arguments, "before")?.as_deref(), limit)
          .await?;
        // the next page starts after the last one, as `noshi names --before` takes it
        let before = page
          .more
          .then(|| page.names.last().map(|n| n.id.clone()))
          .flatten();
        json!({ "network": network, "names": page.names, "more": page.more, "before": before })
      }
      "files" => {
        let limit = whole(&arguments, "limit")?.unwrap_or(20);
        let limit = u32::try_from(limit.clamp(1, 1000)).unwrap_or(20);
        let chain = optional_string(&arguments, "chain")?.filter(|chain| chain != "litecoin");
        let page = ni
          .files(
            chain.as_deref(),
            optional_string(&arguments, "of")?.as_deref(),
            optional_string(&arguments, "before")?.as_deref(),
            limit,
          )
          .await?;
        serde_json::to_value(page).map_err(bug)?
      }
      "site_files" => {
        files_of_site(
          ni,
          &string(&arguments, "site")?,
          optional_string(&arguments, "path")?.as_deref(),
        )
        .await?
      }
      "freeze_coins" => {
        let outpoints = string_list(&arguments, "outpoints")?.unwrap_or_default();
        for outpoint in &outpoints {
          ni.freeze_as(agent, outpoint)?;
        }
        json!({ "network": network, "frozen": outpoints })
      }
      "thaw_coins" => {
        let outpoints = string_list(&arguments, "outpoints")?.unwrap_or_default();
        for outpoint in &outpoints {
          ni.thaw_as(agent, outpoint)?;
        }
        json!({ "network": network, "thawed": outpoints })
      }
      "label_coin" => {
        let (outpoint, label) = (
          string(&arguments, "outpoint")?,
          string(&arguments, "label")?,
        );
        ni.label(&outpoint, &label)?;
        json!({ "network": network, "outpoint": outpoint, "label": label.trim() })
      }
      "lookup_tx" => {
        let txid = string(&arguments, "txid")?;
        let (place, height) = match ni.chain().place(&txid).await? {
          Place::Unknown => ("unknown", None),
          Place::Mempool => ("mempool", None),
          Place::Block(height) => ("block", Some(height)),
        };
        json!({ "txid": txid, "place": place, "height": height })
      }
      "faucet" => {
        let drip = ni.faucet().await?;
        json!({ "txid": drip.txid, "address": drip.address, "amount": drip.amount })
      }
      "market_things" => {
        let newest = arguments
          .get("newest")
          .and_then(Value::as_bool)
          .unwrap_or(false);
        ni.market_things(
          optional_string(&arguments, "kind")?.as_deref(),
          optional_string(&arguments, "collection")?.as_deref(),
          newest,
        )
        .await?
      }
      "market_thing" => ni.market_thing(&string(&arguments, "thing")?).await?,
      "market_holdings" => {
        let addresses = string_list(&arguments, "addresses")?.unwrap_or_default();
        ni.market_holdings(&addresses).await?
      }
      _ => {
        let arguments = absolute_paths(arguments)?;
        let home = Path::new(&ni.store().location(ni_core::keystore::KEYSTORE))
          .parent()
          .map(Path::to_path_buf);
        kept_from_secrets(&arguments, home.as_deref())?;
        let plan = plan_tool(ni, name, &arguments).await?;
        // the absurd-fee guards (Litecoin Core's -maxtxfee): refused now, not at the confirm; only the user raises them
        if let Err(err) = ni.check_fees(&plan) {
          ni.cancel(&plan.id);
          return Err(err);
        }
        let warnings = ni.fee_warnings(&plan).await;
        self
          .requests
          .lock()
          .expect("not poisoned")
          .insert(plan.id.clone(), (name.into(), arguments));
        self.log(AuditEntry::about(agent, name, &plan, Outcome::Planned));
        let mut planned = serde_json::to_value(&plan).map_err(bug)?;
        if !warnings.is_empty() {
          planned["warnings"] = json!(warnings);
        }
        planned
      }
    })
  }

  async fn status(&self, ni: &Ni, agent: &str) -> Result<Value> {
    let network = ni.network();
    let mut status = serde_json::to_value(ni.status().await).map_err(bug)?;
    // the account every tool acts on (accounts.rs), and whose allowance this is
    status["account"] = match ni.has_wallet()? {
      true => {
        let account = ni.account_info()?;
        json!({ "index": account.index, "name": account.name })
      }
      false => Value::Null,
    };
    let policy = ni.policy()?;
    let allowance = policy.allowance(agent, network);
    // as the wallet counts spending (ni-core's confirm_as): by its own clock, and on mainnet and testnet the OS
    // keychain's count when it is larger than spent.json's
    let spent = ni.spent_today(agent, network)?;
    // on mainnet an allowance for any agent asks the user (ni-core's Policy::evaluate), and on mainnet and testnet
    // one that isn't sealed with the user's passphrase asks too (allowance.rs)
    let sealed = ni.sealed(agent, network)?;
    let mode = match allowance {
      None => "none",
      Some(a) if a.mode == Mode::Allow && network.is_mainnet() && a.agent == "*" => "ask",
      Some(a) if a.mode == Mode::Allow && sealed == Some(false) => "ask",
      Some(a) => match a.mode {
        Mode::Allow => "allow",
        Mode::Ask => "ask",
        Mode::Deny => "deny",
      },
    };
    status["allowance"] = json!({
      "agent": agent,
      "mode": mode,
      "sealed": sealed,
      "dailyBudget": allowance.and_then(|a| a.daily_budget),
      "spentToday": spent,
      "kinds": allowance.and_then(|a| a.kinds.clone()),
    });
    Ok(status)
  }

  /// The wallet holding a plan, and the plan.
  async fn find(&self, plan_id: &str) -> Result<(Arc<Ni>, Plan)> {
    for ni in self.wallets.opened().await {
      if let Some(plan) = ni.plan(plan_id) {
        return Ok((ni, plan));
      }
    }
    Err(Error::UnknownPlan(plan_id.into()))
  }

  async fn confirm(&self, agent: &str, arguments: &Map<String, Value>) -> Result<Value> {
    let plan_id = string(arguments, "planId")?;
    // what the user decided already, even if this process no longer holds the plan
    if let Some(approval) = self.approver.settled(&plan_id).await? {
      let held = self.find(&plan_id).await.ok();
      return self
        .answer(agent, held, &plan_id, approval, None, false)
        .await;
    }
    let (ni, plan) = self.find(&plan_id).await?;
    let confirmed = ni.confirm_as(agent, &plan).await;
    match confirmed {
      Err(err) => {
        self.log(
          AuditEntry::about(agent, "confirm", &plan, Outcome::Failed).reason(format!(
            "{} ({})",
            err,
            err.code()
          )),
        );
        Err(err)
      }
      Ok(AgentConfirm::Confirmed { operation }) => {
        self.log(
          AuditEntry::about(agent, "confirm", &plan, Outcome::Confirmed)
            .by("allowance")
            .txids(&operation.txids),
        );
        // it may have waited for the user before (a locked wallet): that request is answered now
        if let Err(err) = self.approver.sent_by_allowance(&plan_id).await {
          eprintln!("noshi mcp: {agent}: the request waiting about {plan_id} stays listed ({err})");
        }
        Ok(json!({ "result": "confirmed", "operation": operation }))
      }
      Ok(AgentConfirm::Denied { reason }) => {
        self.log(
          AuditEntry::about(agent, "confirm", &plan, Outcome::Denied)
            .by("policy")
            .reason(&reason),
        );
        Ok(json!({ "result": "denied", "reason": reason }))
      }
      Ok(AgentConfirm::NeedsApproval { reason }) => {
        let (tool, arguments) = self
          .requests
          .lock()
          .expect("not poisoned")
          .get(&plan.id)
          .cloned()
          .unwrap_or_else(|| ("unknown".into(), Map::new()));
        let request = ApprovalRequest {
          id: approval_id(&plan.id),
          agent: agent.into(),
          network: plan.network,
          tool,
          arguments,
          plan: plan.clone(),
          reason: reason.clone(),
          created_at: iso_time(SystemClock.now_ms()),
        };
        let approval = self.approver.request(&request).await?;
        self
          .answer(
            agent,
            Some((ni, plan)),
            &plan_id,
            approval,
            Some(reason),
            true,
          )
          .await
      }
    }
  }

  /// What the user's answer means for the agent. `fresh`: the answer came now (log it), not from a decision the
  /// user's own command logged.
  async fn answer(
    &self,
    agent: &str,
    held: Option<(Arc<Ni>, Plan)>,
    plan_id: &str,
    approval: Approval,
    reason: Option<String>,
    fresh: bool,
  ) -> Result<Value> {
    let id = approval_id(plan_id);
    // a function, not a closure over references: one held across an await isn't Send for every lifetime
    fn entry(agent: &str, plan: &Plan, outcome: Outcome, id: &str) -> AuditEntry {
      AuditEntry::about(agent, "confirm", plan, outcome).approval(id)
    }
    Ok(match approval {
      Approval::Approved => {
        let (ni, plan) = held.ok_or_else(|| Error::UnknownPlan(plan_id.into()))?;
        let operation = match ni.confirm(&plan).await {
          Ok(operation) => operation,
          Err(err) => {
            self.log(entry(agent, &plan, Outcome::Failed, &id).reason(format!(
              "{} ({})",
              err,
              err.code()
            )));
            return Err(err);
          }
        };
        self.log(
          entry(agent, &plan, Outcome::Approved, &id)
            .by("user")
            .txids(&operation.txids),
        );
        json!({ "result": "confirmed", "operation": operation, "approval": id })
      }
      Approval::Sent(operation) => {
        if let Some((ni, _)) = &held {
          ni.cancel(plan_id);
        }
        json!({ "result": "confirmed", "operation": operation, "approval": id })
      }
      Approval::Denied { reason } => {
        if let Some((ni, plan)) = &held {
          ni.cancel(plan_id);
          if fresh {
            self.log(
              entry(agent, plan, Outcome::Denied, &id)
                .by("user")
                .reason(&reason),
            );
          }
        }
        json!({ "result": "denied", "reason": reason, "approval": id })
      }
      Approval::Pending { id, next } => {
        if let Some((_, plan)) = &held {
          self.log(
            entry(agent, plan, Outcome::NeedsApproval, &id)
              .reason(reason.clone().unwrap_or_default()),
          );
        }
        json!({
          "result": "needs-approval",
          "reason": reason.unwrap_or_else(|| "it waits for the user".into()),
          "approval": id,
          "next": next,
        })
      }
    })
  }

  async fn cancel(&self, agent: &str, arguments: &Map<String, Value>) -> Result<Value> {
    let plan_id = string(arguments, "planId")?;
    let cancelled = match self.find(&plan_id).await {
      Ok((ni, plan)) => {
        self.log(AuditEntry::about(
          agent,
          "cancel",
          &plan,
          Outcome::Cancelled,
        ));
        ni.cancel(&plan_id)
      }
      Err(_) => false,
    };
    Ok(json!({ "planId": plan_id, "cancelled": cancelled }))
  }
}

#[async_trait]
impl Handler for Agents {
  async fn call(&self, agent: &str, name: &str, arguments: Map<String, Value>) -> ToolResult {
    match self.run(agent, name, arguments).await {
      Ok(value) => ToolResult::ok(value),
      Err(err) => ToolResult::error(&err),
    }
  }
}

fn bug(err: serde_json::Error) -> Error {
  Error::Bug(err.to_string())
}

/// An object with `first` as its first key.
fn reorder(value: Value, first: &str) -> Value {
  let Value::Object(map) = value else {
    return value;
  };
  let mut out = Map::new();
  if let Some(v) = map.get(first) {
    out.insert(first.into(), v.clone());
  }
  for (k, v) in map {
    if k != first {
      out.insert(k, v);
    }
  }
  Value::Object(out)
}

// --- arguments ---

pub(crate) fn string(arguments: &Map<String, Value>, name: &str) -> Result<String> {
  optional_string(arguments, name)?.ok_or_else(|| Error::Invalid(format!("{name} is required")))
}

pub(crate) fn optional_string(
  arguments: &Map<String, Value>,
  name: &str,
) -> Result<Option<String>> {
  match arguments.get(name) {
    None | Some(Value::Null) => Ok(None),
    Some(Value::String(text)) => Ok(Some(text.clone())),
    Some(_) => Err(Error::Invalid(format!("{name}: a string"))),
  }
}

pub(crate) fn string_list(
  arguments: &Map<String, Value>,
  name: &str,
) -> Result<Option<Vec<String>>> {
  match arguments.get(name) {
    None | Some(Value::Null) => Ok(None),
    Some(Value::Array(items)) => items
      .iter()
      .map(|item| {
        item
          .as_str()
          .map(String::from)
          .ok_or_else(|| Error::Invalid(format!("{name}: a list of strings")))
      })
      .collect::<Result<Vec<_>>>()
      .map(Some),
    Some(_) => Err(Error::Invalid(format!("{name}: a list of strings"))),
  }
}

fn whole(arguments: &Map<String, Value>, name: &str) -> Result<Option<u64>> {
  match arguments.get(name) {
    None | Some(Value::Null) => Ok(None),
    Some(value) => value
      .as_u64()
      .map(Some)
      .ok_or_else(|| Error::Invalid(format!("{name}: a whole number"))),
  }
}

/// The options every plan takes (Details).
pub(crate) fn options(arguments: &Map<String, Value>) -> Result<Options> {
  let fee_rate = match arguments.get("feeRate") {
    None | Some(Value::Null) => None,
    Some(value) => Some(ni_core::network::check_fee_rate(
      value
        .as_f64()
        .ok_or_else(|| Error::Invalid("feeRate: litoshis per vbyte, 1 to 1,000".into()))?,
    )?),
  };
  Ok(Options {
    fee_rate,
    postage: whole(arguments, "postage")?,
    coins: string_list(arguments, "coins")?,
    destination: optional_string(arguments, "destination")?,
    // agents never tip: a tip is the person's own gift, never spent from an allowance
    tip: None,
  })
}

/// The local paths a call names (a site's `dir`, an inscription's `files[].path`, an etching's `file.path`).
fn local_paths(arguments: &Map<String, Value>) -> Vec<(&'static str, String)> {
  let mut paths = Vec::new();
  if let Some(Value::String(dir)) = arguments.get("dir") {
    paths.push(("dir", dir.clone()));
  }
  if let Some(Value::String(path)) = arguments.get("file").and_then(|file| file.get("path")) {
    paths.push(("path", path.clone()));
  }
  if let Some(Value::Array(files)) = arguments.get("files") {
    for file in files {
      if let Some(Value::String(path)) = file.get("path") {
        paths.push(("path", path.clone()));
      }
    }
  }
  paths
}

/// An agent's local paths stay out of where wallets and keys live, so no agent can put them on chain for everyone to
/// read: nothing hidden (a dot name anywhere in the path, as ~/.ni and ~/.ssh are; a site's folder leaves hidden
/// files out the same way), nothing in this wallet's home (its keystore seals the phrase of every network, mainnet's
/// too), no folder that holds the home, and nowhere the system keeps secrets of its own (system_secrets). Each path
/// as it really is, links followed. A file to inscribe from such a place can still be handed over as text or base64,
/// by an agent that can read it.
pub fn kept_from_secrets(arguments: &Map<String, Value>, home: Option<&Path>) -> Result<()> {
  let real = |path: &Path| std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
  let home = home.map(real).filter(|home| home.is_absolute());
  for (what, path) in local_paths(arguments) {
    let path = real(Path::new(&path));
    let hidden = path.components().any(|part| {
      matches!(part, std::path::Component::Normal(name) if name.to_string_lossy().starts_with('.'))
    });
    let home_inside = home
      .as_ref()
      .is_some_and(|home| path.starts_with(home) || (what == "dir" && home.starts_with(&path)));
    if hidden || home_inside || system_secrets(&path) {
      return Err(Error::Invalid(format!(
        "{what}: {} is where wallets and keys are kept (a hidden file or folder, or the wallet's home): agents \
         can't publish or inscribe from there",
        path.display()
      )));
    }
  }
  Ok(())
}

/// Where the system keeps secrets of its own, outside any dot folder: a process's environment and memory (Linux's
/// /proc, /sys and /dev: /proc/self/environ is the `noshi mcp` process's, with whatever its client gave it), macOS's
/// Keychains and a user's Library (the browsers' saved logins and cookies), and Windows' AppData.
fn system_secrets(path: &Path) -> bool {
  let parts = path
    .components()
    .filter_map(|part| match part {
      std::path::Component::Normal(name) => Some(name.to_string_lossy().into_owned()),
      _ => None,
    })
    .collect::<Vec<_>>();
  let parts = parts.iter().map(String::as_str).collect::<Vec<_>>();
  matches!(
    parts.as_slice(),
    ["proc" | "sys" | "dev", ..] | ["Library", "Keychains", ..] | ["Users", _, "Library", ..]
  ) || parts
    .iter()
    .any(|part| part.eq_ignore_ascii_case("AppData"))
}

/// Local paths made absolute, so the request means the same in another process: `noshi approve`, or the app that `ni
/// mcp` hands the call to (bridge.rs), which runs in a folder of its own.
pub fn absolute_paths(mut arguments: Map<String, Value>) -> Result<Map<String, Value>> {
  let absolute = |path: &str| -> Result<Value> {
    Ok(
      std::path::absolute(path)
        .map_err(|err| Error::File {
          path: path.into(),
          reason: err.to_string(),
        })?
        .display()
        .to_string()
        .into(),
    )
  };
  if let Some(Value::String(dir)) = arguments.get("dir").cloned() {
    arguments.insert("dir".into(), absolute(&dir)?);
  }
  if let Some(Value::Array(files)) = arguments.get_mut("files") {
    for file in files {
      if let Some(Value::String(path)) = file.get("path").cloned() {
        file["path"] = absolute(&path)?;
      }
    }
  }
  if let Some(file @ Value::Object(_)) = arguments.get_mut("file")
    && let Some(Value::String(path)) = file.get("path").cloned()
  {
    file["path"] = absolute(&path)?;
  }
  Ok(arguments)
}

/// A site root, from its id or a name pointing at it.
async fn site_root(ni: &Ni, site: &str) -> Result<String> {
  if is_inscription_id(site) {
    return Ok(site.into());
  }
  let info = ni
    .name(site)
    .await?
    .ok_or_else(|| Error::Invalid(format!("{site} is not registered")))?;
  info
    .set
    .map(|set| set.site)
    .ok_or_else(|| Error::Invalid(format!("{site} doesn't point at a site yet")))
}

async fn lookup_name(ni: &Ni, name: &str) -> Result<Value> {
  let normalized = normalize_name(name).ok_or_else(|| {
    Error::Invalid(format!(
      "\"{name}\" is not a name: label.tld, like alice.ltc (PROTOCOL.md, name)"
    ))
  })?;
  Ok(match ni.name(&normalized).await? {
    None => json!({
      "name": normalized, "available": true, "registration": null, "owner": null, "site": null,
      "records": null
    }),
    Some(info) => json!({
      "name": info.name,
      "available": false,
      "registration": info.registration.id,
      "owner": info.registration.owner,
      "site": info.set.as_ref().map(|set| set.site.clone()),
      "records": info.set.as_ref().and_then(|set| set.records.clone()),
    }),
  })
}

async fn site_versions(ni: &Ni, site: &str) -> Result<Value> {
  let root = site_root(ni, site).await?;
  let versions = ni
    .versions(&root)
    .await?
    .iter()
    .map(|version| {
      let message = match &version.op {
        Op::Commit { message, .. } => message.clone(),
        _ => None,
      };
      let tree = version.files();
      json!({
        "id": version.id, "number": version.number, "height": version.height, "message": message,
        "files": tree.len(), "tree": tree,
      })
    })
    .collect::<Vec<_>>();
  Ok(json!({ "root": root, "versions": versions }))
}

/// The most of a file site_files gives as base64.
const MOST_BYTES: u64 = 256 * 1024;

/// A site's newest (or pinned) version's files, and one of them when `path` names it.
async fn files_of_site(ni: &Ni, site: &str, path: Option<&str>) -> Result<Value> {
  let target = ni.resolve(site).await?;
  let tree = target.tree.clone().ok_or_else(|| {
    Error::NotFound(format!(
      "{site} is not a site (or the indexer doesn't know it yet)"
    ))
  })?;
  let files = tree
    .iter()
    .map(|(path, id)| json!({ "path": path, "id": id }))
    .collect::<Vec<_>>();
  let file = match path {
    None => Value::Null,
    Some(path) => {
      let path = path.trim_start_matches('/');
      if !tree.contains_key(path) {
        return Err(Error::NotFound(format!("{site} has no file {path}")));
      }
      // the site as it was asked for (a name with its pin, or the root), then the path
      let base = site.split('/').next().unwrap_or(site);
      let page = ni.fetch(&format!("{base}/{path}")).await?;
      let (text, base64) = match (&page.text, page.bytes > MOST_BYTES) {
        (Some(text), _) => (Some(text.clone()), None),
        (None, false) => (None, Some(page.base64.clone())),
        (None, true) => (None, None),
      };
      json!({
        "path": path, "id": page.id, "contentType": page.content_type, "bytes": page.bytes,
        "text": text, "base64": base64,
        "note": (page.text.is_none() && page.bytes > MOST_BYTES)
          .then(|| format!("Too big to give here: the mirror serves it at /content/{}", page.id)),
      })
    }
  };
  Ok(json!({
    "location": target.location, "title": target.title, "root": target.ids.root, "version": target.version,
    "files": files, "file": file,
  }))
}

/// A plan tool's plan, from its arguments.
pub async fn plan_tool(ni: &Ni, name: &str, arguments: &Map<String, Value>) -> Result<Plan> {
  let options = options(arguments)?;
  // a frozen coin is the user's to spend, by hand: never in an agent's plan
  if let Some(coins) = &options.coins {
    let frozen = ni.frozen()?;
    if let Some(coin) = coins.iter().find(|coin| frozen.contains(coin)) {
      return Err(Error::NotAllowed(format!(
        "{coin} is frozen: only the user spends a frozen coin (by hand, `noshi … --coins {coin}`), or thaws it"
      )));
    }
  }
  match name {
    "plan_name_claim" => {
      ni.plan_name_claim(&string(arguments, "name")?, &options)
        .await
    }
    "plan_name_set" => {
      let records = match arguments.get("records") {
        None | Some(Value::Null) => None,
        Some(Value::Object(records)) => Some(
          records
            .iter()
            .map(|(key, value)| {
              value
                .as_str()
                .map(|value| (key.clone(), value.to_string()))
                .ok_or_else(|| Error::Invalid(format!("records.{key}: a string")))
            })
            .collect::<Result<Vec<_>>>()?,
        ),
        Some(_) => return Err(Error::Invalid("records: an object of strings".into())),
      };
      let request = NameSet {
        name: string(arguments, "name")?,
        site: string(arguments, "site")?,
        records,
        registration: optional_string(arguments, "registration")?,
      };
      ni.plan_name_set(&request, &options).await
    }
    "plan_name_transfer" => {
      ni.plan_name_transfer(
        &string(arguments, "what")?,
        &string(arguments, "to")?,
        &options,
      )
      .await
    }
    "plan_site_publish" => {
      let request = Publish {
        root: optional_string(arguments, "root")?,
        message: optional_string(arguments, "message")?,
        rings: string_list(arguments, "rings")?,
        // rings left out: the newest version's stay, as `noshi site publish` keeps them
        keep_rings: true,
        point_name: optional_string(arguments, "name")?,
        about: about(arguments.get("about"))?,
        aliases: texts(arguments.get("aliases"), "aliases")?,
        ..Publish::default()
      };
      match (
        optional_string(arguments, "dir")?,
        arguments.get("files").filter(|f| !f.is_null()),
      ) {
        (Some(dir), None) => {
          ni.plan_site_publish_dir(Path::new(&dir), request, &options)
            .await
        }
        (None, Some(files)) => {
          let request = Publish {
            files: site_files(files)?,
            ..request
          };
          ni.plan_site_publish(&request, &options).await
        }
        _ => Err(Error::Invalid(
          "Give the site as dir (a local folder) or as files, one of the two".into(),
        )),
      }
    }
    "plan_site_restore" => {
      let root = site_root(ni, &string(arguments, "site")?).await?;
      let version =
        whole(arguments, "version")?.ok_or_else(|| Error::Invalid("version is required".into()))?;
      ni.plan_site_restore(&root, version, string_list(arguments, "rings")?, &options)
        .await
    }
    "plan_ring_create" => {
      let members = string_list(arguments, "members")?.unwrap_or_default();
      let parent = optional_string(arguments, "parent")?;
      let rings = match (
        optional_string(arguments, "title")?,
        string_list(arguments, "titles")?,
      ) {
        (Some(title), None) => vec![NewRing { title, members }],
        (None, Some(titles)) if !titles.is_empty() && members.is_empty() => titles
          .into_iter()
          .map(|title| NewRing {
            title,
            members: Vec::new(),
          })
          .collect(),
        _ => {
          return Err(Error::Invalid(
            "Give title (with members, or none) or titles (several rings, no members), one of the two".into(),
          ));
        }
      };
      ni.plan_rings_create(&rings, parent.as_deref(), &options)
        .await
    }
    "plan_ring_join" | "plan_ring_leave" => {
      let root = site_root(ni, &string(arguments, "site")?).await?;
      let ring = string(arguments, "ring")?;
      let join = name == "plan_ring_join";
      let change = RingChange {
        root,
        join: if join { vec![ring.clone()] } else { Vec::new() },
        leave: if join { Vec::new() } else { vec![ring] },
        message: optional_string(arguments, "message")?,
        dir: None,
      };
      ni.plan_site_rings(&change, &options).await
    }
    "plan_ring_keep" => {
      let rings = string_list(arguments, "rings")?.unwrap_or_default();
      if rings.is_empty() {
        return Err(Error::Invalid("rings: at least one ring's id".into()));
      }
      let mut keeping = Vec::new();
      for ring in &rings {
        keeping.push(ni.ring_keeping(ring).await?);
      }
      ni.plan_ring_keep(&keeping, &options).await
    }
    "plan_ring_update" => {
      let members = string_list(arguments, "members")?.unwrap_or_default();
      ni.plan_ring_update(
        &string(arguments, "ring")?,
        &string(arguments, "title")?,
        &members,
        &options,
      )
      .await
    }
    "plan_guestbook_sign" => {
      let request = Sign {
        site: string(arguments, "site")?,
        message: string(arguments, "message")?,
        from: optional_string(arguments, "from")?,
        registration: optional_string(arguments, "registration")?,
      };
      ni.plan_guestbook_sign(&request, &options).await
    }
    "plan_guestbook_rules" => {
      let signers = match optional_string(arguments, "signers")? {
        None => None,
        Some(word) => Some(Signers::parse(&word).ok_or_else(|| {
          Error::Invalid(format!("signers: anyone, names or nobody, not \"{word}\""))
        })?),
      };
      let request = Rules {
        site: string(arguments, "site")?,
        signers,
        hide: string_list(arguments, "hide")?,
      };
      ni.plan_guestbook_rules(&request, &options).await
    }
    "plan_inscribe" => {
      ni.plan_inscribe(&inscribe_request(arguments)?, &options)
        .await
    }
    "plan_send" => {
      let amount = match (
        whole(arguments, "amount")?,
        arguments.get("all").and_then(Value::as_bool),
      ) {
        (Some(amount), None | Some(false)) => Amount::Lit(amount),
        (None, Some(true)) => Amount::All,
        _ => {
          return Err(Error::Invalid(
            "Give amount (litoshis) or all: true, one of the two".into(),
          ));
        }
      };
      ni.plan_send(&string(arguments, "to")?, amount, &options)
        .await
    }
    "plan_inscription_send" => {
      ni.plan_inscription_send(
        &ni_core::plans::InscriptionSend {
          id: string(arguments, "id")?,
          to: string(arguments, "to")?,
          with_others: arguments
            .get("withOthers")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        },
        &options,
      )
      .await
    }
    "plan_split_coin" => {
      let amounts = match arguments.get("amounts") {
        None | Some(Value::Null) => None,
        Some(Value::Array(amounts)) => Some(
          amounts
            .iter()
            .map(|amount| {
              amount
                .as_u64()
                .ok_or_else(|| Error::Invalid("amounts: whole litoshis".into()))
            })
            .collect::<Result<Vec<_>>>()?,
        ),
        Some(_) => return Err(Error::Invalid("amounts: a list of litoshis".into())),
      };
      let split = match (whole(arguments, "into")?, amounts) {
        (Some(n), None) => ni_core::send::Split::Even(n as usize),
        (None, Some(amounts)) => ni_core::send::Split::Amounts(amounts),
        _ => {
          return Err(Error::Invalid(
            "Give into (how many equal coins) or amounts (litoshis each), one of the two".into(),
          ));
        }
      };
      let coin = optional_string(arguments, "coin")?;
      // the coin to split is its own argument; `coins` (an approval's replan names the coin it spent) is the same one
      let coin = coin.or_else(|| {
        options
          .coins
          .as_ref()
          .and_then(|coins| coins.first().cloned())
      });
      let options = Options {
        coins: None,
        ..options
      };
      ni.plan_split(coin.as_deref(), &split, &options).await
    }
    "plan_sign_message" => {
      ni.plan_message_sign(&ni_core::plans::MessageSign {
        message: string(arguments, "message")?,
        address: optional_string(arguments, "address")?,
      })
      .await
    }
    "plan_recover" => ni.plan_recover(&options).await,
    "plan_abandon_etch" => {
      ni.plan_abandon_etch(&string(arguments, "etching")?, &options)
        .await
    }
    "plan_ltc20" => {
      let op = string(arguments, "op")?;
      if op == "send" {
        return ni
          .plan_ltc20_send(
            &string(arguments, "inscription")?,
            &string(arguments, "to")?,
            &options,
          )
          .await;
      }
      let tick = string(arguments, "tick")?;
      let amt = || string(arguments, "amt");
      let message = match op.as_str() {
        "deploy" => Ltc20::Deploy {
          tick,
          max: string(arguments, "max")?,
          lim: optional_string(arguments, "lim")?,
          dec: whole(arguments, "dec")?
            .map(|dec| u8::try_from(dec).map_err(|_| Error::Invalid("dec: 0 to 18".into())))
            .transpose()?,
        },
        // several times at once, UniSat's repeat mint: one reveal, each on its own output
        "mint" if whole(arguments, "repeat")?.is_some_and(|n| n > 1) => {
          let times = whole(arguments, "repeat")?.unwrap_or(1);
          return ni
            .plan_ltc20_mint_repeat(
              &tick,
              &amt()?,
              usize::try_from(times).unwrap_or(usize::MAX),
              &options,
            )
            .await;
        }
        "mint" => Ltc20::Mint { tick, amt: amt()? },
        "transfer" => Ltc20::Transfer { tick, amt: amt()? },
        other => {
          return Err(Error::Invalid(format!(
            "op: deploy, mint, transfer or send, not {other}"
          )));
        }
      };
      ni.plan_ltc20(&message, &options).await
    }
    "plan_ltc20_transfer_batch" => {
      // each amount as decimal text; a number is read as it is written
      let amounts = match arguments.get("amounts") {
        Some(Value::Array(items)) => items
          .iter()
          .map(|item| match item {
            Value::String(text) => Ok(text.clone()),
            Value::Number(number) => Ok(number.to_string()),
            _ => Err(Error::Invalid(
              "amounts: a list of amounts as decimal text, like [\"100\", \"0.5\"]".into(),
            )),
          })
          .collect::<Result<Vec<_>>>()?,
        _ => {
          return Err(Error::Invalid(
            "amounts: a list of amounts as decimal text, like [\"100\", \"0.5\"]".into(),
          ));
        }
      };
      ni.plan_ltc20_transfer_batch(&string(arguments, "tick")?, &amounts, &options)
        .await
    }
    "plan_rune_mint" => {
      // several times, UniSat's repeat mint: a transaction each
      let times = whole(arguments, "repeat")?.unwrap_or(1);
      ni.plan_rune_mint_repeat(
        &string(arguments, "rune")?,
        u32::try_from(times).unwrap_or(u32::MAX),
        &options,
      )
      .await
    }
    "plan_rune_send" => {
      // the amount in the rune's own units, as text; a number is read as it is written
      let amount = match arguments.get("amount") {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Number(number)) => number.to_string(),
        _ => {
          return Err(Error::Invalid(
            "amount: the rune's own units as decimal text, like \"12.5\"".into(),
          ));
        }
      };
      ni.plan_rune_send(
        &string(arguments, "rune")?,
        &amount,
        &string(arguments, "to")?,
        &options,
      )
      .await
    }
    "plan_rune_send_batch" => {
      // each recipient's address, and its amount in the rune's own units as text; a number is read as it is written
      let bad = || {
        Error::Invalid(
          "recipients: a list of {\"to\": address, \"amount\": \"12.5\"}, one for each recipient"
            .into(),
        )
      };
      let recipients = match arguments.get("recipients") {
        Some(Value::Array(items)) if !items.is_empty() => items
          .iter()
          .map(|item| {
            let to = item.get("to").and_then(Value::as_str).ok_or_else(bad)?;
            let amount = match item.get("amount") {
              Some(Value::String(text)) => text.clone(),
              Some(Value::Number(number)) => number.to_string(),
              _ => return Err(bad()),
            };
            Ok((to.to_string(), amount))
          })
          .collect::<Result<Vec<_>>>()?,
        _ => return Err(bad()),
      };
      ni.plan_rune_send_batch(&string(arguments, "rune")?, &recipients, &options)
        .await
    }
    "plan_rune_etch" => ni.plan_rune_etch(&etch_request(arguments)?, &options).await,
    "plan_market_buy" | "plan_market_list" => {
      let thing = string(arguments, "thing")?;
      let price = whole(arguments, "price")?
        .ok_or_else(|| Error::Invalid("price: litoshis, a whole number".into()))?;
      if name == "plan_market_buy" {
        ni.plan_market_buy(&thing, price, &options).await
      } else {
        ni.plan_market_list(&thing, price, &options).await
      }
    }
    "plan_market_stop" => {
      ni.plan_market_stop(&string(arguments, "thing")?, &options)
        .await
    }
    "plan_market_sweep" => {
      let sweep = ni_core::market::Sweep {
        tick: string(arguments, "tick")?,
        spend: whole(arguments, "spend")?
          .ok_or_else(|| Error::Invalid("spend: litoshis, a whole number".into()))?,
        want: arguments
          .get("want")
          .and_then(Value::as_str)
          .map(String::from),
        listings: texts_list(arguments.get("listings"), "listings")?,
        exact: false,
      };
      ni.plan_market_sweep(&sweep, &options).await
    }
    "plan_market_swap" => {
      let swap = ni_core::market::Swap {
        rune: string(arguments, "rune")?,
        spend: whole(arguments, "spend")?
          .ok_or_else(|| Error::Invalid("spend: litoshis, a whole number".into()))?,
        want: arguments
          .get("want")
          .and_then(Value::as_str)
          .map(String::from),
        lots: texts_list(arguments.get("lots"), "lots")?,
        exact: false,
      };
      ni.plan_market_swap(&swap, &options).await
    }
    "plan_market_home" => {
      ni.plan_market_home(&string(arguments, "thing")?, &options)
        .await
    }
    _ => Err(Error::Invalid(format!("{name} is not a plan tool"))),
  }
}

/// plan_rune_etch's arguments, as `noshi rune etch` takes them.
fn etch_request(arguments: &Map<String, Value>) -> Result<ni_core::etch::EtchRequest> {
  // amounts in the rune's own units, as text; a number is read as it is written
  let units = |name: &str| match arguments.get(name) {
    None | Some(Value::Null) => Ok(None),
    Some(Value::String(text)) => Ok(Some(text.clone())),
    Some(Value::Number(number)) => Ok(Some(number.to_string())),
    Some(_) => Err(Error::Invalid(format!(
      "{name}: the rune's own units as decimal text, like \"12.5\""
    ))),
  };
  let symbol = match optional_string(arguments, "symbol")? {
    None => None,
    Some(text) => {
      let mut chars = text.chars();
      match (chars.next(), chars.next()) {
        (Some(symbol), None) => Some(symbol),
        _ => return Err(Error::Invalid("symbol: one character, like ⧉".into())),
      }
    }
  };
  let divisibility = whole(arguments, "divisibility")?
    .map(|n| u8::try_from(n).map_err(|_| Error::Invalid("divisibility: 0 to 38".into())))
    .transpose()?
    .unwrap_or(0);
  let cap = units("cap")?
    .map(|cap| {
      cap
        .trim()
        .parse::<u128>()
        .map_err(|_| Error::Invalid(format!("cap: a whole number of mints, not {cap}")))
    })
    .transpose()?;
  let terms = match (units("amount")?, cap) {
    (Some(amount), Some(cap)) => Some(ni_core::etch::EtchTerms {
      amount,
      cap,
      height: (
        whole(arguments, "startHeight")?,
        whole(arguments, "endHeight")?,
      ),
      offset: (
        whole(arguments, "startOffset")?,
        whole(arguments, "endOffset")?,
      ),
    }),
    (None, None) => None,
    _ => {
      return Err(Error::Invalid(
        "An open mint needs both amount and cap".into(),
      ));
    }
  };
  let file = match arguments.get("file") {
    None | Some(Value::Null) => None,
    Some(Value::Object(file)) => {
      let body = body(file, "file")?
        .filter(|body| !body.is_empty())
        .ok_or_else(|| Error::Invalid("file: give path, text or base64, not empty".into()))?;
      let name = optional_string(file, "name")?.or_else(|| {
        optional_string(file, "path")
          .ok()
          .flatten()
          .and_then(|path| {
            Path::new(&path)
              .file_name()
              .map(|name| name.to_string_lossy().into_owned())
          })
      });
      Some(ni_core::etch::EtchFile {
        name,
        body,
        content_type: optional_string(file, "contentType")?,
      })
    }
    Some(_) => return Err(Error::Invalid("file: an object".into())),
  };
  Ok(ni_core::etch::EtchRequest {
    rune: string(arguments, "rune")?,
    symbol,
    divisibility,
    premine: units("premine")?,
    terms,
    turbo: arguments
      .get("turbo")
      .and_then(Value::as_bool)
      .unwrap_or(false),
    file,
    parents: string_list(arguments, "parents")?.unwrap_or_default(),
  })
}

/// A file's bytes from `text`, `base64` or a local `path`.
fn body(file: &Map<String, Value>, what: &str) -> Result<Option<Vec<u8>>> {
  if let Some(text) = file.get("text").and_then(Value::as_str) {
    return Ok(Some(text.as_bytes().to_vec()));
  }
  if let Some(data) = file.get("base64").and_then(Value::as_str) {
    return base64::engine::general_purpose::STANDARD
      .decode(data.trim())
      .map(Some)
      .map_err(|_| Error::Invalid(format!("{what}: base64 isn't valid base64")));
  }
  if let Some(path) = file.get("path").and_then(Value::as_str) {
    return std::fs::read(path).map(Some).map_err(|err| Error::File {
      path: path.into(),
      reason: err.to_string(),
    });
  }
  Ok(None)
}

/// What a new site's root says of it (plan_site_publish's about): title, description and type, and any other Dublin
/// Core key as text, which ni-core checks against the keys it keeps (flows::DUBLIN_CORE).
fn about(about: Option<&Value>) -> Result<About> {
  let mut more = texts(about, "about")?;
  Ok(About {
    title: more.remove("title"),
    description: more.remove("description"),
    kind: more.remove("type"),
    more,
  })
}

/// An object of text (`what`, for its error), or nothing.
fn texts(value: Option<&Value>, what: &str) -> Result<BTreeMap<String, String>> {
  let Some(value) = value.filter(|v| !v.is_null()) else {
    return Ok(BTreeMap::new());
  };
  let object = value
    .as_object()
    .ok_or_else(|| Error::Invalid(format!("{what}: an object of text")))?;
  object
    .iter()
    .map(|(key, text)| {
      let text = text
        .as_str()
        .ok_or_else(|| Error::Invalid(format!("{what}.{key}: text")))?;
      Ok((key.clone(), text.to_string()))
    })
    .collect()
}

/// A list of text (`what`, for its error), or nothing.
fn texts_list(value: Option<&Value>, what: &str) -> Result<Vec<String>> {
  let Some(value) = value.filter(|v| !v.is_null()) else {
    return Ok(Vec::new());
  };
  let list = value
    .as_array()
    .ok_or_else(|| Error::Invalid(format!("{what}: a list of text")))?;
  list
    .iter()
    .map(|text| {
      text
        .as_str()
        .map(String::from)
        .ok_or_else(|| Error::Invalid(format!("{what}: a list of text")))
    })
    .collect()
}

/// A whole site from `files` ({ path: { text | base64, contentType } }), as a folder would give it.
fn site_files(files: &Value) -> Result<BTreeMap<String, SiteFile>> {
  let files = files
    .as_object()
    .ok_or_else(|| Error::Invalid("files: an object of path → file".into()))?;
  let mut out = BTreeMap::new();
  for (path, file) in files {
    if normalize_path(path) != Some(path.as_str()) {
      return Err(Error::Invalid(format!(
        "\"{path}\" can't be a site path (see PROTOCOL.md, commit)"
      )));
    }
    let file = file
      .as_object()
      .ok_or_else(|| Error::Invalid(format!("files.{path}: {{ text }} or {{ base64 }}")))?;
    let body = body(file, path)?
      .filter(|body| !body.is_empty())
      .ok_or_else(|| Error::Invalid(format!("{path} is empty; ord can't serve an empty file")))?;
    let content_type = file
      .get("contentType")
      .and_then(Value::as_str)
      .map(String::from)
      .unwrap_or_else(|| ni_protocol::content_type_for(path).into());
    out.insert(
      path.clone(),
      SiteFile {
        body,
        content_type: Some(content_type),
      },
    );
  }
  if !out.contains_key("index.html") {
    return Err(Error::Invalid(
      "A site needs an index.html (the page it opens with)".into(),
    ));
  }
  Ok(out)
}

/// plan_inscribe's request.
fn inscribe_request(arguments: &Map<String, Value>) -> Result<Inscribe> {
  let files = arguments
    .get("files")
    .and_then(Value::as_array)
    .ok_or_else(|| Error::Invalid("files: a list of files".into()))?;
  let mut out = Vec::new();
  for (i, file) in files.iter().enumerate() {
    let what = format!("files[{i}]");
    let file = file
      .as_object()
      .ok_or_else(|| Error::Invalid(format!("{what}: an object")))?;
    let delegate = optional_string(file, "delegate")?;
    let body = match body(file, &what)? {
      Some(body) => body,
      None if delegate.is_some() => Vec::new(),
      None => {
        return Err(Error::Invalid(format!("{what}: give path, text or base64")));
      }
    };
    let name = optional_string(file, "name")?.or_else(|| {
      optional_string(file, "path")
        .ok()
        .flatten()
        .and_then(|path| {
          Path::new(&path)
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
        })
    });
    let compression = match optional_string(file, "compression")?.as_deref() {
      None => None,
      Some("br") => Some(Compression::Br),
      Some("gzip") => Some(Compression::Gzip),
      Some(other) => {
        return Err(Error::Invalid(format!(
          "{what}: compression is br or gzip, not {other}"
        )));
      }
    };
    out.push(InscribeFile {
      name,
      body,
      content_type: optional_string(file, "contentType")?,
      compression,
      metadata: file
        .get("metadata")
        .filter(|m| !m.is_null())
        .map(|m| Metadata::Json(m.clone())),
      metaprotocol: optional_string(file, "metaprotocol")?,
      delegate,
      parents: string_list(file, "parents")?,
    });
  }
  let batch = match optional_string(arguments, "batch")?.as_deref() {
    None | Some("shared") => Batch::Shared,
    Some("separate") => Batch::Separate,
    Some(other) => {
      return Err(Error::Invalid(format!(
        "batch is shared or separate, not {other}"
      )));
    }
  };
  Ok(Inscribe {
    files: out,
    parents: string_list(arguments, "parents")?.unwrap_or_default(),
    batch,
  })
}
