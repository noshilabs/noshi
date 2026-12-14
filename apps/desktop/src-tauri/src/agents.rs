// Agents: what they may confirm by themselves is the user's policy in ni-core ($NI_HOME/allowances.json, the same file
// `ni` and `noshi mcp` read), with what they spent today (spent.json). The interface's modes are auto, ask and block
// (ni-core's allow, ask and deny), a new agent asks; a budget of "no limit" is shown as all the LTC there will ever
// be. What agents did, and what the person did about them, is crates/ni-agent's audit log; what waits for the person
// comes through the app's bridge (bridge.rs) or, from `noshi mcp` while the app wasn't running, from $NI_HOME/approvals.
// A waiting request is watched: once a coin it spends is gone or its site has a newer version, it is out of date,
// can't be approved, and can be planned again (redo_request).

use {
  crate::{
    bridge::Asked,
    desktop::Desktop,
    error::{AppError, Result},
    settings::parse_network,
    shapes::{
      Agent, AgentRequest, AgentSetup, Allowance, AllowanceUpdate, AuditEntry as UiAuditEntry,
      AuditRequest, DeclineRequest, Event, IdRequest, Stale,
    },
  },
  ni_agent::{Approval, Audit, AuditEntry, Outcome, approvals, plan_tool},
  ni_core::{
    Network,
    allowance::{self, Decision, Mode},
    ni::{Ni, OutOfDate},
    plan::{Operation, Plan, PlanKind},
    store::utc_day,
  },
  std::collections::{BTreeMap, HashMap},
};

/// 84,000,000 LTC in litoshis, for "no limit".
pub const NO_LIMIT: u64 = 84_000_000 * 100_000_000;

fn mode_word(mode: Mode) -> &'static str {
  match mode {
    Mode::Allow => "auto",
    Mode::Ask => "ask",
    Mode::Deny => "block",
  }
}

fn mode_of(word: &str) -> Result<Mode> {
  Ok(match word {
    "auto" => Mode::Allow,
    "ask" => Mode::Ask,
    "block" => Mode::Deny,
    other => return Err(AppError::invalid(format!("Unknown mode \"{other}\""))),
  })
}

impl Desktop {
  /// The next UTC midnight, when daily budgets start over.
  fn resets_at(&self) -> String {
    let day = 24 * 60 * 60 * 1000;
    ni_core::store::iso_time((self.now_ms() / day + 1) * day)
  }

  pub async fn allowances(&self) -> Result<Vec<Allowance>> {
    let ni = self.ni();
    let policy = ni.policy()?;
    let ledger = allowance::load_ledger(self.ni().store())?;
    let today = utc_day(self.now_ms());
    Ok(
      policy
        .allowances
        .iter()
        .map(|a| Allowance {
          agent_id: a.agent.clone(),
          network: a.network.as_str().into(),
          mode: mode_word(a.mode),
          daily_budget: a.daily_budget.unwrap_or(NO_LIMIT),
          spent_today: ledger.spent(&today, &a.agent, a.network),
          actions: a.kinds.clone().unwrap_or_else(default_actions),
          resets_at: self.resets_at(),
          updated_at: self.now(),
        })
        .collect(),
    )
  }

