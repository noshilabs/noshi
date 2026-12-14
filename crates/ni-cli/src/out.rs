// What ni prints: lines for people (color only at a terminal, and never with NO_COLOR), or with --json one JSON
// object, as the JavaScript `ni` prints them. An error is `ni: <message>` on stderr (and `{ "error", "code" }` on
// stdout with --json); exit 1, or 2 for a plan that waits for --yes.

use {
  ni_core::plan::{
    Fees, InputKind, OutputKind, Plan, PlanKind, format_blocks, format_bytes, format_lit,
    format_ltc,
  },
  serde_json::{Map, Value},
  std::{io::IsTerminal, process::ExitCode},
};

/// A command's result: lines for people, JSON for --json.
pub struct Done {
  pub lines: Vec<String>,
  pub json: Value,
}

impl Done {
  pub fn new(lines: Vec<String>, json: Value) -> Self {
    Self { lines, json }
  }
}

/// A command that didn't work: what to say, ni-core's code for it, the exit code, and fields for --json.
#[derive(Debug)]
pub struct Fail {
  pub message: String,
  pub code: &'static str,
  pub exit: u8,
  pub details: Map<String, Value>,
}

impl Fail {
  pub fn new(message: impl Into<String>) -> Self {
    Self {
      message: message.into(),
      code: "invalid",
      exit: 1,
      details: Map::new(),
    }
  }

  pub fn code(mut self, code: &'static str) -> Self {
    self.code = code;
    self
  }
}

impl From<ni_core::Error> for Fail {
  fn from(err: ni_core::Error) -> Self {
    let message = match &err {
      ni_core::Error::NoWallet => {
        "No wallet yet: run `noshi wallet create` or `noshi wallet import`".into()
      }
      _ => err.to_string(),
    };
    Self {
      message,
      code: err.code(),
      exit: 1,
      details: Map::new(),
    }
  }
}

/// Prints a result and gives the exit code.
pub fn finish(json: bool, result: Result<Done, Fail>) -> ExitCode {
  match result {
    Ok(done) => {
      if json {
        if !done.json.is_null() {
          println!("{}", pretty(&done.json));
        }
      } else {
        for line in &done.lines {
          println!("{line}");
        }
      }
      ExitCode::SUCCESS
    }
    Err(fail) => {
      if json {
        let mut value = Map::new();
        value.insert("error".into(), fail.message.clone().into());
        value.insert("code".into(), fail.code.into());
        value.extend(fail.details.clone());
        println!("{}", pretty(&Value::Object(value)));
      }
      eprintln!("{}: {}", crate::named::invoked(), fail.message);
      ExitCode::from(fail.exit)
    }
  }
}

/// JSON as JSON.stringify(value, null, 2) writes it.
pub fn pretty(value: &Value) -> String {
  serde_json::to_string_pretty(value).expect("JSON values serialize")
}

/// Text from a server or the chain as a terminal may show it: control characters (escape sequences among them) and
/// the bidirectional controls written out as `\u{…}`, so a line can't move the cursor, clear the screen or turn
/// around.
pub fn escaped(text: &str) -> String {
  text
    .chars()
    .map(|c| {
      if c.is_control() || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') {
        c.escape_unicode().to_string()
      } else {
        c.to_string()
      }
    })
    .collect()
}

/// ANSI styles, only at a terminal and without NO_COLOR.
#[derive(Clone, Copy, Debug)]
pub struct Style {
  pub on: bool,
}

impl Style {
  pub fn detect() -> Self {
    let no_color = std::env::var_os("NO_COLOR").is_some_and(|v| !v.is_empty());
    Self {
      on: !no_color && std::io::stdout().is_terminal(),
    }
  }

  fn paint(&self, code: &str, text: &str) -> String {
    if self.on {
      format!("\x1b[{code}m{text}\x1b[0m")
    } else {
      text.to_string()
    }
  }

  pub fn bold(&self, text: &str) -> String {
    self.paint("1", text)
  }

  pub fn dim(&self, text: &str) -> String {
    self.paint("2", text)
  }

  pub fn green(&self, text: &str) -> String {
    self.paint("32", text)
  }

