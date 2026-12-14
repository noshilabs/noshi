// Agents from the command line: `noshi mcp` (the MCP server), what agents may confirm by themselves (policy), the
// requests waiting for the user (approvals, `noshi approve`, `noshi deny`), the audit log, and the passphrase remembered
// for agents in the OS keychain (`noshi unlock --remember`, `noshi lock`). Approving is the user's act: it never takes the
// passphrase from the keychain, so an agent can't approve its own request.

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail},
    spend::{self, Spent},
  },
  ni_agent::{
    Agents, Audit, AuditEntry, FileApprover, HomeWallets, McpServer, Outcome,
    approvals::{self, State},
    keychain,
  },
  ni_core::{
    Network,
    allowance::{Allowance, Mode, Policy, Seals, load_ledger, load_policy, load_seals, needs_seal},
    keystore::open_keystore,
    ni::Ni,
    plan::{PlanKind, format_ltc, parse_ltc},
    store::{Clock, SystemClock, utc_day},
  },
  serde_json::{Value, json},
  std::{collections::BTreeMap, sync::Arc},
};

/// `noshi mcp`: one agent's MCP session over stdio, for as long as its client keeps it.
pub async fn mcp(ctx: &Ctx, agent: &str) -> Result<Done, Fail> {
  let agent = agent.trim();
  if agent.is_empty() || agent == "*" {
    return Err(Fail::new("--agent needs a name, like claude-code"));
  }
  let network = ctx.network()?;
  // the account in use at each call, so a switch in the app or the terminal moves agents with it; --account pins one
  let root: Arc<dyn ni_core::store::Store> =
    Arc::new(ni_core::store::FsStore::new(ctx.home.clone()));
  let wallets =
    HomeWallets::new(ctx.home.clone(), network, Some(keychain::os())).on_account(ctx.account);
  let agents = Agents::new(
    Arc::new(wallets),
    Arc::new(FileApprover::on(root, ctx.account)),
    Audit::new(&ctx.home),
  );
  eprintln!(
    "noshi mcp: tools for {agent} on {network} (stdio); every spend is a plan, then confirm"
  );
  McpServer::new(Arc::new(agents), agent, Some(ctx.home.clone()))
    .serve_stdio()
    .await?;
  Ok(Done::new(Vec::new(), Value::Null))
}

/// The passphrase checked against the keystore (scrypt: about a second).
fn checked_passphrase(
  ctx: &Ctx,
  network: Network,
  from_stdin: bool,
) -> Result<zeroize::Zeroizing<String>, Fail> {
  let passphrase = ctx.passphrase(from_stdin)?;
  open_keystore(ctx.store().as_ref(), &passphrase, network)?;
  Ok(passphrase)
}

pub fn unlock(ctx: &Ctx, remember: bool, from_stdin: bool) -> Result<Done, Fail> {
  let network = ctx.network()?;
  let passphrase = checked_passphrase(ctx, network, from_stdin)?;
  if !remember {
    return Ok(Done::new(
      vec![
        "The passphrase opens the wallet.".into(),
        "With --remember it stays in the OS keychain, and agents (noshi mcp) confirm by their allowances without you."
          .into(),
      ],
      json!({ "unlocked": true, "remembered": false }),
    ));
  }
  keychain::remember(keychain::os().as_ref(), &ctx.home, &passphrase)?;
  Ok(Done::new(
    vec![
      "Remembered in the OS keychain for agents: noshi mcp confirms by their allowances now (noshi agents policy).".into(),
      "noshi lock forgets it.".into(),
    ],
    json!({ "unlocked": true, "remembered": true }),
  ))
}

pub fn lock(ctx: &Ctx) -> Result<Done, Fail> {
  let forgot = keychain::forget(keychain::os().as_ref(), &ctx.home)?;
  Ok(Done::new(
    vec![if forgot {
      "Forgot the passphrase remembered for agents: their confirms wait for you again.".into()
    } else {
      "No passphrase was remembered for agents.".into()
    }],
    json!({ "forgot": forgot }),
  ))
}

fn mode_name(mode: Mode) -> &'static str {
  match mode {
    Mode::Allow => "allow",
    Mode::Ask => "ask",
    Mode::Deny => "deny",
  }
}

