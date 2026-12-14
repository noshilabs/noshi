// Approvals: a plan an agent wants to confirm that its allowance doesn't cover goes to the user. Who asks them is an
// Approver: the app shows the request in its Agents screen and answers there and then; the CLI's FileApprover keeps
// it in $NI_HOME/approvals/<id>.json and answers "pending", with the instruction to run `noshi approve <id>` (or to
// approve it in the app). Asked again about the same plan, it answers with what the user decided. A request the
// agent's allowance came to cover (the wallet was unlocked since it asked) is taken off the list once the plan is sent.
//
// `noshi approve` runs in another process than the agent's `noshi mcp`, which holds the plan (its reveal keys are never
// written down). So it plans the request again (replan) with the same arguments, fee rate and coins, checks that the
// new plan does the same thing for the same money (same_plan), and the user confirms that one.

use {
  async_trait::async_trait,
  ni_core::{
    Error, Network, Result,
    ni::Ni,
    plan::{InputKind, Operation, OutputKind, Plan, PlanInscription, PlanKind},
    store::{Clock, Store, SystemClock, iso_time},
  },
  serde::{Deserialize, Serialize},
  serde_json::{Map, Value},
  std::sync::Arc,
};

pub const APPROVALS: &str = "approvals";

/// What an agent asked for, and why the user must decide.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
  /// short, to type: `noshi approve <id>`
  pub id: String,
  pub agent: String,
  pub network: Network,
  /// the plan tool and its arguments, so the plan can be made again
  pub tool: String,
  pub arguments: Map<String, Value>,
  pub plan: Plan,
  /// why the allowance didn't let the agent confirm it
  pub reason: String,
  pub created_at: String,
}

/// An Approver's answer.
#[derive(Clone, Debug, PartialEq)]
pub enum Approval {
  /// approved: confirm it now, as the user
  Approved,
  /// approved and sent elsewhere (`noshi approve` in a terminal): its operation (boxed: an operation is large beside the
  /// other answers)
  Sent(Box<Operation>),
  Denied {
    reason: String,
  },
  /// the user decides later: tell the agent how
  Pending {
    id: String,
    next: String,
  },
}

/// Asks the user about agents' plans.
#[async_trait]
pub trait Approver: Send + Sync {
  /// What the user already decided about a plan, if anything (before the allowance is asked again).
  async fn settled(&self, _plan_id: &str) -> Result<Option<Approval>> {
    Ok(None)
  }

  /// A plan the agent's allowance doesn't cover: the user's answer, or Pending.
  async fn request(&self, request: &ApprovalRequest) -> Result<Approval>;

  /// A plan the agent sent by its allowance after all (the wallet was unlocked since it asked): a request about it
  /// still waiting is no longer the user's to decide.
  async fn sent_by_allowance(&self, _plan_id: &str) -> Result<()> {
    Ok(())
  }
}

/// An approval request's short id: the start of its plan's id.
pub fn approval_id(plan_id: &str) -> String {
  plan_id.chars().take(8).collect()
}

/// Where a request stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
  Pending,
  Approved,
  Denied,
}

/// $NI_HOME/approvals/<id>.json.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
  #[serde(flatten)]
  pub request: ApprovalRequest,
  pub state: State,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub decided_at: Option<String>,
  /// what was sent when the user approved it
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub operation: Option<Operation>,
  /// the user's words when they said no
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub note: Option<String>,
}

fn key(id: &str) -> Result<String> {
  if id.is_empty() || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
    return Err(Error::Invalid(format!(
      "\"{id}\" is not an approval id (8 hex digits, from `noshi agents approvals`)"
    )));
  }
  Ok(format!("{APPROVALS}/{}.json", id.to_ascii_lowercase()))
}