  pub fn amber(&self, text: &str) -> String {
    self.paint("33", text)
  }

  pub fn red(&self, text: &str) -> String {
    self.paint("31", text)
  }

  /// An operation's state in its color: green final, amber on its way, red failed or stuck.
  pub fn state(&self, state: &str) -> String {
    match state {
      "final" | "confirmed" => self.green(state),
      "failed" | "stuck" => self.red(state),
      _ => self.amber(state),
    }
  }
}

/// The cost lines of a plan's summary, which the readable plan says in LTC instead.
fn is_cost_line(line: &str) -> bool {
  ["  fees ", "  fee ", "  postage ", "  tip ", "  total "]
    .iter()
    .any(|prefix| line.starts_with(prefix))
}

fn ltc(lit: u64) -> String {
  format!("{} LTC", format_ltc(lit))
}

/// A tip's own words, when the plan has one: LTC, litoshis and about how many US dollars when a price is known.
fn tip(fees: &Fees) -> Option<String> {
  (fees.tip > 0).then(|| {
    format!(
      "your tip {} ({} litoshis{})",
      format_ltc(fees.tip),
      format_lit(fees.tip),
      fees
        .tip_usd
        .map(|usd| format!(", about ${usd:.2}"))
        .unwrap_or_default()
    )
  })
}

/// What a plan costs, in LTC.
fn cost(kind: PlanKind, fees: &Fees) -> String {
  match kind {
    PlanKind::Send => format!(
      "{} ({} to the recipient, network fee {})",
      ltc(fees.total),
      format_ltc(fees.payment),
      format_ltc(fees.network)
    ),
    PlanKind::NameTransfer | PlanKind::Transfer | PlanKind::Recover => {
      format!("network fee {}", ltc(fees.network))
    }
    // every coin a split makes stays the wallet's
    PlanKind::Split => format!("network fee {}; the coins stay yours", ltc(fees.network)),
    PlanKind::MessageSign => "nothing: no transaction, only a signature".into(),
    // a thing or a lot bought out of its sale box also gets back what its move took out of its coin
    PlanKind::MarketBuy if fees.postage > 0 => format!(
      "{} ({} the price, network fee {}, the Market's, {} back into the coin bought)",
      ltc(fees.total),
      format_ltc(fees.payment),
      format_ltc(fees.network),
      format_ltc(fees.postage)
    ),
    PlanKind::MarketBuy => format!(
      "{} ({} the price, network fee {}, the Market's)",
      ltc(fees.total),
      format_ltc(fees.payment),
      format_ltc(fees.network)
    ),
    // nothing leaves the wallet's money now: a sale's move pays its fee out of the thing's own coin when it sells
    PlanKind::MarketList if fees.network > 0 => format!(
      "nothing now (the move's network fee, {}, comes out of the thing's own coin when it sells)",
      ltc(fees.network)
    ),
    // an LTC-20 listing is a signature alone: the buyer pays the network
    PlanKind::MarketList => "nothing now".into(),
    // an LTC-20 listing ended, or a thing brought home from its sale box: the fee out of the thing's own coin
    PlanKind::MarketStop if fees.network > 0 => format!(
      "network fee {}, out of the thing's own coin; nothing else of yours",
      ltc(fees.network)
    ),
    PlanKind::MarketStop => "nothing: no transaction".into(),
    PlanKind::RuneEtch => {
      let mut parts = vec![format!("network fees {}", format_ltc(fees.network))];
      if fees.postage > 0 {
        parts.push(format!(
          "postage {} kept with the inscription and any premine",
          format_ltc(fees.postage)
        ));
      }
      parts.extend(tip(fees));
      format!("{} ({})", ltc(fees.total), parts.join(", "))
    }
    PlanKind::RuneSend => {
      let mut parts = vec![format!("network fee {}", format_ltc(fees.network))];
      if fees.postage > 0 {
        parts.push(format!(
          "postage {} with the runes",
          format_ltc(fees.postage)
        ));
      }
      format!("{} ({})", ltc(fees.total), parts.join(", "))
    }
    _ => {
      let mut parts = vec![format!("network fee {}", format_ltc(fees.network))];
      if fees.postage > 0 {
        parts.push(format!(
          "postage {} kept with your inscriptions",
          format_ltc(fees.postage)
        ));
      }
      parts.extend(tip(fees));
      format!("{} ({})", ltc(fees.total), parts.join(", "))
    }
  }
}