/// Whether each allowance's seal is good, where that can be told: only with the wallet unlocked (NI_PASSPHRASE, or
/// remembered), as the seal is made with the passphrase. None when locked: then only whether a seal is kept shows.
fn seal_checks(ctx: &Ctx, allowances: &[Allowance]) -> BTreeMap<String, Option<bool>> {
  let ni = ctx.ni().ok().filter(|ni| {
    !ni.is_locked()
      || std::env::var("NI_PASSPHRASE")
        .ok()
        .filter(|p| !p.is_empty())
        .is_some_and(|passphrase| ni.unlock(&passphrase).is_ok())
  });
  allowances
    .iter()
    .filter(|a| needs_seal(a))
    .map(|a| {
      let good = ni
        .as_ref()
        .and_then(|ni| ni.sealed(&a.agent, a.network).ok().flatten());
      (format!("{}@{}", a.agent, a.network), good)
    })
    .collect()
}

/// An allowance on one line; one that needs a seal says whether it has a good one when the wallet is unlocked
/// (seal_checks), else only whether one is kept (`noshi mcp` checks it before an agent confirms anything by itself).
fn allowance_line(a: &Allowance, seals: &Seals, checks: &BTreeMap<String, Option<bool>>) -> String {
  let who = format!("{}@{}", a.agent, a.network);
  let seal = match (needs_seal(a), checks.get(&who).copied().flatten()) {
    (false, _) => "",
    (true, Some(true)) => ", sealed",
    (true, Some(false)) => {
      ", its seal doesn't match: edited since you set it, so agents ask you (set it again to seal it)"
    }
    (true, None) if seals.seals.contains_key(&who) => {
      ", sealed (unlock the wallet to check the seal; agents' confirms check it)"
    }
    (true, None) => ", not sealed: agents ask you (set it again to seal it)",
  };
  format!(
    "{:<16} {:<10} {:<5} {}{}{seal}",
    a.agent,
    a.network,
    mode_name(a.mode),
    a.daily_budget
      .map(|b| format!("up to {} LTC a day", format_ltc(b)))
      .unwrap_or_else(|| if a.mode == Mode::Allow {
        "no daily limit".into()
      } else {
        String::new()
      }),
    a.kinds
      .as_ref()
      .map(|kinds| {
        format!(
          ", only {}",
          kinds
            .iter()
            .map(|k| k.as_str())
            .collect::<Vec<_>>()
            .join(", ")
        )
      })
      .unwrap_or_default()
  )
}

pub fn policy_show(ctx: &Ctx) -> Result<Done, Fail> {
  let store = ctx.store();
  let policy = load_policy(store.as_ref())?;
  let seals = load_seals(store.as_ref())?;
  let ledger = load_ledger(store.as_ref())?;
  let today = utc_day(SystemClock.now_ms());
  let spent = ledger.days.get(&today).cloned().unwrap_or_default();
  let mut lines = vec![format!(
    "{:<16} {:<10} {:<5} budget",
    "agent", "network", "mode"
  )];
  let checks = seal_checks(ctx, &policy.allowances);
  lines.extend(
    policy
      .allowances
      .iter()
      .map(|a| allowance_line(a, &seals, &checks)),
  );
  for (who, lit) in &spent {
    lines.push(format!("spent today by {who}: {} LTC", format_ltc(*lit)));
  }
  lines
    .push("On mainnet only an allowance for the agent by name lets it confirm by itself.".into());
  lines.push(
    "On mainnet and testnet an allowance counts only with its seal, made with your passphrase when you set it.".into(),
  );
  // true or false where the seal was checked; with the wallet locked, whether a seal is kept, and `checked` false
  let sealed = checks
    .iter()
    .map(|(who, good)| {
      (
        who.clone(),
        good.unwrap_or_else(|| seals.seals.contains_key(who)),
      )
    })
    .collect::<BTreeMap<_, _>>();
  let checked = checks.values().any(Option::is_some);
  Ok(Done::new(
    lines,
    json!({ "allowances": policy.allowances, "spentToday": spent, "sealed": sealed, "sealsChecked": checked }),
  ))
}

/// The default allowances `noshi agents connect` gives a new agent: play money within a daily budget, mainnet and
/// testnet asking the user.
pub fn default_allowances(agent: &str) -> Vec<Allowance> {
  let play = |network| Allowance {
    agent: agent.into(),
    network,
    mode: Mode::Allow,
    daily_budget: Some(10_000_000),
    kinds: None,
  };
  let ask = |network| Allowance {
    agent: agent.into(),
    network,
    mode: Mode::Ask,
    daily_budget: None,
    kinds: None,
  };
  vec![
    play(Network::Playground),
    play(Network::Regtest),
    ask(Network::Testnet),
    ask(Network::Mainnet),
  ]
}

