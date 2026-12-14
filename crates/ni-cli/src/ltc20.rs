// LTC-20 from the command line (ni-core's ltc20.rs): what the wallet holds, and deploy, mint and transfer messages,
// each checked against the index's rules and the mirror's count before its plan is shown. A transfer is two steps:
// `noshi ltc20 transfer` inscribes it at the address that holds the balance, then `noshi ltc20 send` moves that
// inscription to the recipient (a transfer plan whose input 0 is the transfer's output), once the mirror counts it
// waiting there; `noshi ltc20 balance` lists the transfers waiting. Several amounts inscribe several transfers at once
// (one reveal, each on its own output, as UniSat inscribes them and ord batches), each sent on by itself.

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail, escaped},
    spend::{self, Spent},
  },
  ni_core::{ltc20::Ltc20, names, plan::grouped},
  serde_json::{Map, Value, json},
};

/// What the wallet's inscription address holds of each LTC-20 token.
pub async fn balance(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let address = ni.inscription_address()?;
  let held = ni
    .chain()
    .ni()?
    .ltc20_balances(&address)
    .await?
    .ok_or_else(|| Fail::new(format!("{} doesn't count LTC-20", ni.network())))?;
  let mut lines = vec![format!("LTC-20 at {address}")];
  if held.is_empty() {
    lines.push("  none yet".into());
  }
  for token in &held {
    lines.push(format!(
      "  {:<6} {} available, {} in transfers not sent yet",
      token.tick, token.available, token.transferable
    ));
  }
  // each transfer inscribed and not sent: what step 2 sends
  let waiting = ni.ltc20_transfers(Some(&address)).await?;
  if !waiting.is_empty() {
    lines.push(String::new());
    lines.push(format!(
      "Transfers waiting to be sent ({} ltc20 send <id> <address>)",
      names::BINARY
    ));
  }
  for transfer in &waiting {
    lines.push(format!(
      "  {:<6} {:>14}  #{:<8} {}",
      escaped(&transfer.tick),
      grouped(&transfer.amount),
      transfer.number,
      transfer.inscription
    ));
  }
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "address": address, "tokens": held, "transfers": waiting }),
  ))
}

/// Plans, shows and sends one message.
pub async fn message(ctx: &Ctx, message: Ltc20, spend: &Spend) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_ltc20(&message, &options).await?;
  let id = plan
    .inscriptions
    .first()
    .map(|inscription| inscription.id.clone())
    .unwrap_or_default();
  let mut json = Map::new();
  json.insert(
    "message".into(),
    serde_json::to_value(&message).expect("JSON"),
  );
  json.insert("inscription".into(), id.clone().into());
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let tick = message.tick();
      let mut lines = vec![format!("Inscribed the {} of {tick}: {id}", message.op())];
      lines.push(match &message {
        Ltc20::Deploy { .. } => {
          "  It is the token's once it is in a block, unless someone deployed the tick first."
            .into()
        }
        Ltc20::Mint { .. } => "  Counted once it is in a block, while the supply lasts.".into(),
        Ltc20::Transfer { .. } => {
          format!("  Once it is in a block, send it: noshi ltc20 send {id} <address>")
        }
      });
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

/// Several transfers of one token inscribed at once: one commit and one reveal, each transfer on its own output at
/// the address holding the balance, each sent on by itself afterwards (`noshi ltc20 send`).
pub async fn transfer_batch(
  ctx: &Ctx,
  tick: &str,
  amounts: &[String],
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_ltc20_transfer_batch(tick, amounts, &options)
    .await?;
  let ids = plan
    .inscriptions
    .iter()
    .map(|inscription| inscription.id.clone())
    .collect::<Vec<_>>();
  let mut json = Map::new();
  json.insert("tick".into(), tick.to_lowercase().into());
  json.insert(
    "transfers".into(),
    ids
      .iter()
      .zip(amounts)
      .map(|(id, amount)| json!({ "inscription": id, "amount": amount }))
      .collect::<Vec<_>>()
      .into(),
  );
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let mut lines = vec![format!(
        "Inscribed {} transfers of {}:",
        ids.len(),
        tick.to_lowercase()
      )];
      for (id, amount) in ids.iter().zip(amounts) {
        lines.push(format!("  {:>14}  {id}", grouped(amount)));
      }
      lines.push(format!(
        "  Once they are in a block, send each: {} ltc20 send <id> <address>",
        names::BINARY
      ));
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

/// The same mint inscribed several times at once (UniSat's repeat mint): one commit and one reveal, each mint on its
/// own output at the address the index credits.
pub async fn mint_repeat(
  ctx: &Ctx,
  tick: &str,
  amount: &str,
  times: usize,
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_ltc20_mint_repeat(tick, amount, times, &options)
    .await?;
  let ids = plan
    .inscriptions
    .iter()
    .map(|inscription| inscription.id.clone())
    .collect::<Vec<_>>();
  let mut json = Map::new();
  json.insert("tick".into(), tick.to_lowercase().into());
  json.insert("amount".into(), amount.trim().into());
  json.insert("repeat".into(), times.into());
  json.insert("inscriptions".into(), ids.clone().into());
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let mut lines = vec![format!(
        "Inscribed {} mints of {} {}:",
        ids.len(),
        grouped(amount.trim()),
        tick.to_lowercase()
      )];
      for id in &ids {
        lines.push(format!("  {id}"));
      }
      lines.push("  Counted once they are in a block, while the supply lasts.".into());
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

/// The second step of a transfer: the transfer inscription, sent to the recipient, once the mirror says it carries
/// a transfer that is waiting (one the index didn't count, or one sent already, moves nothing).
pub async fn send(ctx: &Ctx, inscription: &str, to: &str, spend: &Spend) -> Result<Done, Fail> {
  if !ni_protocol::is_inscription_id(inscription) {
    return Err(Fail::new(format!(
      "\"{inscription}\" is not an inscription id: give the transfer's, from {} ltc20 transfer",
      ni_core::names::BINARY
    )));
  }
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let waiting = ni.ltc20_waiting(inscription).await?;
  let plan = ni.plan_ltc20_send(inscription, to, &options).await?;
  let mut json = Map::new();
  json.insert("inscription".into(), inscription.into());
  json.insert("to".into(), to.into());
  json.insert(
    "transfer".into(),
    serde_json::to_value(&waiting).expect("JSON"),
  );
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let what = waiting.map_or_else(
        || "the transfer".to_string(),
        |waiting| format!("{} {}", waiting.amount, waiting.tick),
      );
      Ok(Done::new(
        vec![
          format!("Sent: {}", plan.id),
          format!("  {what} lands with {to} once it is mined."),
        ],
        Value::Object(json),
      ))
    }
  }
}