  pub async fn set_allowance(&self, req: AllowanceUpdate) -> Result<Allowance> {
    let ni = self.ni();
    let network = parse_network(&req.network)?;
    let mode = mode_of(&req.mode)?;
    let mut policy = ni.policy()?;
    let mut actions = req.actions.clone();
    actions.sort_by_key(|kind| PlanKind::ALL.iter().position(|k| k == kind));
    actions.dedup();
    let wanted = allowance::Allowance {
      agent: req.agent_id.clone(),
      network,
      mode,
      daily_budget: (req.daily_budget < NO_LIMIT).then_some(req.daily_budget),
      kinds: (actions != default_actions()).then_some(actions),
    };
    // a mainnet or testnet "By itself" counts only sealed with the passphrase (ni-core's allowance.rs): saved while
    // locked it would read as set and still count as "Ask me", so it waits for the unlock, as the CLI asks for the
    // passphrase
    if allowance::needs_seal(&wanted) && !policy.allowances.contains(&wanted) && ni.is_locked() {
      return Err(AppError::from(ni_core::Error::Locked));
    }
    match policy
      .allowances
      .iter_mut()
      .find(|a| a.agent == req.agent_id && a.network == network)
    {
      Some(found) => *found = wanted,
      None => policy.allowances.push(wanted),
    }
    ni.set_policy(&policy)?;
    let words = match mode {
      Mode::Deny => "no spending".to_string(),
      Mode::Ask => "it asks before every spend".to_string(),
      Mode::Allow if req.daily_budget >= NO_LIMIT => "by itself, with no daily limit".to_string(),
      Mode::Allow => format!(
        "by itself, up to {} LTC a day",
        ni_core::plan::format_ltc(req.daily_budget)
      ),
    };
    let entry = AuditEntry::about_agent(&req.agent_id, network, "allowance", Outcome::Changed)
      .by("user")
      .reason(format!("on {network}: {words}"));
    if let Err(err) = Audit::new(&self.home).append(&entry) {
      eprintln!("the audit log: {err}");
    }
    // its requests waiting on that network say what the allowance says now
    let mut changed = Vec::new();
    {
      let mut asked = self.asked.lock().await;
      for a in asked.iter_mut().filter(|a| {
        a.state == "waiting" && a.request.agent == req.agent_id && a.request.network == network
      }) {
        if let Some(reason) = reason_now(&ni, &a.request.agent, &a.request.plan)
          && reason != a.request.reason
        {
          a.request.reason = reason;
          changed.push(a.request.id.clone());
        }
      }
      for id in &changed {
        let request = self.ui_request(&asked, id);
        self.emit(Event::Request { request });
      }
    }
    self
      .allowances()
      .await?
      .into_iter()
      .find(|a| a.agent_id == req.agent_id && a.network == network.as_str())
      .ok_or_else(|| AppError::internal("The allowance was saved but can't be read back"))
  }

  /// How an MCP client starts `noshi mcp` on this computer, with this app's wallet.
  pub async fn agent_setup(&self) -> Result<AgentSetup> {
    let mut env = BTreeMap::new();
    env.insert("NI_HOME".into(), self.home.display().to_string());
    env.insert("NI_NETWORK".into(), self.network_in_use().as_str().into());
    Ok(AgentSetup {
      command: ni_core::names::BINARY.into(),
      args: vec!["mcp".into()],
      env,
    })
  }

  /// The agents that used this wallet (the audit log), and the ones the policy names.
  pub async fn agents(&self) -> Result<Vec<Agent>> {
    let entries = Audit::new(&self.home).read()?;
    let policy = self.ni().policy()?;
    let mut seen: BTreeMap<String, (String, String)> = BTreeMap::new();
    for entry in &entries {
      let times = seen
        .entry(entry.agent.clone())
        .or_insert_with(|| (entry.time.clone(), entry.time.clone()));
      times.1 = entry.time.clone();
    }
    for a in policy.allowances.iter().filter(|a| a.agent != "*") {
      seen
        .entry(a.agent.clone())
        .or_insert_with(|| (self.now(), String::new()));
    }
    let now = self.now_ms();
    Ok(
      seen
        .into_iter()
        .map(|(id, (first, last))| {
          let ago = ms_of(&last).map(|t| now.saturating_sub(t));
          let revoked = Network::ALL.iter().all(|network| {
            policy
              .allowances
              .iter()
              .any(|a| a.agent == id && a.network == *network && a.mode == Mode::Deny)
          });
          Agent {
            name: id.clone(),
            client: client_of(&id),
            status: match ago {
              _ if revoked => "disconnected",
              Some(ms) if ms < 10 * 60_000 => "connected",
              Some(ms) if ms < 24 * 60 * 60_000 => "idle",
              _ => "disconnected",
            },
            transport: "mcp",
            version: None,
            first_seen_at: first,
            last_seen_at: if last.is_empty() { self.now() } else { last },
            revoked,
            id,
          }
        })
        .collect(),
    )
  }

