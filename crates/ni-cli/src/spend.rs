// One way to spend (docs/APP.md): the plan first, then --yes (or a "y" at a terminal), then the passphrase, then the
// confirm. --dry-run only shows the plan; without --yes and without a person, ni stops with exit code 2 and the plan's
// summary, for an agent to show the user before it runs the command again with --yes.

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail, plan_lines},
  },
  ni_core::{
    ni::{Ni, Options},
    plan::{OpState, Operation, Plan},
  },
  serde_json::{Map, Value},
  std::time::Duration,
};

/// The Details a spend takes.
pub fn options(spend: &Spend) -> Result<Options, Fail> {
  let fee_rate = match &spend.fee_rate {
    None => None,
    Some(text) => Some(
      text
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|rate| rate.is_finite() && (1.0..=1000.0).contains(rate))
        .ok_or_else(|| Fail::new("--fee-rate must be 1 to 1000 litoshis/vB"))?,
    ),
  };
  Ok(Options {
    fee_rate,
    postage: spend.postage,
    coins: (!spend.coins.is_empty()).then(|| spend.coins.clone()),
    destination: spend.destination.clone(),
    tip: spend.tip,
  })
}

/// A wallet that can't plan while it is locked (a keystore the JavaScript ni wrote, without public keys yet) is
/// unlocked first, as that ni does; the unlock adds them, so the next plan needs no passphrase. --max-fee raises the
/// most fee one transaction, or the plan's together, may pay, for this spend.
pub fn ready(ctx: &Ctx, ni: &Ni, spend: &Spend) -> Result<(), Fail> {
  if let Some(max) = &spend.max_fee {
    let max = ni_core::plan::parse_ltc(max)
      .ok()
      .filter(|lit| *lit > 0)
      .ok_or_else(|| Fail::new("--max-fee is an amount of LTC above 0, like 0.5"))?;
    ni.allow_fee(max);
  }
  if ni.is_locked()
    && ni.has_wallet()?
    && ni_core::keystore::watch_keystore(ni.store(), ni.network())?.is_none()
  {
    let passphrase = ctx.passphrase(spend.passphrase_stdin)?;
    ni.unlock(&passphrase)?;
  }
  Ok(())
}

/// What happened to a plan.
pub enum Spent {
  /// --dry-run: the plan, shown
  Shown(Done),
  Sent(Operation),
}

/// Shows a plan, gets the go-ahead and sends it. `json` is the command's --json fields for the plan.
pub async fn go(
  ctx: &Ctx,
  ni: &Ni,
  plan: &Plan,
  spend: &Spend,
  json: Map<String, Value>,
) -> Result<Spent, Fail> {
  // past the absurd-fee guards: refused before anything is asked (the confirm checks again)
  if let Err(err) = ni.check_fees(plan) {
    ni.cancel(&plan.id);
    return Err(err.into());
  }
  let warnings = ni.fee_warnings(plan).await;
  let mut lines = plan_lines(plan, spend.details, ctx.style);
  lines.extend(
    warnings
      .iter()
      .map(|warning| format!("  warning   {warning}")),
  );
  let mut json = json;
  if !warnings.is_empty() {
    json.insert("warnings".into(), warnings.clone().into());
  }
  if spend.dry_run {
    let mut shown = Map::new();
    shown.insert("dryRun".into(), true.into());
    shown.insert("summary".into(), plan.summary.clone().into());
    shown.extend(json);
    return Ok(Spent::Shown(Done::new(lines, Value::Object(shown))));
  }
  if !ctx.json {
    for line in &lines {
      println!("{line}");
    }
  }
  if !spend.yes {
    if ctx.interactive && !ctx.json {
      if !ctx.ask("Go ahead? [y/N] ") {
        return Err(Fail::new("Cancelled; nothing was sent").code("cancelled"));
      }
    } else {
      let mut fail = Fail::new(
        "Not sent: show this to the user, and run the command again with --yes if they agree",
      )
      .code("not-sent");
      fail.exit = 2;
      fail
        .details
        .insert("summary".into(), plan.summary.clone().into());
      return Err(fail);
    }
  }
  if ni.is_locked() {
    let passphrase = ctx.passphrase(spend.passphrase_stdin)?;
    ni.unlock(&passphrase)?;
  }
  let operation = ni.confirm(plan).await?;
  Ok(Spent::Sent(
    follow(ctx, ni, operation, plan.txs.len()).await?,
  ))
}

/// A plan whose steps go out over several blocks (a big site's batches, each waiting for room in the chain of
/// unconfirmed transactions a node takes): followed until every transaction is out, saying how far it is. Stopped
/// there (Ctrl-C, a closed terminal), `noshi activity resume <id>` goes on from the journal, and nothing is paid twice.
pub async fn follow(
  ctx: &Ctx,
  ni: &Ni,
  mut operation: Operation,
  total: usize,
) -> Result<Operation, Fail> {
  let mut said = None;
  while operation.state == OpState::Signed && !operation.txids.is_empty() {
    if said != Some(operation.txids.len()) && !ctx.json {
      eprintln!(
        "  sent      {} of {total} transactions; the next go out once a block makes room for them (stopped here, \
         `{} activity resume {}` goes on)",
        operation.txids.len(),
        crate::named::invoked(),
        operation.id
      );
      said = Some(operation.txids.len());
    }
    tokio::time::sleep(Duration::from_secs(5)).await;
    operation = match ni.advance(&operation.id).await {
      Ok(operation) => operation,
      // a server that didn't answer: asked again on the next round
      Err(
        ni_core::Error::Unreachable { .. }
        | ni_core::Error::Http { .. }
        | ni_core::Error::BadReply { .. },
      ) => operation,
      Err(err) => return Err(err.into()),
    };
  }
  if matches!(operation.state, OpState::Stuck | OpState::Failed) {
    return Err(
      Fail::new(
        operation
          .error
          .clone()
          .unwrap_or_else(|| "It stopped part way".into()),
      )
      .code("stuck"),
    );
  }
  Ok(operation)
}