/// Gives an agent the default allowances when it has none yet; the ones added.
pub fn ensure_policy(ctx: &Ctx, agent: &str) -> Result<Vec<Allowance>, Fail> {
  let ni = ctx.ni()?;
  let mut policy = ni.policy()?;
  if policy.allowances.iter().any(|a| a.agent == agent) {
    return Ok(Vec::new());
  }
  let added = default_allowances(agent);
  // an agent's own come before the ones for any agent
  for (i, allowance) in added.iter().enumerate() {
    policy.allowances.insert(i, allowance.clone());
  }
  ni.set_policy(&policy)?;
  Ok(added)
}

pub fn policy_set(
  ctx: &Ctx,
  agent: &str,
  mode: &str,
  daily_budget: Option<&str>,
  kinds: &[String],
  from_stdin: bool,
) -> Result<Done, Fail> {
  let agent = agent.trim();
  if agent.is_empty() {
    return Err(Fail::new("--agent needs a name (or * for any agent)"));
  }
  let mode = match mode {
    "allow" => Mode::Allow,
    "ask" => Mode::Ask,
    "deny" => Mode::Deny,
    other => {
      return Err(Fail::new(format!(
        "--mode is allow, ask or deny, not {other}"
      )));
    }
  };
  let daily_budget = daily_budget.map(parse_ltc).transpose()?;
  let kinds = kinds
    .iter()
    .map(|k| k.trim().parse::<PlanKind>())
    .collect::<Result<Vec<_>, _>>()?;
  let network = ctx.network()?;
  if network.is_mainnet() && mode == Mode::Allow {
    if agent == "*" {
      return Err(Fail::new(
        "On mainnet, allow one agent by name (--agent claude-code), never every agent",
      ));
    }
    if daily_budget.is_none() {
      return Err(Fail::new(
        "On mainnet an allowance needs --daily-budget <LTC>: real money",
      ));
    }
  }
  let ni = ctx.ni()?;
  // real money: only the person with the passphrase changes what agents may do with it, and the unlocked wallet seals
  // what they set (Ni::set_policy), so an allowance edited in the file asks the user instead
  if matches!(network, Network::Mainnet | Network::Testnet) {
    let passphrase = checked_passphrase(ctx, network, from_stdin)?;
    ni.unlock(&passphrase)?;
  }
  let allowance = Allowance {
    agent: agent.into(),
    network,
    mode,
    daily_budget,
    kinds: (!kinds.is_empty()).then_some(kinds),
  };
  let mut policy = ni.policy()?;
  match policy
    .allowances
    .iter_mut()
    .find(|a| a.agent == agent && a.network == network)
  {
    Some(existing) => *existing = allowance.clone(),
    None if agent == "*" => policy.allowances.push(allowance.clone()),
    None => policy.allowances.insert(0, allowance.clone()),
  }
  // set again as it was, it is sealed again: Ni::set_policy seals what a call changes, so the old entry goes first
  if needs_seal(&allowance) {
    let mut without = policy.clone();
    without
      .allowances
      .retain(|a| !(a.agent == agent && a.network == network));
    ni.set_policy(&without)?;
  }
  ni.set_policy(&policy)?;
  let seals = load_seals(ctx.store().as_ref())?;
  let checks = seal_checks(ctx, std::slice::from_ref(&allowance));
  Ok(Done::new(
    vec![allowance_line(&allowance, &seals, &checks)],
    json!({ "allowance": allowance, "sealed": needs_seal(&allowance).then(|| seals.seals.contains_key(&format!("{agent}@{network}"))) }),
  ))
}

pub fn policy_reset(ctx: &Ctx, agent: Option<&str>) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let policy = match agent {
    None => Policy::default(),
    Some(agent) => {
      let mut policy = ni.policy()?;
      policy.allowances.retain(|a| a.agent != agent);
      policy
    }
  };
  // the seals of allowances taken away go with them
  ni.set_policy(&policy)?;
  let seals = load_seals(ctx.store().as_ref())?;
  let checks = seal_checks(ctx, &policy.allowances);
  Ok(Done::new(
    policy
      .allowances
      .iter()
      .map(|a| allowance_line(a, &seals, &checks))
      .collect(),
    json!({ "allowances": policy.allowances }),
  ))
}

fn request_line(record: &approvals::Record) -> String {
  let request = &record.request;
  let state = match record.state {
    State::Pending => "waiting",
    State::Approved => "approved",
    State::Denied => "denied",
  };
  format!(
    "{}  {:<8} {:<14} {:<10} {:<13} {} LTC  {}  ({})",
    request.id,
    state,
    request.agent,
    request.network,
    request.plan.kind.as_str(),
    format_ltc(request.plan.fees.total),
    request.plan.summary.first().cloned().unwrap_or_default(),
    request.reason
  )
}