pub fn load(store: &dyn Store, id: &str) -> Result<Option<Record>> {
  let key = key(id)?;
  match store.read(&key)? {
    None => Ok(None),
    Some(bytes) => serde_json::from_slice(&bytes)
      .map(Some)
      .map_err(|err| Error::File {
        path: store.location(&key),
        reason: err.to_string(),
      }),
  }
}

pub fn save(store: &dyn Store, record: &Record) -> Result<()> {
  let mut bytes = serde_json::to_vec_pretty(record).map_err(|err| Error::Bug(err.to_string()))?;
  bytes.push(b'\n');
  store.write(&key(&record.request.id)?, &bytes)
}

/// Every request, newest first.
pub fn list(store: &dyn Store) -> Result<Vec<Record>> {
  let mut records = Vec::new();
  for name in store.list(APPROVALS)? {
    if let Some(id) = name.strip_suffix(".json")
      && let Ok(Some(record)) = load(store, id)
    {
      records.push(record);
    }
  }
  records.sort_by(|a, b| b.request.created_at.cmp(&a.request.created_at));
  Ok(records)
}

/// The user approved a request and its plan was sent.
pub fn approved(store: &dyn Store, mut record: Record, operation: Operation) -> Result<Record> {
  record.state = State::Approved;
  record.decided_at = Some(iso_time(SystemClock.now_ms()));
  record.operation = Some(operation);
  save(store, &record)?;
  Ok(record)
}

/// The user said no.
pub fn denied(store: &dyn Store, mut record: Record, note: Option<String>) -> Result<Record> {
  record.state = State::Denied;
  record.decided_at = Some(iso_time(SystemClock.now_ms()));
  record.note = note;
  save(store, &record)?;
  Ok(record)
}

/// What to tell the user about a pending request.
pub fn instructions(id: &str) -> String {
  format!(
    "Ask the user to approve it: in a terminal, `{} approve {id}` (it shows the plan first; `{} deny {id}` \
refuses it), or in the app's Agents screen. Then call confirm again with the same planId for the result.",
    ni_core::names::BINARY,
    ni_core::names::BINARY
  )
}

/// The CLI's Approver: requests wait in $NI_HOME/approvals/ for `noshi approve` or `noshi deny`.
pub struct FileApprover {
  /// $NI_HOME's store, as it is: each account keeps its own requests (accounts.rs), so which one is looked up on
  /// every call
  root: Arc<dyn Store>,
  /// the account asked for (`noshi --account N mcp`); None: the one in use at each call
  account: Option<u32>,
}

impl FileApprover {
  pub fn new(root: Arc<dyn Store>) -> Self {
    Self::on(root, None)
  }

  /// Requests kept by one account, or (None) by the one in use at each call.
  pub fn on(root: Arc<dyn Store>, account: Option<u32>) -> Self {
    Self { root, account }
  }

  /// Where an account keeps its requests: `account` (a plan's), else the one asked for, else the one in use.
  fn store(&self, account: Option<u32>) -> Result<Arc<dyn Store>> {
    if !ni_core::keystore::keystore_exists(self.root.as_ref())? {
      return Ok(self.root.clone());
    }
    ni_core::accounts::home_store(self.root.clone(), self.account.or(account))
  }

  /// A plan's request and the store it is kept in: the account in use's first, then every other account's, as an
  /// agent may ask about a plan of the account it was on before the user switched.
  fn find(&self, plan_id: &str) -> Result<Option<(Record, Arc<dyn Store>)>> {
    let stores = match self.account {
      Some(_) => vec![self.store(None)?],
      None => account_stores(&self.root)?,
    };
    Ok(
      find_in(&stores, &approval_id(plan_id))?
        .filter(|(record, _)| record.request.plan.id == plan_id),
    )
  }
}

