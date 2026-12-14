// The agent bridge: while the app runs, `noshi mcp` hands it every tool call over the local socket (crates/ni-agent's
// bridge, $NI_HOME/run/app.sock), so agents plan on the app's own wallet, and a plan their allowance doesn't cover
// waits in the Agents screen until the person approves or declines it. Approving confirms it here, as the person; the
// agent gets the operation. Every step is in the audit log ($NI_HOME/audit.jsonl).

use {
  crate::{
    desktop::Desktop,
    shapes::{Event, Stale},
  },
  async_trait::async_trait,
  ni_agent::{
    Agents, Approval, ApprovalRequest, Approver, Audit, AuditEntry, Bridge, Outcome, Wallets,
  },
  ni_core::{Network, Result, ni::Ni, plan::Operation},
  std::{collections::BTreeMap, sync::Arc, time::Duration},
  tokio::sync::{Mutex, oneshot},
};

/// How long a request waits for the person when its plan says nothing: a plan lasts 30 minutes.
const WAIT: Duration = Duration::from_secs(30 * 60);

/// An agent's request as the Agents screen shows it.
pub struct Asked {
  pub request: ApprovalRequest,
  /// waiting, approved, declined or expired
  pub state: &'static str,
  pub decided_at: Option<String>,
  pub operation: Option<Operation>,
  pub reason: Option<String>,
  /// the agent's call, waiting for the answer
  pub answer: Option<oneshot::Sender<Approval>>,
  /// it is being planned again (agents.rs, redo_request), or the agent was asked to: its new plan takes this one's
  /// place
  pub redoing: bool,
  /// every plan it had, the first the agent's own: the agent asks about that one
  pub plans: Vec<String>,
  /// a publish or restore: the app's site, and the version its plan builds on
  pub site: Option<String>,
  pub base: Option<u64>,
  /// out of date while it waits (agents.rs, check_requests)
  pub stale: Option<Stale>,
}

/// The network in use is the app's own wallet (unlocked when the person unlocked it, holding the agents' plans);
/// another network's opens locked, so agents plan there and every confirm waits.
pub struct AppWallets {
  desktop: Arc<Desktop>,
  others: Mutex<BTreeMap<Network, Arc<Ni>>>,
}

#[async_trait]
impl Wallets for AppWallets {
  fn default_network(&self) -> Network {
    self.desktop.network_in_use()
  }

  async fn open(&self, network: Network) -> Result<Arc<Ni>> {
    let ni = self.desktop.ni();
    if ni.network() == network {
      return Ok(ni);
    }
    let mut others = self.others.lock().await;
    if let Some(ni) = others.get(&network) {
      return Ok(ni.clone());
    }
    let ni = Arc::new(
      self
        .desktop
        .open_network(network)
        .map_err(|err| ni_core::Error::Setup(err.message))?,
    );
    others.insert(network, ni.clone());
    Ok(ni)
  }

  async fn opened(&self) -> Vec<Arc<Ni>> {
    let mut all = vec![self.desktop.ni()];
    all.extend(self.others.lock().await.values().cloned());
    all
  }
}

/// Puts an agent's request in front of the person and waits for their answer.
pub struct AppApprover {
  desktop: Arc<Desktop>,
}

#[async_trait]
impl Approver for AppApprover {
  async fn settled(&self, plan_id: &str) -> Result<Option<Approval>> {
    let asked = self.desktop.asked.lock().await;
    Ok(
      asked
        .iter()
        .find(|a| a.plans.iter().any(|plan| plan == plan_id))
        .and_then(|a| match (a.state, &a.operation) {
          ("approved", Some(operation)) => Some(Approval::Sent(Box::new(operation.clone()))),
          ("declined" | "expired", _) => Some(Approval::Denied {
            reason: a
              .reason
              .clone()
              .unwrap_or_else(|| "The user declined".into()),
          }),
          _ => None,
        }),
    )
  }

  async fn request(&self, request: &ApprovalRequest) -> Result<Approval> {
    let (answer, answered) = oneshot::channel();
    let (site, base) = self.desktop.site_of(&request.plan).await;
    // the ask, which takes the decision as its outcome once there is one (agents.rs, audit)
    let entry = AuditEntry::about(
      &request.agent,
      "confirm",
      &request.plan,
      Outcome::NeedsApproval,
    )
    .approval(&request.id)
    .reason(&request.reason);
    if let Err(err) = Audit::new(&self.desktop.home).append(&entry) {
      eprintln!("the audit log: {err}");
    }
    {
      let mut asked = self.desktop.asked.lock().await;
      // the same id asked again, or the agent's new plan for one the person asked it to redo
      asked
        .retain(|a| a.request.id != request.id && !(a.redoing && a.request.agent == request.agent));
      asked.push(Asked {
        request: request.clone(),
        state: "waiting",
        decided_at: None,
        operation: None,
        reason: None,
        answer: Some(answer),
        redoing: false,
        plans: vec![request.plan.id.clone()],
        site,
        base,
        stale: None,
      });
    }
    self.desktop.emit(Event::Request {
      request: self
        .desktop
        .ui_request(&self.desktop.asked.lock().await, &request.id),
    });
    let wait = request
      .plan
      .expires_at
      .as_deref()
      .and_then(crate::agents::ms_of)
      .map_or(WAIT, |at| {
        Duration::from_millis(at.saturating_sub(self.desktop.now_ms()))
      });
    match tokio::time::timeout(wait, answered).await {
      Ok(Ok(approval)) => Ok(approval),
      _ => {
        let reason = "The user didn't answer before the plan expired".to_string();
        self
          .desktop
          .decide(&request.id, "expired", None, Some(reason.clone()))
          .await;
        Ok(Approval::Denied { reason })
      }
    }
  }
}

/// Starts the bridge on the app's $NI_HOME. Another app already serving it is refused (ni-agent).
pub async fn start(desktop: Arc<Desktop>) -> Result<Bridge> {
  let home = desktop.home.clone();
  let agents = Agents::new(
    Arc::new(AppWallets {
      desktop: desktop.clone(),
      others: Mutex::new(BTreeMap::new()),
    }),
    Arc::new(AppApprover { desktop }),
    Audit::new(&home),
  );
  ni_agent::serve(&home, Arc::new(agents)).await
}