  /// One request as the Agents screen shows it.
  pub(crate) fn ui_request(&self, asked: &[Asked], id: &str) -> AgentRequest {
    let a = asked
      .iter()
      .find(|a| a.request.id == id)
      .expect("asked about it");
    AgentRequest {
      id: a.request.id.clone(),
      agent_id: a.request.agent.clone(),
      plan: Box::new(a.request.plan.clone()),
      note: a
        .request
        .arguments
        .get("note")
        .and_then(|n| n.as_str())
        .map(String::from),
      reason: a.request.reason.clone(),
      state: a.state,
      created_at: a.request.created_at.clone(),
      decided_at: a.decided_at.clone(),
      operation_id: a.operation.as_ref().map(|o| o.id.clone()),
      site: a.site.clone(),
      base: a.base,
      stale: a.stale.clone().filter(|_| a.state == "waiting"),
      redoing: a.redoing.then_some(true),
    }
  }

  /// A publish's or restore's site in the app (when the app has it) and the version its plan builds on.
  pub(crate) async fn site_of(&self, plan: &Plan) -> (Option<String>, Option<u64>) {
    let ni = self.ni();
    let Some((root, parent)) = plan.inscriptions.iter().find_map(|i| {
      let root = i.parent.clone()?;
      (i.op.as_deref() == Some("commit") && !plan.inscriptions.iter().any(|j| j.id == root)).then(
        || {
          let parent = i.body.as_ref()?["parent"].as_str().map(String::from);
          Some((root, parent))
        },
      )?
    }) else {
      return (None, None);
    };
    let site = self.site_entries().ok().and_then(|entries| {
      entries.into_iter().find_map(|entry| {
        let state = ni_core::site::read_state(&entry.path).ok()?;
        (state.root.as_deref() == Some(root.as_str())
          && state.network.as_deref() == Some(plan.network.as_str()))
        .then_some(entry.id)
      })
    });
    let base = match (&parent, ni.network() == plan.network) {
      (None, _) => Some(0),
      (Some(parent), true) => ni.versions(&root).await.ok().and_then(|versions| {
        versions
          .iter()
          .find(|v| v.id == *parent)
          .and_then(|v| v.number)
      }),
      (Some(_), false) => None,
    };
    (site, base)
  }

  /// Marks each waiting request out of date as soon as it is (a coin or parent it spends is gone, or its site has a
  /// newer version than the one it builds on), and up to date again when it is; each change goes to the interface.
  pub async fn check_requests(&self) {
    let ni = self.ni();
    let waiting = self
      .asked
      .lock()
      .await
      .iter()
      .filter(|a| a.state == "waiting" && !a.redoing && a.request.network == ni.network())
      .map(|a| (a.request.id.clone(), a.request.plan.clone(), a.base))
      .collect::<Vec<_>>();
    for (id, plan, base) in waiting {
      // a server that didn't answer says nothing about it
      let Ok(found) = ni.out_of_date(&plan).await else {
        continue;
      };
      let stale = match found {
        None => None,
        Some(OutOfDate::Coins(gone)) => Some(Stale {
          reason: "coins",
          detail: match gone.len() {
            1 => "A coin it spends was spent since, so it can't go through as it is.".into(),
            n => format!("{n} coins it spends were spent since, so it can't go through as it is."),
          },
          head: None,
        }),
        Some(OutOfDate::Head { root, head }) => {
          let number = match &head {
            Some(head) => ni
              .versions(&root)
              .await
              .ok()
              .and_then(|v| v.iter().find(|v| v.id == *head).and_then(|v| v.number)),
            None => None,
          };
          Some(Stale {
            reason: "head",
            detail: match (number, base) {
              (Some(now), Some(base)) => format!(
                "The site is at version {now} now, and this plan was made on version {base}: approving it would \
                 undo what version {now} changed."
              ),
              _ => "The site has a newer version than the one this plan was made on: approving it would undo it."
                .into(),
            },
            head: number,
          })
        }
      };
      let mut asked = self.asked.lock().await;
      let Some(a) = asked
        .iter_mut()
        .find(|a| a.request.id == id && a.request.plan.id == plan.id && a.state == "waiting")
      else {
        continue;
      };
      if a.stale != stale {
        a.stale = stale;
        let request = self.ui_request(&asked, &id);
        drop(asked);
        self.emit(Event::Request { request });
      }
    }
  }