/// $NI_HOME's every account's store, the one in use (or --account's) first: each keeps its own requests.
fn request_stores(ctx: &Ctx) -> Result<Vec<Arc<dyn ni_core::store::Store>>, Fail> {
  if ctx.account.is_some() {
    return Ok(vec![ctx.store()]);
  }
  let root: Arc<dyn ni_core::store::Store> =
    Arc::new(ni_core::store::FsStore::new(ctx.home.clone()));
  Ok(approvals::account_stores(&root)?)
}

pub fn approvals(ctx: &Ctx, all: bool) -> Result<Done, Fail> {
  // every account's, each said when it isn't the one in use
  let current = ctx.store().account();
  let mut records = Vec::new();
  for store in request_stores(ctx)? {
    records.extend(approvals::list(store.as_ref())?);
  }
  let records = records
    .into_iter()
    .filter(|r| all || r.state == State::Pending)
    .collect::<Vec<_>>();
  let mut lines = records
    .iter()
    .map(
      |r| match Some(r.request.plan.account) == current || current.is_none() {
        true => request_line(r),
        false => format!("{}  (account {})", request_line(r), r.request.plan.account),
      },
    )
    .collect::<Vec<_>>();
  if lines.is_empty() {
    lines.push("No requests waiting.".into());
  } else if records.iter().any(|r| r.state == State::Pending) {
    lines
      .push("noshi approve <id> shows the plan, then sends it; noshi deny <id> refuses it.".into());
  }
  let json = records
    .iter()
    .map(|r| {
      json!({
        "id": r.request.id, "state": r.state, "agent": r.request.agent, "network": r.request.network,
        "tool": r.request.tool, "kind": r.request.plan.kind, "total": r.request.plan.fees.total,
        "summary": r.request.plan.summary, "reason": r.request.reason, "createdAt": r.request.created_at,
        "operation": r.operation, "account": r.request.plan.account,
      })
    })
    .collect::<Vec<_>>();
  Ok(Done::new(lines, json!({ "approvals": json })))
}

pub async fn approve(ctx: &Ctx, id: &str, spend: &Spend) -> Result<Done, Fail> {
  // kept with the account its plan spends from (accounts.rs), which spends it, whichever is in use
  let (record, store) = approvals::find_in(&request_stores(ctx)?, id)?.ok_or_else(|| {
    Fail::new(format!(
      "No request {id} (noshi agents approvals lists them)"
    ))
  })?;
  match record.state {
    State::Approved => {
      return Err(Fail::new(format!(
        "{id} was approved already: {}",
        record
          .operation
          .as_ref()
          .map(|o| o.txids.join(", "))
          .unwrap_or_default()
      )));
    }
    State::Denied => return Err(Fail::new(format!("{id} was denied"))),
    State::Pending => {}
  }
  let request = record.request.clone();
  if !ctx.json {
    println!(
      "{} asks to {} on {}{}: {}",
      request.agent,
      request.plan.kind,
      request.network,
      match ni_core::accounts::account_name(store.as_ref(), request.plan.account) {
        Ok(name) => format!(", from account {} ({name})", request.plan.account),
        Err(_) => String::new(),
      },
      request.reason
    );
  }
  let ni = Ni::open_account(
    Some(ctx.home.clone()),
    Some(request.network),
    store.account(),
  )?;
  spend::ready(ctx, &ni, spend)?;
  let plan = approvals::replan(&ni, &request).await?;
  let mut json = serde_json::Map::new();
  json.insert("approval".into(), request.id.clone().into());
  json.insert("agent".into(), request.agent.clone().into());
  json.insert("plan".into(), serde_json::to_value(&plan).expect("JSON"));
  let operation = match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => return Ok(done),
    Spent::Sent(operation) => operation,
  };
  approvals::approved(store.as_ref(), record, operation.clone())?;
  let entry = AuditEntry::about(&request.agent, "approve", &plan, Outcome::Approved)
    .by("user")
    .approval(&request.id)
    .txids(&operation.txids);
  if let Err(err) = Audit::new(&ctx.home).append(&entry) {
    eprintln!("{}: the audit log: {err}", crate::named::invoked());
  }
  json.insert(
    "operation".into(),
    serde_json::to_value(&operation).expect("JSON"),
  );
  // a message signed: the agent gets the signature when it asks again; nothing went on the chain for Activity
  let lines = match &operation.signature {
    Some(_) => vec![
      "Approved and signed.".to_string(),
      format!(
        "  {} gets the signature when it calls confirm again; nothing was sent.",
        request.agent
      ),
    ],
    None => vec![
      format!("Approved and sent: {}", operation.txids.join(", ")),
      format!(
        "  {} hears it when it calls confirm again; noshi activity follows it.",
        request.agent
      ),
    ],
  };
  Ok(Done::new(lines, Value::Object(json)))
}