/// A plan for people: what it does, what it costs in LTC and how long it takes; with details, its summary in
/// litoshis and every transaction's inputs and outputs.
pub fn plan_lines(plan: &Plan, details: bool, style: Style) -> Vec<String> {
  let mut lines = Vec::new();
  let mut summary = plan.summary.iter();
  if let Some(title) = summary.next() {
    lines.push(style.bold(title));
  }
  for line in summary {
    if details || !is_cost_line(line) {
      lines.push(line.clone());
    }
  }
  if plan.kind == PlanKind::Recover && !details {
    // its "fee … back to" line says what comes back
    lines.extend(
      plan
        .summary
        .iter()
        .filter(|l| l.starts_with("  fee "))
        .cloned(),
    );
  }
  lines.push(format!(
    "  {}      {}",
    style.dim("cost"),
    cost(plan.kind, &plan.fees)
  ));
  // a sale put up or stopped is done once the Market has it: no block to wait for
  if plan.blocks > 0 {
    lines.push(format!(
      "  {}     {}",
      style.dim("takes"),
      format_blocks(plan.blocks)
    ));
  }
  if details {
    lines.push(format!(
      "  {}  {} lit/vB; network {}, postage {}, tip {}, payment {}, total {} litoshis",
      style.dim("details"),
      plan.fee_rate,
      format_lit(plan.fees.network),
      format_lit(plan.fees.postage),
      format_lit(plan.fees.tip),
      format_lit(plan.fees.payment),
      format_lit(plan.fees.total)
    ));
    for tx in &plan.txs {
      let role = serde_json::to_value(tx.role)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default();
      lines.push(format!(
        "  {role:<7} {}  {} vB, fee {} litoshis",
        tx.txid,
        tx.vsize,
        format_lit(tx.fee)
      ));
      for input in &tx.inputs {
        let kind = match input.kind {
          InputKind::Coin => "coin",
          InputKind::Parent => "inscription",
          InputKind::Commit => "commit",
        };
        lines.push(format!(
          "    in   {}  {:>14} lit  {kind}  {}",
          input.outpoint,
          format_lit(input.value),
          input.address
        ));
      }
      for output in &tx.outputs {
        let kind = match output.kind {
          OutputKind::Postage => "postage",
          OutputKind::Change => "change",
          OutputKind::Tip => "tip",
          OutputKind::Payment => "payment",
          OutputKind::Commit => "commit",
          OutputKind::Runestone => "runestone",
        };
        lines.push(format!(
          "    out  {}  {:>14} lit  {kind}",
          output.address,
          format_lit(output.value)
        ));
      }
    }
    for inscription in &plan.inscriptions {
      lines.push(format!(
        "  i{:<5} {}  {}  {}{}",
        inscription.index,
        inscription.id,
        if inscription.content_type.is_empty() {
          "(a delegate)"
        } else {
          &inscription.content_type
        },
        format_bytes(inscription.bytes),
        inscription
          .path
          .as_ref()
          .map(|p| format!("  {p}"))
          .unwrap_or_default()
      ));
    }
  }
  lines
}

/// The JavaScript `ni`'s cost fields: feeRate, fees (the network's), postage, tip when there is one (with tipUsd when
/// a price is known), total.
pub fn cost_json(plan: &Plan) -> Map<String, Value> {
  let mut cost = Map::new();
  cost.insert("feeRate".into(), plan.fee_rate.into());
  cost.insert("fees".into(), plan.fees.network.into());
  cost.insert("postage".into(), plan.fees.postage.into());
  if plan.fees.tip > 0 {
    cost.insert("tip".into(), plan.fees.tip.into());
  }
  if let Some(usd) = plan.fees.tip_usd {
    cost.insert("tipUsd".into(), usd.into());
  }
  cost.insert("total".into(), plan.fees.total.into());
  cost
}