  /// Plans a waiting request again, on what is there now: the agent's tool with its arguments, here, so its new plan
  /// takes the old one's place in the same request (the audit log keeps both plans' txids). Should that fail (its files
  /// are gone, say), the agent is asked to plan it again: its call gets the request back, refused with the reason, and
  /// its new plan comes as a new request in this one's place, which waits `redoing` until then.
  pub async fn redo_request(&self, req: IdRequest) -> Result<AgentRequest> {
    let (request, plans) = {
      let mut asked = self.asked.lock().await;
      let Some(a) = asked.iter_mut().find(|a| a.request.id == req.id) else {
        return Err(match approvals::load(self.ni().store(), &req.id)? {
          Some(_) => {
            AppError::invalid("No agent is waiting on that request: approve or decline it")
          }
          None => AppError::not_found("That request is gone"),
        });
      };
      if a.state != "waiting" {
        return Err(AppError::conflict("That request was already decided"));
      }
      if a.redoing {
        return Err(AppError::conflict("It is being planned again already"));
      }
      a.redoing = true;
      let request = self.ui_request(&asked, &req.id);
      self.emit(Event::Request { request });
      let a = asked
        .iter()
        .find(|a| a.request.id == req.id)
        .expect("found above");
      (a.request.clone(), a.plans.clone())
    };
    let ni = self.ni();
    let planned = match request.network == ni.network() {
      true => plan_tool(&ni, &request.tool, &request.arguments).await,
      false => Err(ni_core::Error::Invalid(format!(
        "That request is for {}: switch to it to plan it again",
        request.network
      ))),
    };
    let mut asked = self.asked.lock().await;
    let Some(a) = asked.iter_mut().find(|a| a.request.id == req.id) else {
      return Err(AppError::not_found("That request is gone"));
    };
    match planned {
      Ok(plan) => {
        let old = std::mem::replace(&mut a.request.plan, plan.clone());
        ni.cancel(&old.id);
        if !plans.contains(&plan.id) {
          a.plans.push(plan.id.clone());
        }
        a.stale = None;
        a.redoing = false;
        if let Some(reason) = reason_now(&ni, &request.agent, &plan) {
          a.request.reason = reason;
        }
        let entry = AuditEntry::about(&request.agent, &request.tool, &plan, Outcome::Replanned)
          .by("user")
          .approval(&request.id)
          .replanned(&old, &plan);
        if let Err(err) = Audit::new(&self.home).append(&entry) {
          eprintln!("the audit log: {err}");
        }
      }
      Err(err) => {
        // the agent plans it again, if it is still waiting for the answer
        let Some(answer) = a.answer.take() else {
          a.redoing = false;
          let request = self.ui_request(&asked, &req.id);
          drop(asked);
          self.emit(Event::Request { request });
          return Err(AppError::invalid(format!(
            "It can't be planned again here ({err}), and the agent isn't waiting for it any more"
          )));
        };
        let _ = answer.send(Approval::Denied {
          reason: format!(
            "Out of date: the user asks you to plan it again on what is there now (its coins or the site's newest \
             version changed; planning it here said: {err})"
          ),
        });
        ni.cancel(&request.plan.id);
      }
    }
    let request = self.ui_request(&asked, &req.id);
    drop(asked);
    self.emit(Event::Request {
      request: request.clone(),
    });
    Ok(request)
  }

