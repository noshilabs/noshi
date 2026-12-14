// noshi activity: the journal (docs/APP.md, Activity). Every confirmed plan is an operation, followed from what the
// chain says: signed → committed (a name's commit, its reveal after a block) → revealed → confirmed → final, or
// failed, or stuck (its commit's coins come back with `noshi wallet recover`). The `ni` CLI's own journal entries show
// too, and a claim it left half-done is taken over. A plan whose steps go out over several blocks (a big site's
// batches) stays signed until the last is out; stopped part way, resume sends the rest from the journal. A rune
// etching stays committed while its commit matures; abandon gives it up then, as ord's pending etchings can be, and
// its commit's coins come back (a recover plan).

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail},
    spend::{self, Spent},
  },
  ni_core::plan::{OpState, Operation, PlanKind},
  serde_json::{Map, Value, json},
  std::time::Duration,
};

fn line(ctx: &Ctx, operation: &Operation) -> String {
  let state = serde_json::to_value(operation.state)
    .ok()
    .and_then(|v| v.as_str().map(String::from))
    .unwrap_or_default();
  let about = operation
    .name
    .clone()
    .or_else(|| operation.site.clone())
    .unwrap_or_default();
  format!(
    "{:<10} {:<13} {}  {}{}",
    ctx.style.state(&state),
    operation.kind.as_str(),
    operation.id,
    &operation.created_at[..operation.created_at.len().min(16)],
    if about.is_empty() {
      String::new()
    } else {
      format!("  {about}")
    }
  )
}

fn details(ctx: &Ctx, operation: &Operation) -> Vec<String> {
  let mut lines = vec![line(ctx, operation)];
  for txid in &operation.txids {
    lines.push(format!("  tx        {txid}"));
  }
  if let Some(final_height) = operation.final_height {
    lines.push(format!("  final at  block {final_height}"));
  }
  if let Some(error) = &operation.error {
    lines.push(format!("  error     {error}"));
  }
  if operation.state == OpState::Signed && !operation.txids.is_empty() {
    lines.push(format!(
      "  waiting   part of it is out, and the rest is signed and journaled: `{} activity resume {}` sends it, \
       and nothing is paid twice",
      crate::named::invoked(),
      operation.id
    ));
  }
  if operation.kind == PlanKind::RuneEtch {
    let binary = crate::named::invoked();
    match operation.state {
      OpState::Committed => lines.push(format!(
        "  waiting   its reveal goes once the commit is 5 blocks deep: `{binary} activity resume {id}` sends it \
         then; `{binary} activity abandon {id}` gives it up and brings the commit's coins back",
        id = operation.id
      )),
      OpState::Stuck => lines.push(format!(
        "  give up   `{binary} activity abandon {}` brings its commit's coins back",
        operation.id
      )),
      _ => {}
    }
  }
  lines.push(format!("  updated   {}", operation.updated_at));
  lines
}

pub fn list(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let operations = ni.operations()?;
  let mut lines = operations.iter().map(|o| line(ctx, o)).collect::<Vec<_>>();
  if lines.is_empty() {
    lines.push("Nothing yet.".into());
  }
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "operations": operations }),
  ))
}

pub fn show(ctx: &Ctx, id: &str) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let operation = ni
    .operation(id)?
    .ok_or_else(|| Fail::new(format!("No operation {id} (noshi activity lists them)")))?;
  Ok(Done::new(
    details(ctx, &operation),
    serde_json::to_value(&operation).expect("JSON"),
  ))
}

pub async fn advance(ctx: &Ctx, id: Option<&str>) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  match id {
    Some(id) => {
      let operation = ni.advance(id).await?;
      Ok(Done::new(
        details(ctx, &operation),
        serde_json::to_value(&operation).expect("JSON"),
      ))
    }
    None => {
      let operations = ni.advance_all().await?;
      let mut lines = operations
        .iter()
        .filter(|o| !o.state.is_done())
        .map(|o| line(ctx, o))
        .collect::<Vec<_>>();
      if lines.is_empty() {
        lines.push("Everything is final.".into());
      }
      Ok(Done::new(
        lines,
        json!({ "network": ni.network(), "operations": operations }),
      ))
    }
  }
}

/// Follows an operation until it is final, failed or stuck (a name's reveal goes out on the way).
pub async fn resume(ctx: &Ctx, id: &str) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let mut last = None;
  let mut sent = None;
  loop {
    let operation = match ni.advance(id).await {
      Ok(operation) => operation,
      // a server that didn't answer: asked again on the next round
      Err(
        ni_core::Error::Unreachable { .. }
        | ni_core::Error::Http { .. }
        | ni_core::Error::BadReply { .. },
      ) if last.is_some() => {
        tokio::time::sleep(Duration::from_secs(5)).await;
        continue;
      }
      Err(err) => return Err(err.into()),
    };
    if last != Some(operation.state) && !ctx.json {
      eprintln!("{}", line(ctx, &operation));
    }
    // a plan going out over several blocks: how far it is
    if operation.state == OpState::Signed
      && sent != Some(operation.txids.len())
      && !operation.txids.is_empty()
      && !ctx.json
    {
      eprintln!("  sent      {} transactions", operation.txids.len());
    }
    last = Some(operation.state);
    sent = Some(operation.txids.len());
    if matches!(
      operation.state,
      OpState::Final | OpState::Failed | OpState::Stuck
    ) {
      return Ok(Done::new(
        details(ctx, &operation),
        serde_json::to_value(&operation).expect("JSON"),
      ));
    }
    tokio::time::sleep(Duration::from_secs(5)).await;
  }
}

/// Gives up a rune etching whose commit is maturing (ni-core's plan_abandon_etch): its commit's coins come back by
/// the recovery leaf, shown and confirmed like any spend, and the etching's operation says it was given up.
pub async fn abandon(ctx: &Ctx, what: &str, spend: &Spend) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_abandon_etch(what, &options).await?;
  let tx = &plan.txs[0];
  let commit = tx
    .inputs
    .first()
    .map(|input| input.outpoint.clone())
    .unwrap_or_default();
  let etching = commit.split(':').next().unwrap_or_default().to_string();
  let mut json = Map::new();
  json.insert("etching".into(), etching.clone().into());
  json.insert("commit".into(), commit.into());
  json.insert(
    "amount".into(),
    tx.outputs.iter().map(|o| o.value).sum::<u64>().into(),
  );
  json.insert("fee".into(), tx.fee.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Given up: {}", plan.id),
        format!(
          "  The commit's coins come back once it is mined; the etching ({etching}) never reveals, so its rune \
           was never etched by it."
        ),
      ],
      Value::Object(json),
    )),
  }
}

pub async fn rebroadcast(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let resent = ni.rebroadcast().await?;
  let mut lines = resent
    .iter()
    .map(|txid| format!("Sent the reveal again: {txid}"))
    .collect::<Vec<_>>();
  if lines.is_empty() {
    lines.push("No reveal to send again.".into());
  }
  Ok(Done::new(lines, json!({ "resent": resent })))
}