/// Every account's store (accounts.rs), the one in use first: each keeps its own requests. Without a wallet, the store
/// as it is.
pub fn account_stores(root: &Arc<dyn Store>) -> Result<Vec<Arc<dyn Store>>> {
  if !ni_core::keystore::keystore_exists(root.as_ref())? {
    return Ok(vec![root.clone()]);
  }
  let current = ni_core::accounts::home_store(root.clone(), None)?;
  let mut stores = vec![current.clone()];
  for account in ni_core::keystore::keystore_info(root.as_ref())?.accounts {
    if Some(account) != current.account() {
      stores.push(ni_core::accounts::home_store(root.clone(), Some(account))?);
    }
  }
  Ok(stores)
}

/// A request by its id in the first of these stores that has it, with that store.
pub fn find_in(stores: &[Arc<dyn Store>], id: &str) -> Result<Option<(Record, Arc<dyn Store>)>> {
  for store in stores {
    if let Some(record) = load(store.as_ref(), id)? {
      return Ok(Some((record, store.clone())));
    }
  }
  Ok(None)
}

fn answer(record: &Record) -> Approval {
  match (record.state, &record.operation) {
    (State::Approved, Some(operation)) => Approval::Sent(Box::new(operation.clone())),
    (State::Denied, _) => Approval::Denied {
      reason: match &record.note {
        Some(note) => format!("the user said no: {note}"),
        None => "the user said no".into(),
      },
    },
    _ => Approval::Pending {
      id: record.request.id.clone(),
      next: instructions(&record.request.id),
    },
  }
}

#[async_trait]
impl Approver for FileApprover {
  async fn settled(&self, plan_id: &str) -> Result<Option<Approval>> {
    Ok(
      self
        .find(plan_id)?
        .filter(|(record, _)| record.state != State::Pending)
        .map(|(record, _)| answer(&record)),
    )
  }

  async fn request(&self, request: &ApprovalRequest) -> Result<Approval> {
    if let Some((record, _)) = self.find(&request.plan.id)? {
      return Ok(answer(&record));
    }
    let record = Record {
      request: request.clone(),
      state: State::Pending,
      decided_at: None,
      operation: None,
      note: None,
    };
    // kept with the account the plan spends from, whichever is in use now
    save(self.store(Some(request.plan.account))?.as_ref(), &record)?;
    Ok(answer(&record))
  }

  async fn sent_by_allowance(&self, plan_id: &str) -> Result<()> {
    match self.find(plan_id)? {
      Some((record, store)) if record.state == State::Pending => {
        store.remove(&key(&record.request.id)?)
      }
      _ => Ok(()),
    }
  }
}

/// The request's plan made again, with the same arguments, fee rate and coins. Refused (Error::Stale) when it no
/// longer does the same thing for the same money: then the agent plans again.
pub async fn replan(ni: &Ni, request: &ApprovalRequest) -> Result<Plan> {
  if request.network != ni.network() {
    return Err(Error::Invalid(format!(
      "That request is for {}, not {}",
      request.network,
      ni.network()
    )));
  }
  // an agent asked it of one account (accounts.rs): never planned again, so never spent, from another
  if request.plan.account != ni.account() {
    return Err(Error::Stale(format!(
      "it was asked of account {}, and this wallet is on account {}: switch back to approve it",
      request.plan.account,
      ni.account()
    )));
  }
  let mut arguments = request.arguments.clone();
  // the Market's plans are at the Market's own fee (ni-core's market.rs): the same coins make the same purchase; a
  // message to sign has no fee at all
  if !matches!(
    request.plan.kind,
    PlanKind::MarketBuy | PlanKind::MarketList | PlanKind::MarketStop | PlanKind::MessageSign
  ) {
    arguments.insert("feeRate".into(), request.plan.fee_rate.into());
  }
  let own = request
    .plan
    .txs
    .iter()
    .map(|tx| tx.txid.clone())
    .collect::<Vec<_>>();
  let coins = request
    .plan
    .txs
    .iter()
    .flat_map(|tx| &tx.inputs)
    .filter(|input| input.kind == InputKind::Coin)
    .map(|input| input.outpoint.clone())
    .filter(|outpoint| !own.iter().any(|txid| outpoint.starts_with(txid.as_str())))
    .collect::<Vec<_>>();
  arguments.insert("coins".into(), coins.into());
  let plan = crate::agents::plan_tool(ni, &request.tool, &arguments).await?;
  same_plan(&request.plan, &plan).map_err(|difference| {
    Error::Stale(format!(
      "{difference} since the agent planned it; ask it to plan again"
    ))
  })?;
  Ok(plan)
}