  /// Agents' plans for the person: asked through the app's bridge now, and those `noshi mcp` left in
  /// $NI_HOME/approvals while the app wasn't running.
  pub async fn requests(&self) -> Result<Vec<AgentRequest>> {
    let asked = self.asked.lock().await;
    let mut out = asked
      .iter()
      .rev()
      .map(|a| self.ui_request(&asked, &a.request.id))
      .collect::<Vec<_>>();
    for record in approvals::list(self.ni().store())? {
      if out.iter().any(|r| r.id == record.request.id) {
        continue;
      }
      out.push(AgentRequest {
        id: record.request.id.clone(),
        agent_id: record.request.agent.clone(),
        plan: Box::new(record.request.plan.clone()),
        note: record.note.clone(),
        reason: record.request.reason.clone(),
        state: match record.state {
          approvals::State::Pending => "waiting",
          approvals::State::Approved => "approved",
          approvals::State::Denied => "declined",
        },
        created_at: record.request.created_at.clone(),
        decided_at: record.decided_at.clone(),
        operation_id: record.operation.as_ref().map(|o| o.id.clone()),
        site: None,
        base: None,
        stale: None,
        redoing: None,
      });
    }
    Ok(out)
  }

  /// Marks a request decided, answers the agent waiting for it, and tells the interface.
  pub(crate) async fn decide(
    &self,
    id: &str,
    state: &'static str,
    operation: Option<Operation>,
    reason: Option<String>,
  ) {
    let mut asked = self.asked.lock().await;
    let Some(a) = asked.iter_mut().find(|a| a.request.id == id) else {
      return;
    };
    a.state = state;
    a.decided_at = Some(self.now());
    a.reason = reason.clone();
    a.operation = operation.clone();
    if let Some(answer) = a.answer.take() {
      let _ = answer.send(match operation {
        Some(operation) => Approval::Sent(Box::new(operation)),
        None => Approval::Denied {
          reason: reason.unwrap_or_else(|| "The user declined".into()),
        },
      });
    }
    let request = self.ui_request(&asked, id);
    drop(asked);
    self.emit(Event::Request { request });
  }

  /// Approves a request: its plan is confirmed here, as the person, and the agent gets the operation.
  pub async fn approve_request(&self, req: IdRequest) -> Result<Operation> {
    let ni = self.ni();
    let waiting = {
      let asked = self.asked.lock().await;
      asked
        .iter()
        .find(|a| a.request.id == req.id)
        .map(|a| (a.state, a.request.clone(), a.stale.clone(), a.redoing))
    };
    let (request, operation) = match waiting {
      Some(("waiting", _, _, true)) => {
        return Err(AppError::conflict(
          "It is being planned again: approve the new plan once it is in",
        ));
      }
      Some(("waiting", _, Some(stale), _)) => {
        return Err(AppError::conflict(format!(
          "This request is out of date: {} Plan it again (Redo), or decline it.",
          stale.detail
        )));
      }
      Some(("waiting", request, None, _)) => {
        if request.network != ni.network() {
          return Err(AppError::invalid(format!(
            "That request is for {}: switch to it to approve",
            request.network
          )));
        }
        self
          .real_money(&ni, &request.plan, req.passphrase.clone())
          .await?;
        let operation = match ni.confirm(&request.plan).await {
          Ok(operation) => operation,
          Err(err) => {
            // out of date since the last look: marked so, and it can be planned again
            if matches!(err, ni_core::Error::Stale(_)) {
              self.requests_changed();
              self.check_requests().await;
            }
            return Err(err.into());
          }
        };
        (request, operation)
      }
      Some(_) => return Err(AppError::conflict("That request was already decided")),
      None => {
        // one `noshi mcp` left for later, kept with the account's own requests (accounts.rs): planned again here, the
        // same for the same money (ni-agent's replan)
        let store = ni.store_handle();
        let record = approvals::load(store.as_ref(), &req.id)?
          .ok_or_else(|| AppError::not_found("That request is gone"))?;
        if record.state != approvals::State::Pending {
          return Err(AppError::conflict("That request was already decided"));
        }
        let plan = approvals::replan(&ni, &record.request).await?;
        self.real_money(&ni, &plan, req.passphrase.clone()).await?;
        let operation = ni.confirm(&plan).await?;
        let request = record.request.clone();
        approvals::approved(store.as_ref(), record, operation.clone())?;
        (request, operation)
      }
    };
    let entry = AuditEntry::about(&request.agent, "decide", &request.plan, Outcome::Approved)
      .by("user")
      .approval(&request.id)
      .txids(&operation.txids);
    if let Err(err) = Audit::new(&self.home).append(&entry) {
      eprintln!("the audit log: {err}");
    }
    self
      .decide(&request.id, "approved", Some(operation.clone()), None)
      .await;
    let operation = self.ui_operation(operation);
    self.emit(Event::Operation {
      operation: operation.clone(),
    });
    self.emit(Event::Wallet);
    Ok(operation)
  }

