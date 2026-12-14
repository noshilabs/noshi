// Activity: ni-core's journal of operations (ours and the `ni` CLI's), the plan each was confirmed from, and the
// states the app saw each one pass through. An operation's `site` is the app's site id where the app knows the root.
// An etching waits committed until its commit is 5 blocks deep (ni-core's etch.rs, as `noshi activity` shows it):
// its detail says where the commit is and the block its reveal goes out at, and its name is the rune it etches.

use {
  crate::{
    desktop::Desktop,
    error::{AppError, Result},
    shapes::{EtchWait, Event, IdRequest, LimitRequest, OperationDetail, OperationStep},
  },
  ni_core::{
    chain::Place,
    etch::{MATURE, RUNE},
    journal::{entries, load_operation},
    plan::{OpState, Operation, Plan, PlanKind},
  },
  std::collections::HashMap,
};

const STEPS: &str = "steps.json";

/// An operation in a few words, for search.
pub fn title(op: &Operation) -> String {
  let what = op.name.as_deref().or(op.site.as_deref()).unwrap_or("");
  match op.kind {
    PlanKind::NameClaim => format!("Claim {what}"),
    PlanKind::NameSet => format!("Update {what}"),
    PlanKind::NameTransfer => format!("Transfer {what}"),
    PlanKind::SitePublish => "Publish a site".into(),
    PlanKind::SiteRestore => "Restore a version".into(),
    PlanKind::RingCreate => "Create a webring".into(),
    PlanKind::RingUpdate => "Update a webring".into(),
    PlanKind::GuestbookSign => match what {
      "" => "Sign a guestbook".into(),
      what => format!("Sign {what}'s guestbook"),
    },
    PlanKind::GuestbookRules => match what {
      "" => "Set a guestbook's rules".into(),
      what => format!("Set {what}'s guestbook rules"),
    },
    PlanKind::Inscribe => "Inscribe".into(),
    PlanKind::Send => "Send".into(),
    PlanKind::Transfer => "Transfer an inscription".into(),
    PlanKind::Recover => "Recover coins".into(),
    PlanKind::RuneMint => "Mint a rune".into(),
    PlanKind::RuneSend => "Send runes".into(),
    PlanKind::RuneEtch => match what {
      "" => "Etch a rune".into(),
      what => format!("Etch {what}"),
    },
    PlanKind::MarketBuy => "Buy on the Market".into(),
    PlanKind::MarketList => "Sell on the Market".into(),
    PlanKind::MarketStop => "Stop a sale".into(),
    PlanKind::Split => "Split a coin".into(),
    PlanKind::MessageSign => "Sign a message".into(),
  }
}

fn state_word(state: OpState) -> String {
  serde_json::to_value(state)
    .ok()
    .and_then(|v| v.as_str().map(String::from))
    .unwrap_or_default()
}

impl Desktop {
  /// An operation as the interface reads it: `site` is the app's id for the site, when it has the root.
  pub(crate) fn ui_operation(&self, mut operation: Operation) -> Operation {
    if let Some(root) = &operation.site
      && let Ok(sites) = self.site_entries()
    {
      for entry in sites {
        let Ok(state) = ni_core::site::read_state(&entry.path) else {
          continue;
        };
        if state.root.as_deref() == Some(root.as_str()) {
          operation.site = Some(entry.id);
          break;
        }
      }
    }
    // an etching by its rune, as the journal keeps it (ni-core names the operations of names only)
    if operation.kind == PlanKind::RuneEtch
      && operation.name.is_none()
      && let Ok(journal) = entries(self.ni().store())
    {
      operation.name = journal
        .iter()
        .find(|entry| entry.operation().unwrap_or(&entry.id) == operation.id)
        .and_then(|entry| entry.extra.get(RUNE))
        .and_then(serde_json::Value::as_str)
        .map(String::from);
    }
    operation
  }

  /// Keeps a state an operation reached, with the height it was seen at.
  pub(crate) fn record_step(&self, operation: &Operation, height: Option<u32>) {
    let mut all = self
      .read_app::<HashMap<String, Vec<OperationStep>>>(STEPS)
      .ok()
      .flatten()
      .unwrap_or_default();
    let steps = all.entry(operation.id.clone()).or_default();
    let state = state_word(operation.state);
    if steps.last().is_some_and(|s| s.state == state) {
      return;
    }
    steps.push(OperationStep {
      state,
      at: operation.updated_at.clone(),
      height,
      note: operation.error.clone(),
    });
    let _ = self.write_app(STEPS, &all);
  }

  /// Every operation on this network, newest first.
  pub async fn operations(&self, req: LimitRequest) -> Result<Vec<Operation>> {
    let mut ops = self.ni().operations()?;
    ops.reverse();
    ops.truncate(req.limit.unwrap_or(500));
    Ok(ops.into_iter().map(|op| self.ui_operation(op)).collect())
  }

  pub async fn operation(&self, req: IdRequest) -> Result<OperationDetail> {
    let ni = self.ni();
    let operation = ni
      .operations()?
      .into_iter()
      .find(|o| o.id == req.id)
      .ok_or_else(|| AppError::not_found("There is no such operation"))?;
    let plan = self
      .saved_plan(&operation.id)
      .and_then(|value| serde_json::from_value::<Plan>(value).ok());
    let mut steps = self
      .read_app::<HashMap<String, Vec<OperationStep>>>(STEPS)?
      .unwrap_or_default()
      .remove(&operation.id)
      .unwrap_or_default();
    if steps.is_empty() {
      // an operation the app didn't see happen (the CLI's): when it started, and where it is now
      steps.push(OperationStep {
        state: "signed".into(),
        at: operation.created_at.clone(),
        height: None,
        note: None,
      });
      if operation.state != OpState::Signed {
        steps.push(OperationStep {
          state: state_word(operation.state),
          at: operation.updated_at.clone(),
          height: None,
          note: operation.error.clone(),
        });
      }
    }
    let agent = load_operation(self.ni().store(), &operation.id)
      .ok()
      .flatten()
      .and_then(|record| record.agent);
    let etch = match (operation.kind, operation.state, operation.txids.first()) {
      (PlanKind::RuneEtch, OpState::Committed, Some(commit)) => {
        let commit_height = match ni.chain().place(commit).await {
          Ok(Place::Block(height)) => Some(height),
          _ => None,
        };
        Some(EtchWait {
          commit_height,
          // confirmations count the commit's own block: 5 deep at its height + 4
          reveal_at: commit_height.map(|height| height + MATURE - 1),
        })
      }
      _ => None,
    };
    Ok(OperationDetail {
      operation: self.ui_operation(operation),
      plan,
      steps,
      agent_id: agent,
      etch,
    })
  }

  /// Sends a stuck operation's next transaction again (the journal keeps it signed), then follows it.
  pub async fn resume_operation(&self, req: IdRequest) -> Result<Operation> {
    let ni = self.ni();
    let _ = ni.rebroadcast().await;
    let operation = ni.advance(&req.id).await?;
    let tip = self
      .state
      .lock()
      .expect("not poisoned")
      .tip
      .clone()
      .map(|(h, _)| h);
    self.record_step(&operation, tip);
    let operation = self.ui_operation(operation);
    self.emit(Event::Operation {
      operation: operation.clone(),
    });
    Ok(operation)
  }
}