pub fn deny(ctx: &Ctx, id: &str, reason: Option<String>) -> Result<Done, Fail> {
  let (record, store) = approvals::find_in(&request_stores(ctx)?, id)?.ok_or_else(|| {
    Fail::new(format!(
      "No request {id} (noshi agents approvals lists them)"
    ))
  })?;
  if record.state != State::Pending {
    return Err(Fail::new(format!("{id} was decided already")));
  }
  let request = record.request.clone();
  approvals::denied(store.as_ref(), record, reason.clone())?;
  let mut entry = AuditEntry::about(&request.agent, "deny", &request.plan, Outcome::Denied)
    .by("user")
    .approval(&request.id);
  if let Some(reason) = &reason {
    entry = entry.reason(reason);
  }
  if let Err(err) = Audit::new(&ctx.home).append(&entry) {
    eprintln!("{}: the audit log: {err}", crate::named::invoked());
  }
  Ok(Done::new(
    vec![format!(
      "Denied: {} won't send {} ({}).",
      request.agent,
      request.plan.kind,
      request.plan.summary.first().cloned().unwrap_or_default()
    )],
    json!({ "approval": request.id, "denied": true }),
  ))
}

pub fn log(ctx: &Ctx, agent: Option<&str>, limit: usize) -> Result<Done, Fail> {
  let entries = Audit::new(&ctx.home)
    .read()?
    .into_iter()
    .filter(|e| agent.is_none_or(|agent| e.agent == agent))
    .collect::<Vec<_>>();
  let entries = entries[entries.len().saturating_sub(limit)..].to_vec();
  let mut lines = entries
    .iter()
    .map(|e| {
      let decision = serde_json::to_value(e.decision)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default();
      format!(
        "{}  {:<14} {:<10} {:<15} {:<13} {:>12}  {}{}",
        &e.time[..e.time.len().min(19)],
        e.agent,
        e.network,
        decision,
        e.kind.map(|k| k.as_str()).unwrap_or("-"),
        e.total
          .map(|t| format!("{} LTC", format_ltc(t)))
          .unwrap_or_default(),
        e.plan.as_deref().unwrap_or("-"),
        e.reason
          .as_ref()
          .map(|r| format!("  {r}"))
          .unwrap_or_default()
      )
    })
    .collect::<Vec<_>>();
  if lines.is_empty() {
    lines.push("No agent has done anything yet.".into());
  }
  Ok(Done::new(lines, json!({ "entries": entries })))
}

pub fn list(ctx: &Ctx) -> Result<Done, Fail> {
  let store = ctx.store();
  let policy = load_policy(store.as_ref())?;
  let entries = Audit::new(&ctx.home).read()?;
  let pending = approvals::list(store.as_ref())?
    .into_iter()
    .filter(|r| r.state == State::Pending)
    .collect::<Vec<_>>();
  let mut agents = BTreeMap::<String, Value>::new();
  for allowance in policy.allowances.iter().filter(|a| a.agent != "*") {
    let agent = agents.entry(allowance.agent.clone()).or_insert_with(
      || json!({ "agent": allowance.agent, "allowances": [], "lastSeen": null, "waiting": 0 }),
    );
    agent["allowances"]
      .as_array_mut()
      .expect("an array")
      .push(serde_json::to_value(allowance).expect("JSON"));
  }
  for entry in &entries {
    let agent = agents.entry(entry.agent.clone()).or_insert_with(
      || json!({ "agent": entry.agent, "allowances": [], "lastSeen": null, "waiting": 0 }),
    );
    agent["lastSeen"] = entry.time.clone().into();
  }
  for record in &pending {
    if let Some(agent) = agents.get_mut(&record.request.agent) {
      agent["waiting"] = (agent["waiting"].as_u64().unwrap_or(0) + 1).into();
    }
  }
  let mut lines = agents
    .values()
    .map(|a| {
      format!(
        "{:<16} last seen {}  {} waiting for you",
        a["agent"].as_str().unwrap_or("-"),
        a["lastSeen"].as_str().unwrap_or("never"),
        a["waiting"]
      )
    })
    .collect::<Vec<_>>();
  if lines.is_empty() {
    lines.push(
      "No agents yet: noshi agents connect claude-code (or claude-desktop, cursor, codex).".into(),
    );
  }
  Ok(Done::new(
    lines,
    json!({ "agents": agents.into_values().collect::<Vec<_>>() }),
  ))
}