  pub async fn decline_request(&self, req: DeclineRequest) -> Result<()> {
    let reason = req
      .reason
      .filter(|r| !r.trim().is_empty())
      .unwrap_or_else(|| "The user declined".into());
    let waiting = self
      .asked
      .lock()
      .await
      .iter()
      .find(|a| a.request.id == req.id)
      .map(|a| (a.state, a.request.plan.id.clone()));
    match waiting {
      Some(("waiting", plan)) => {
        // ni-agent logs the refusal when the agent hears it
        self.ni().cancel(&plan);
        self.decide(&req.id, "declined", None, Some(reason)).await;
        Ok(())
      }
      Some(_) => Err(AppError::conflict("That request was already decided")),
      None => {
        // kept with the account's own requests (accounts.rs)
        let store = self.ni().store_handle();
        let record = approvals::load(store.as_ref(), &req.id)?
          .ok_or_else(|| AppError::not_found("That request is gone"))?;
        let entry = AuditEntry::about(
          &record.request.agent,
          "decide",
          &record.request.plan,
          Outcome::Denied,
        )
        .by("user")
        .approval(&record.request.id)
        .reason(&reason);
        approvals::denied(store.as_ref(), record, Some(reason))?;
        if let Err(err) = Audit::new(&self.home).append(&entry) {
          eprintln!("the audit log: {err}");
        }
        Ok(())
      }
    }
  }

  /// The audit log, newest first: every agent plan, confirm, approval and refusal, and what the person did about an
  /// agent (by "you"). An ask that was decided says the decision.
  pub async fn audit(&self, req: AuditRequest) -> Result<Vec<UiAuditEntry>> {
    let entries = Audit::new(&self.home).read()?;
    // each request's decision, by its id
    let decided = entries
      .iter()
      .filter_map(|e| match (e.decision, e.by.as_deref(), &e.approval) {
        (Outcome::Approved, _, Some(id)) => Some((id.clone(), "approved")),
        (Outcome::Denied, Some("user"), Some(id)) => Some((id.clone(), "declined")),
        _ => None,
      })
      .collect::<HashMap<_, _>>();
    let mut out = entries
      .into_iter()
      .enumerate()
      .filter(|(_, e)| req.agent_id.as_ref().is_none_or(|a| *a == e.agent))
      .map(|(n, e)| {
        let what = e.kind.map_or_else(|| e.tool.clone(), |k| k.to_string());
        let you = e.by.as_deref() == Some("user");
        let outcome = match (e.decision, e.by.as_deref()) {
          (Outcome::NeedsApproval, _) => e
            .approval
            .as_ref()
            .and_then(|id| decided.get(id).copied())
            .unwrap_or("waiting"),
          (Outcome::Confirmed, Some("allowance")) => "auto",
          (Outcome::Confirmed | Outcome::Planned | Outcome::Cancelled, _) => "ok",
          (Outcome::Approved, _) => "approved",
          (Outcome::Denied, Some("user")) => "declined",
          (Outcome::Denied, _) => "refused",
          (Outcome::Failed, _) => "error",
          (Outcome::Changed, _) => "changed",
          (Outcome::Replanned, _) => "replanned",
        };
        UiAuditEntry {
          id: format!("audit_{n}"),
          outcome,
          summary: match (&e.reason, e.decision) {
            (Some(reason), Outcome::Changed) => format!("Allowance {reason}"),
            (Some(reason), _) => format!("{} {what}: {reason}", e.tool),
            (None, _) => format!("{} {what}", e.tool),
          },
          operation_id: (!e.txids.is_empty()).then(|| e.plan.clone()).flatten(),
          by: you.then_some("you"),
          request_id: e.approval.clone(),
          replan: e.replan.clone(),
          tool: match (you, e.decision) {
            (true, Outcome::Approved | Outcome::Denied) => "decide".into(),
            _ => e.tool,
          },
          agent_id: e.agent,
          network: e.network.as_str().into(),
          amount: e.total,
          at: e.time,
        }
      })
      .collect::<Vec<_>>();
    out.reverse();
    // lines written by several processes: newest first by their time
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out.truncate(req.limit.unwrap_or(1000));
    Ok(out)
  }