/// Whether two plans do the same thing for the same money: kind, network, fee rate, fees, blocks, every input and
/// output (a commit's address, which comes from its one-time key, aside, and a change address: each spend's change
/// goes to an address of the wallet's own, the next one), every inscription and the op it carries (its id, likewise,
/// aside) and every reused file. Ids, the summary and the times may differ.
pub fn same_plan(a: &Plan, b: &Plan) -> std::result::Result<(), String> {
  if a.kind != b.kind || a.network != b.network {
    return Err("it is another kind of plan".into());
  }
  if a.fee_rate != b.fee_rate || a.fees != b.fees {
    return Err(format!(
      "the cost changed ({} → {} litoshis)",
      a.fees.total, b.fees.total
    ));
  }
  if a.blocks != b.blocks || a.txs.len() != b.txs.len() {
    return Err("its transactions changed".into());
  }
  let own = |plan: &Plan, outpoint: &str| {
    plan
      .txs
      .iter()
      .any(|tx| outpoint.starts_with(tx.txid.as_str()))
  };
  for (x, y) in a.txs.iter().zip(&b.txs) {
    if x.role != y.role || x.vsize != y.vsize || x.fee != y.fee || x.inputs.len() != y.inputs.len()
    {
      return Err("its transactions changed".into());
    }
    for (i, j) in x.inputs.iter().zip(&y.inputs) {
      let from_chain = !own(a, &i.outpoint) && i.kind != InputKind::Commit;
      if i.kind != j.kind || i.value != j.value || (from_chain && i.outpoint != j.outpoint) {
        return Err(format!(
          "it spends other coins ({} → {})",
          i.outpoint, j.outpoint
        ));
      }
    }
    if x.outputs.len() != y.outputs.len() {
      return Err("its outputs changed".into());
    }
    for (o, p) in x.outputs.iter().zip(&y.outputs) {
      if o.kind != p.kind
        || o.value != p.value
        || (!matches!(o.kind, OutputKind::Commit | OutputKind::Change) && o.address != p.address)
      {
        return Err(format!(
          "it pays another address or amount ({} → {})",
          o.address, p.address
        ));
      }
    }
  }
  // a parent made in the same plan (a new site's root) has a new id each time, and so has the site a name's set in
  // that plan points at
  let new_here = |plan: &Plan, id: &Option<String>| {
    id.as_ref()
      .is_some_and(|id| plan.inscriptions.iter().any(|i| i.id == *id))
  };
  let body = |plan: &Plan, inscription: &PlanInscription| {
    let mut body = inscription.body.clone();
    if let Some(site) = body.as_mut().and_then(|b| b.get_mut("site"))
      && new_here(plan, &site.as_str().map(String::from))
    {
      *site = Value::Null;
    }
    body
  };
  if a.inscriptions.len() != b.inscriptions.len()
    || a.inscriptions.iter().zip(&b.inscriptions).any(|(x, y)| {
      (x.index, &x.path, &x.content_type, x.bytes, &x.op)
        != (y.index, &y.path, &y.content_type, y.bytes, &y.op)
        || (x.op.is_none() && (x.sha256.is_some() || y.sha256.is_some()) && x.sha256 != y.sha256)
        || body(a, x) != body(b, y)
        || (x.parent != y.parent && !(new_here(a, &x.parent) && new_here(b, &y.parent)))
    })
  {
    return Err("its inscriptions changed".into());
  }
  if a.reused != b.reused {
    return Err("the files it reuses changed".into());
  }
  Ok(())
}