  /// An agent may no longer confirm anything by itself, on any network.
  pub async fn revoke_agent(&self, req: IdRequest) -> Result<()> {
    if req.id == "*" {
      return Err(AppError::invalid("Revoke agents one by one"));
    }
    let ni = self.ni();
    let mut policy = ni.policy()?;
    policy.allowances.retain(|a| a.agent != req.id);
    for network in Network::ALL {
      policy.allowances.push(allowance::Allowance {
        agent: req.id.clone(),
        network,
        mode: Mode::Deny,
        daily_budget: None,
        kinds: None,
      });
      let entry = AuditEntry::about_agent(&req.id, network, "allowance", Outcome::Changed)
        .by("user")
        .reason(format!("on {network}: revoked, no spending"));
      if let Err(err) = Audit::new(&self.home).append(&entry) {
        eprintln!("the audit log: {err}");
      }
    }
    ni.set_policy(&policy)?;
    Ok(())
  }
}

/// An RFC 3339 time (as ni-core writes them, UTC) in milliseconds.
pub fn ms_of(time: &str) -> Option<u64> {
  let (date, rest) = time.split_once('T')?;
  let mut d = date.split('-').map(|p| p.parse::<i64>().ok());
  let (y, m, day) = (d.next()??, d.next()??, d.next()??);
  let clock = rest.trim_end_matches('Z');
  let (hms, frac) = clock.split_once('.').unwrap_or((clock, "0"));
  let mut t = hms.split(':').map(|p| p.parse::<i64>().ok());
  let (h, min, sec) = (t.next()??, t.next()??, t.next()??);
  // days from the civil date (Howard Hinnant's algorithm)
  let y = if m <= 2 { y - 1 } else { y };
  let era = y.div_euclid(400);
  let yoe = y - era * 400;
  let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
  let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  let days = era * 146_097 + doe - 719_468;
  let ms = format!("{frac:0<3}")[..3].parse::<i64>().ok()?;
  u64::try_from(((days * 24 + h) * 60 + min) * 60_000 + sec * 1000 + ms).ok()
}

/// What an allowance with no list of kinds lets an agent do by itself (ni-core's PlanKind::by_default).
fn default_actions() -> Vec<PlanKind> {
  PlanKind::ALL
    .into_iter()
    .filter(|kind| kind.by_default())
    .collect()
}

/// Why a request waits, by the agent's allowance now.
fn reason_now(ni: &Ni, agent: &str, plan: &Plan) -> Option<String> {
  Some(match ni.evaluate(agent, plan).ok()? {
    Decision::Allow => format!(
      "Within {agent}'s allowance on {} now: approve it here, or it confirms by itself when it asks again",
      plan.network
    ),
    Decision::NeedsApproval { reason } | Decision::Deny { reason } => reason,
  })
}

/// What an agent's id says about its client (the id is what `noshi mcp --agent` was given).
fn client_of(id: &str) -> &'static str {
  let id = id.to_lowercase();
  if id.contains("claude-code") || id.contains("claude code") {
    "claude-code"
  } else if id.contains("claude") {
    "claude-desktop"
  } else if id.contains("cursor") {
    "cursor"
  } else {
    "other"
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn times() {
    assert_eq!(ms_of("1970-01-01T00:00:00Z"), Some(0));
    assert_eq!(ms_of("2026-10-31T10:11:07.123Z"), Some(1_793_441_467_123));
    assert_eq!(
      ni_core::store::iso_time(ms_of("2026-02-28T23:59:59.5Z").unwrap()),
      "2026-02-28T23:59:59.500Z"
    );
    assert_eq!(ms_of("yesterday"), None);
  }
}
