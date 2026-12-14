// LTC-20 from the wallet: deploy, mint and transfer, BRC-20's scheme on Litecoin, written as the mirror's index reads
// them (packages/ord/ord/src/index/ni/ltc20.rs, which reads them as ord20-indexer does): a text/plain inscription
// whose body is one JSON object, `p` "ltc-20", a tick of 4 bytes (kept lowercase), `max`, `lim` and `amt` as decimal
// text, and `dec` as a JSON whole number. The index takes numbers or numeric text for the amounts, but `dec` only as a
// number: `"dec":"8"` is no message at all, and its deploy counts for nothing.
//
// Nothing on the chain checks a message, and one the index won't count still costs its fees. So each body is read
// back first exactly as the index reads it (Read and read, its Message and its checks, with its own BigDecimal), then
// checked against what the mirror counts now, by the index's own rules: a deploy of a tick nobody took, a mint of a
// token that isn't all minted, within its limit per mint and its decimals, a transfer of no more than the address has
// available. A mirror that doesn't count LTC-20 gets no message at all. ni refuses two deploys the index would take:
// a `max` or `lim` with more decimals than the token's, which no whole mint can reach.
//
// A message speaks for the first address among its reveal's outputs: with no parents that is the inscription's own
// output, the wallet's inscription address (or Options.destination), so that is where a mint is credited and whose
// balance a transfer moves. A transfer takes two steps, as in every LTC-20 wallet: inscribe it at the address that
// holds the balance (here), then send that inscription to the recipient (plan_ltc20_send, a `transfer` plan that
// first asks the mirror what waits on the inscription's output, /ni/api/ltc20-transfer). The index credits the
// output its sat lands in on that output's first spend: a transfer plan spends it as input 0, so output 0, the
// recipient.
//
// Several transfers at once (plan_ltc20_transfer_batch), as UniSat inscribes several TRANSFER inscriptions in one
// order: one commit and one reveal, as ord batches, each transfer on an output of its own (ord's separate-outputs).
// The index keeps a transfer by its id's txid and index (`txid:index`, ord20-indexer's genesis output), not by where
// the inscription lands, so transfer k must sit on output k: then each is sent alone, exactly as one transfer is.
// With no parents and nothing before them, a reveal's outputs are its inscriptions' in order, all at the address
// holding the balance, which is also the first address among the outputs, whose balance the index moves.
//
// Several mints at once (plan_ltc20_mint_repeat), UniSat's repeat mint: the same mint inscribed N times in one commit
// and one reveal, laid out as the transfers are, each credited to that first address. The index takes them in order,
// each up to what is left of the supply, so N is refused when a mint would get nothing: the last may get less than its
// amount (as one mint may), and none after it.

use {
  crate::{
    error::{Error, Result},
    ni::{Ni, Options, Prepared, Step},
    plan::{Plan, TxRole, grouped},
    plans::{Batch, Inscribe, InscribeFile},
  },
  bigdecimal::{BigDecimal, Zero},
  ni_protocol::is_inscription_id,
  serde::{Deserialize, Serialize},
  std::str::FromStr,
};

pub use crate::clients::Ltc20Waiting;

pub const PROTOCOL: &str = "ltc-20";
/// What the index reads a message from (text/plain or application/json); what LTC-20 wallets inscribe.
pub const CONTENT_TYPE: &str = "text/plain;charset=utf-8";
/// Postgres' NUMERIC, where ord20-indexer keeps every number: digits before the point, and after (the index's own).
const MOST_WHOLE_DIGITS: i64 = 131_072;
const MOST_DECIMALS: i64 = 16_383;
/// The most transfers one batch inscribes: one reveal, well within the standard weight.
pub const MOST_TRANSFERS: usize = 1_000;
/// The most mints one batch inscribes (plan_ltc20_mint_repeat): UniSat's repeat mint goes to 1,000, in one reveal.
pub const MOST_MINTS: usize = 1_000;

/// An LTC-20 message.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Ltc20 {
  Deploy {
    tick: String,
    max: String,
    /// the most one mint may take; none or 0: no limit
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lim: Option<String>,
    /// decimals, 0 to 18; 18 when unsaid
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dec: Option<u8>,
  },
  Mint {
    tick: String,
    amt: String,
  },
  Transfer {
    tick: String,
    amt: String,
  },
}

/// A message as the index reads one (its Message, ord20-indexer's Ord20): these fields, of these types, or not a
/// message. `max`, `lim` and `amt` are numbers or numeric text; `dec` is a JSON whole number.
#[derive(Debug, Deserialize)]
struct Read {
  p: String,
  op: String,
  tick: String,
  max: Option<BigDecimal>,
  lim: Option<BigDecimal>,
  amt: Option<BigDecimal>,
  dec: Option<i32>,
}

/// A body as the index reads it, before it looks at any token (index_block, then the first checks of deploy, mint
/// and inscribe_transfer): the message, or why the index would count nothing from it.
fn read(body: &str) -> std::result::Result<Read, String> {
  let message = serde_json::from_str::<Read>(body)
    .map_err(|err| format!("the index reads no message from it ({err})"))?;
  if !message.p.contains(PROTOCOL) {
    return Err(format!("its p doesn't say {PROTOCOL}"));
  }
  if ![&message.max, &message.lim, &message.amt]
    .into_iter()
    .flatten()
    .all(storable)
  {
    return Err("a number in it is longer than the index keeps".into());
  }
  let positive =
    |amount: &Option<BigDecimal>| amount.as_ref().is_some_and(|a| *a > BigDecimal::zero());
  match message.op.as_str() {
    "deploy" => {
      let dec = message.dec.unwrap_or(18);
      if !(0..=18).contains(&dec) || message.tick.to_lowercase().len() != 4 {
        return Err("a deploy's tick is 4 bytes and its dec 0 to 18".into());
      }
      let max = message.max.clone().unwrap_or_default();
      let lim = message.lim.clone().unwrap_or_default();
      if max <= BigDecimal::zero() || max > BigDecimal::from(i64::MAX) || lim < BigDecimal::zero() {
        return Err(
          "a deploy's max is above 0 and at most 9223372036854775807, its lim not below 0".into(),
        );
      }
    }
    "mint" | "transfer" if !positive(&message.amt) => {
      return Err(format!("a {}'s amt is above 0", message.op));
    }
    "mint" | "transfer" => {}
    other => return Err(format!("the index does nothing with op \"{other}\"")),
  }
  Ok(message)
}

/// The tick (lowercase) and amount of an LTC-20 transfer's body, read as the index reads it: None for any other body.
pub(crate) fn transfer_in(body: &str) -> Option<(String, BigDecimal)> {
  let read = read(body).ok().filter(|read| read.op == "transfer")?;
  Some((read.tick.to_lowercase(), read.amt?))
}

/// Two amounts as decimal text, compared as the index compares them ("120" is "120.0"). Not an amount: not the same.
pub(crate) fn same_amount(a: &str, b: &str) -> bool {
  match (BigDecimal::from_str(a), BigDecimal::from_str(b)) {
    (Ok(a), Ok(b)) => a == b,
    _ => false,
  }
}

/// Amounts as decimal text, added as the index adds them; None when one isn't an amount.
pub(crate) fn sum_amounts<'a>(amounts: impl IntoIterator<Item = &'a str>) -> Option<String> {
  let mut sum = BigDecimal::zero();
  for amount in amounts {
    sum += BigDecimal::from_str(amount).ok()?;
  }
  Some(plain(&sum))
}

/// Whether Postgres' NUMERIC would store it (its digits counted from its bits, to within one): the index's own.
fn storable(value: &BigDecimal) -> bool {
  let (int, scale) = value.as_bigint_and_exponent();
  let digits = i64::try_from(int.magnitude().bits() * 30_103 / 100_000 + 1).unwrap_or(i64::MAX);
  scale <= MOST_DECIMALS && digits.saturating_sub(scale) <= MOST_WHOLE_DIGITS
}

/// ord20-indexer's bigdecimal_fractional_count, as the index has it: decimals that aren't trailing zeros.
fn decimals(value: &BigDecimal) -> u32 {
  if value.fractional_digit_count() <= 0 {
    return 0;
  }
  let text = value.to_string().trim_end_matches('0').to_string();
  match text.find('.') {
    Some(point) => u32::try_from(text.len() - point - 1).unwrap_or(u32::MAX),
    None => 0,
  }
}

/// What a person or an agent writes: digits, and a fraction after one point (so it is written as typed, and reads
/// the same everywhere); above 0 unless `zero`.
fn amount(text: &str, what: &str, zero: bool) -> Result<BigDecimal> {
  let plain = !text.is_empty()
    && text.len() <= 64
    && text.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    && text.bytes().filter(|b| *b == b'.').count() <= 1
    && !text.starts_with('.')
    && !text.ends_with('.');
  let value = plain.then(|| BigDecimal::from_str(text).ok()).flatten();
  match value {
    None => Err(Error::invalid(format!(
      "{what}: \"{text}\" is not an amount (digits, and a fraction after a point)"
    ))),
    Some(value) if !zero && value.is_zero() => Err(Error::invalid(format!("{what} is above 0"))),
    Some(value) => Ok(value),
  }
}

/// A number the mirror sent, or the error that it sent none.
fn counted(text: &str, what: &str) -> Result<BigDecimal> {
  BigDecimal::from_str(text).map_err(|_| Error::BadReply {
    url: "the mirror's LTC-20 count".into(),
    reason: format!("{what} \"{text}\" is not a number"),
  })
}

/// A number as the mirror writes one (the index's plain): no trailing zeros after the point.
fn plain(value: &BigDecimal) -> String {
  let value = value.normalized();
  if value.fractional_digit_count() < 0 {
    return value.with_scale(0).to_string();
  }
  value.to_string()
}

impl Ltc20 {
  pub fn op(&self) -> &'static str {
    match self {
      Self::Deploy { .. } => "deploy",
      Self::Mint { .. } => "mint",
      Self::Transfer { .. } => "transfer",
    }
  }

  pub fn tick(&self) -> &str {
    match self {
      Self::Deploy { tick, .. } | Self::Mint { tick, .. } | Self::Transfer { tick, .. } => tick,
    }
  }

  /// The message as it is inscribed, checked against the index's own rules (nothing about the token yet), then read
  /// back as the index reads it: a body it would ignore is never returned.
  pub fn body(&self) -> Result<String> {
    let tick = self.tick();
    if tick.to_lowercase().len() != 4
      || tick
        .chars()
        .any(|c| c.is_control() || c == '"' || c == '\\')
    {
      return Err(Error::invalid(format!(
        "\"{tick}\" is not an LTC-20 tick: it is 4 bytes (4 letters or digits)"
      )));
    }
    let mut body = serde_json::Map::new();
    body.insert("p".into(), PROTOCOL.into());
    body.insert("op".into(), self.op().into());
    body.insert("tick".into(), tick.into());
    match self {
      Self::Deploy { max, lim, dec, .. } => {
        let most = amount(max, "max", false)?;
        if most > BigDecimal::from(i64::MAX) {
          return Err(Error::invalid(
            "max is above 0 and at most 9223372036854775807",
          ));
        }
        if let Some(dec) = dec
          && *dec > 18
        {
          return Err(Error::invalid("dec is 0 to 18"));
        }
        let places = dec.unwrap_or(18);
        if decimals(&most) > u32::from(places) {
          return Err(Error::invalid(format!(
            "max has more than {places} decimals"
          )));
        }
        body.insert("max".into(), max.as_str().into());
        if let Some(lim) = lim {
          if decimals(&amount(lim, "lim", true)?) > u32::from(places) {
            return Err(Error::invalid(format!(
              "lim has more than {places} decimals"
            )));
          }
          body.insert("lim".into(), lim.as_str().into());
        }
        // a JSON number: the index reads no message with `dec` as text
        if let Some(dec) = dec {
          body.insert("dec".into(), (*dec).into());
        }
      }
      Self::Mint { amt, .. } | Self::Transfer { amt, .. } => {
        amount(amt, "amt", false)?;
        body.insert("amt".into(), amt.as_str().into());
      }
    }
    let body = serde_json::Value::Object(body).to_string();
    read(&body).map_err(|reason| {
      Error::Bug(format!(
        "the LTC-20 message the wallet wrote isn't one the index counts: {reason}"
      ))
    })?;
    Ok(body)
  }
}

impl Ni {
  /// An LTC-20 message as an inscription plan (kind `inscribe`), refused unless the index would count it: its own
  /// rules (Ltc20::body, read back as the index reads it), then what the mirror counts now, compared as the index
  /// compares. A transfer is inscribed at the address holding the balance; plan_ltc20_send sends it on.
  pub async fn plan_ltc20(&self, message: &Ltc20, options: &Options) -> Result<Plan> {
    let body = message.body()?;
    let read = read(&body).map_err(Error::Bug)?;
    let mirror = self.chain().ni()?;
    if mirror.ltc20_tokens(None, 1).await?.is_none() {
      return Err(Error::Setup(format!(
        "{} doesn't count LTC-20, so no message can be checked before it is inscribed",
        self.network()
      )));
    }
    let tick = read.tick.to_lowercase();
    let token = mirror.ltc20_token(&tick).await?;
    let deployed = || {
      token.clone().ok_or_else(|| {
        Error::invalid(format!(
          "Nobody has deployed the LTC-20 token {tick} on {}",
          self.network()
        ))
      })
    };
    let amt = read.amt.clone().unwrap_or_default();
    let label = format!("ltc-20 {} {tick}", message.op());
    // whose the message is: the first address among the reveal's outputs
    let holder = match &options.destination {
      Some(destination) => destination.clone(),
      None => self.inscription_address()?,
    };
    let whose = if options.destination.is_some() {
      holder.clone()
    } else {
      format!("{holder} (your inscription address)")
    };
    let mut last = None;
    match message {
      Ltc20::Deploy { .. } => {
        if let Some(token) = &token {
          return Err(Error::invalid(format!(
            "{tick} is deployed already (inscription {}): the first deploy of a tick is the only one",
            token.id
          )));
        }
      }
      Ltc20::Mint { .. } => {
        let token = deployed()?;
        if decimals(&amt) > u32::from(token.dec) {
          return Err(Error::invalid(format!(
            "{tick} has {} decimals: amt has more",
            token.dec
          )));
        }
        let lim = counted(&token.lim, "lim")?;
        if !(lim.is_zero() || lim >= amt) {
          return Err(Error::invalid(format!(
            "{tick} lets one mint take at most {}",
            token.lim
          )));
        }
        let (max, minted) = (
          counted(&token.max, "max")?,
          counted(&token.minted, "minted")?,
        );
        if minted >= max {
          return Err(Error::invalid(format!(
            "{tick} is all minted ({} of {})",
            token.minted, token.max
          )));
        }
        // the last mint gets what is left, as the index counts it
        if &minted + &amt > max {
          last = Some(plain(&(&max - &minted)));
        }
      }
      Ltc20::Transfer { .. } => {
        let token = deployed()?;
        if decimals(&amt) > u32::from(token.dec) {
          return Err(Error::invalid(format!(
            "{tick} has {} decimals: amt has more",
            token.dec
          )));
        }
        let held = mirror.ltc20_balances(&holder).await?.unwrap_or_default();
        let row = held.iter().find(|held| held.tick.to_lowercase() == tick);
        let available = row.map_or(Ok(BigDecimal::zero()), |row| {
          counted(&row.available, "available")
        })?;
        // no balance row, or less available than the amount: the index moves nothing
        if row.is_none() || available < amt {
          return Err(Error::invalid(format!(
            "{holder} has {} {tick} available to transfer, not {}",
            row.map_or("0", |row| row.available.as_str()),
            plain(&amt)
          )));
        }
      }
    }
    // what the message does and for whom, the same words in the CLI, the app and to agents
    let amount = grouped(&plain(&amt));
    let mut words = match message {
      Ltc20::Deploy { .. } => vec![
        format!("Deploy the LTC-20 token {tick}"),
        format!(
          "  supply    at most {}, {}, {} decimals",
          grouped(&plain(read.max.as_ref().unwrap_or(&BigDecimal::zero()))),
          match &read.lim {
            Some(lim) if !lim.is_zero() => format!("up to {} a mint", grouped(&plain(lim))),
            _ => "any amount a mint".into(),
          },
          read.dec.unwrap_or(18)
        ),
        format!(
          "  deployer  {whose}; the first deploy of a tick is the only one the index counts"
        ),
      ],
      Ltc20::Mint { .. } => vec![
        match &last {
          Some(left) => format!(
            "Mint {amount} {tick} (LTC-20): the last {} left, all the index will credit",
            grouped(left)
          ),
          None => format!("Mint {amount} {tick} (LTC-20)"),
        },
        format!("  credits   {whose}, once it is in a block and while the supply lasts"),
      ],
      Ltc20::Transfer { .. } => vec![
        format!("Inscribe a transfer of {amount} {tick} (step 1 of 2)"),
        format!(
          "  from      the {tick} available at {whose}: {amount} of it is set aside in this inscription"
        ),
        "  next      once it is in a block, send it to the recipient (step 2: `noshi ltc20 send <its id> <address>`, \
         or plan_ltc20 with op send); until then it stays yours"
          .into(),
      ],
    };
    words.push(format!("  message   {body}"));
    let request = Inscribe {
      files: vec![InscribeFile {
        name: Some(label),
        body: body.into_bytes(),
        content_type: Some(CONTENT_TYPE.into()),
        ..InscribeFile::default()
      }],
      ..Inscribe::default()
    };
    let plan = self.plan_inscribe(&request, options).await?;
    words.extend(cost_lines(&plan));
    self.reword(&plan.id, words)
  }

  /// Several LTC-20 transfers of one token inscribed at once (step 1 of 2 for each), as UniSat inscribes several
  /// TRANSFER inscriptions: one commit and one reveal, as ord batches, transfer k alone on the reveal's output k, all
  /// at the address holding the balance (the wallet's inscription address, or Options.destination). Each body is the
  /// one plan_ltc20 writes, read back as the index reads it, and the batch is refused unless the index would count
  /// every one: the token deployed, no more decimals than its own, and together no more than the address has
  /// available (the index takes them in order, each from what the ones before left). Output k is checked to be where
  /// the index looks for transfer k (`txid:k`), so each is sent alone by plan_ltc20_send. A plan of kind `inscribe`,
  /// as one transfer's is.
  pub async fn plan_ltc20_transfer_batch(
    &self,
    tick: &str,
    amounts: &[String],
    options: &Options,
  ) -> Result<Plan> {
    if amounts.is_empty() {
      return Err(Error::invalid(
        "Give the amount of each transfer: one or more",
      ));
    }
    if amounts.len() > MOST_TRANSFERS {
      return Err(Error::invalid(format!(
        "At most {MOST_TRANSFERS} transfers go in one batch, not {}",
        amounts.len()
      )));
    }
    let mut bodies = Vec::new();
    for (k, amt) in amounts.iter().enumerate() {
      let message = Ltc20::Transfer {
        tick: tick.trim().to_string(),
        amt: amt.trim().to_string(),
      };
      let body = message.body().map_err(|err| match err {
        Error::Invalid(reason) if amounts.len() > 1 => {
          Error::Invalid(format!("Transfer {} of {}: {reason}", k + 1, amounts.len()))
        }
        other => other,
      })?;
      let read = read(&body).map_err(Error::Bug)?;
      bodies.push((body, read.amt.clone().unwrap_or_default()));
    }
    let tick = tick.trim().to_lowercase();
    let mirror = self.chain().ni()?;
    if mirror.ltc20_tokens(None, 1).await?.is_none() {
      return Err(Error::Setup(format!(
        "{} doesn't count LTC-20, so no message can be checked before it is inscribed",
        self.network()
      )));
    }
    let token = mirror.ltc20_token(&tick).await?.ok_or_else(|| {
      Error::invalid(format!(
        "Nobody has deployed the LTC-20 token {tick} on {}",
        self.network()
      ))
    })?;
    if let Some((k, _)) = bodies
      .iter()
      .enumerate()
      .find(|(_, (_, amt))| decimals(amt) > u32::from(token.dec))
    {
      return Err(Error::invalid(format!(
        "{tick} has {} decimals: transfer {} has more",
        token.dec,
        k + 1
      )));
    }
    let holder = match &options.destination {
      Some(destination) => destination.clone(),
      None => self.inscription_address()?,
    };
    let whose = if options.destination.is_some() {
      holder.clone()
    } else {
      format!("{holder} (your inscription address)")
    };
    let total = bodies
      .iter()
      .fold(BigDecimal::zero(), |sum, (_, amt)| sum + amt);
    let held = mirror.ltc20_balances(&holder).await?.unwrap_or_default();
    let row = held.iter().find(|held| held.tick.to_lowercase() == tick);
    let available = row.map_or(Ok(BigDecimal::zero()), |row| {
      counted(&row.available, "available")
    })?;
    // no balance row, or less available than they take together: the index moves nothing past what is left
    if row.is_none() || available < total {
      return Err(Error::invalid(format!(
        "{holder} has {} {tick} available to transfer, not the {} these {} transfers take together",
        row.map_or("0", |row| row.available.as_str()),
        plain(&total),
        bodies.len()
      )));
    }
    let request = Inscribe {
      files: bodies
        .iter()
        .enumerate()
        .map(|(k, (body, _))| InscribeFile {
          name: Some(format!("ltc-20 transfer {tick} {}", k + 1)),
          body: body.clone().into_bytes(),
          content_type: Some(CONTENT_TYPE.into()),
          ..InscribeFile::default()
        })
        .collect(),
      batch: Batch::Separate,
      ..Inscribe::default()
    };
    let plan = self.plan_inscribe(&request, options).await?;
    // where the index will look: transfer k is inscription k, alone and first on output k, at the holder's address,
    // the first address among the outputs
    if !self.each_alone_at(&plan, bodies.len(), &holder) {
      self.cancel(&plan.id);
      return Err(Error::bug(
        "the batch's transfers aren't each on their own output, where the index reads them: nothing is signed",
      ));
    }
    let n = bodies.len();
    let mut words = vec![
      format!(
        "Inscribe {n} transfer{} of {tick} at once, {} in all (step 1 of 2)",
        if n == 1 { "" } else { "s" },
        grouped(&plain(&total))
      ),
      format!(
        "  from      the {tick} available at {whose}: {} of it is set aside in these inscriptions",
        grouped(&plain(&total))
      ),
      "  batch     one commit and one reveal, as ord batches: each transfer on its own output, so each is sent \
       alone"
        .into(),
    ];
    for (k, (body, amt)) in bodies.iter().enumerate() {
      words.push(format!(
        "  output {k}  {} {tick}  {body}",
        grouped(&plain(amt))
      ));
    }
    words.push(
      "  next      once they are in a block, send each to its recipient (step 2: `noshi ltc20 send <its id> \
       <address>`, or plan_ltc20 with op send); until then they stay yours"
        .into(),
    );
    words.extend(cost_lines(&plan));
    self.reword(&plan.id, words)
  }

  /// Whether a batch's plan puts inscription k alone and first on its reveal's output k, all `n` of them at `holder`,
  /// with no parents: then the first address among the outputs is the holder's, and each is kept by the index at its
  /// id's `txid:k`.
  fn each_alone_at(&self, plan: &Plan, n: usize, holder: &str) -> bool {
    let at_holder = plan
      .txs
      .iter()
      .find(|tx| tx.role == TxRole::Reveal)
      .is_some_and(|reveal| {
        reveal.outputs.len() == n && reveal.outputs.iter().all(|output| output.address == holder)
      });
    let placed = match self.prepared.lock().expect("not poisoned").get(&plan.id) {
      Some(Prepared { steps, .. }) => match steps.as_slice() {
        [
          Step::Inscribe {
            plan: inscribed, ..
          },
        ] => {
          inscribed.parents.is_empty()
            && inscribed.inscriptions.len() == n
            && inscribed
              .inscriptions
              .iter()
              .enumerate()
              .all(|(k, planned)| {
                planned.output == k
                  && planned.offset == 0
                  && planned.id == format!("{}i{k}", inscribed.reveal.txid)
              })
        }
        _ => false,
      },
      None => false,
    };
    placed && at_holder
  }

  /// The same LTC-20 mint inscribed `times` times at once, as UniSat's repeat mint inscribes it: one commit and one
  /// reveal, as ord batches, mint k alone on the reveal's output k, all at the address the index credits (the wallet's
  /// inscription address, or Options.destination), each the body plan_ltc20 writes. Refused as one mint is (the token
  /// not deployed, all minted, past its limit per mint or its decimals), for 0 or more than MOST_MINTS, and when a
  /// mint would get nothing: the index takes them in order, each up to what is left, so the last may get less than
  /// its amount and none may come after it. One is plan_ltc20's mint. A plan of kind `inscribe`.
  pub async fn plan_ltc20_mint_repeat(
    &self,
    tick: &str,
    amt: &str,
    times: usize,
    options: &Options,
  ) -> Result<Plan> {
    let message = Ltc20::Mint {
      tick: tick.trim().to_string(),
      amt: amt.trim().to_string(),
    };
    if times == 0 {
      return Err(Error::invalid("Mint it once or more"));
    }
    if times > MOST_MINTS {
      return Err(Error::invalid(format!(
        "At most {MOST_MINTS} mints go in one batch, not {times}"
      )));
    }
    if times == 1 {
      return self.plan_ltc20(&message, options).await;
    }
    let body = message.body()?;
    let read = read(&body).map_err(Error::Bug)?;
    let amt = read.amt.clone().unwrap_or_default();
    let tick = read.tick.to_lowercase();
    let mirror = self.chain().ni()?;
    if mirror.ltc20_tokens(None, 1).await?.is_none() {
      return Err(Error::Setup(format!(
        "{} doesn't count LTC-20, so no message can be checked before it is inscribed",
        self.network()
      )));
    }
    let token = mirror.ltc20_token(&tick).await?.ok_or_else(|| {
      Error::invalid(format!(
        "Nobody has deployed the LTC-20 token {tick} on {}",
        self.network()
      ))
    })?;
    if decimals(&amt) > u32::from(token.dec) {
      return Err(Error::invalid(format!(
        "{tick} has {} decimals: amt has more",
        token.dec
      )));
    }
    let lim = counted(&token.lim, "lim")?;
    if !(lim.is_zero() || lim >= amt) {
      return Err(Error::invalid(format!(
        "{tick} lets one mint take at most {}",
        token.lim
      )));
    }
    let (max, minted) = (
      counted(&token.max, "max")?,
      counted(&token.minted, "minted")?,
    );
    if minted >= max {
      return Err(Error::invalid(format!(
        "{tick} is all minted ({} of {})",
        token.minted, token.max
      )));
    }
    // the index takes them in order, each up to what is left: every one but the last must find some
    let left = &max - &minted;
    let before_last = &amt * BigDecimal::from(times as u64 - 1);
    if before_last >= left {
      // as many as get something: what is left over the amount, rounded up
      let most = (&left / &amt).with_scale_round(0, bigdecimal::RoundingMode::Ceiling);
      return Err(Error::invalid(format!(
        "{tick} has {} left to mint ({} of {} minted): {} mints of {} take it all, so mint it at most {} times",
        grouped(&plain(&left)),
        grouped(&token.minted),
        grouped(&token.max),
        plain(&most),
        grouped(&plain(&amt)),
        plain(&most)
      )));
    }
    let all = &amt * BigDecimal::from(times as u64);
    let last = (all > left).then(|| plain(&(&left - &before_last)));
    let credited = if all > left {
      left.clone()
    } else {
      all.clone()
    };
    let holder = match &options.destination {
      Some(destination) => destination.clone(),
      None => self.inscription_address()?,
    };
    let whose = if options.destination.is_some() {
      holder.clone()
    } else {
      format!("{holder} (your inscription address)")
    };
    let request = Inscribe {
      files: (0..times)
        .map(|k| InscribeFile {
          name: Some(format!("ltc-20 mint {tick} {}", k + 1)),
          body: body.clone().into_bytes(),
          content_type: Some(CONTENT_TYPE.into()),
          ..InscribeFile::default()
        })
        .collect(),
      batch: Batch::Separate,
      ..Inscribe::default()
    };
    let plan = self.plan_inscribe(&request, options).await?;
    if !self.each_alone_at(&plan, times, &holder) {
      self.cancel(&plan.id);
      return Err(Error::bug(
        "the batch's mints aren't each on their own output at the address the index credits: nothing is signed",
      ));
    }
    let mut words = vec![
      match &last {
        Some(last) => format!(
          "Mint {} {tick} {times} times at once, {} in all (LTC-20): the last gets the {} left, all the index will \
           credit",
          grouped(&plain(&amt)),
          grouped(&plain(&credited)),
          grouped(last)
        ),
        None => format!(
          "Mint {} {tick} {times} times at once, {} in all (LTC-20)",
          grouped(&plain(&amt)),
          grouped(&plain(&credited))
        ),
      },
      format!("  credits   {whose}, once they are in a block and while the supply lasts"),
      format!(
        "  left      {} of {} to mint, by the index's count now",
        grouped(&plain(&left)),
        grouped(&token.max)
      ),
      "  batch     one commit and one reveal, as ord batches: each mint on its own output".into(),
      format!("  message   {body} ({times} times)"),
    ];
    words.extend(cost_lines(&plan));
    self.reword(&plan.id, words)
  }

  /// The LTC-20 transfer waiting on an inscription's genesis output (its id's txid and index), as the mirror counts
  /// it: None when the index didn't count it as a transfer, it isn't in a block yet, or it was sent already.
  pub async fn ltc20_waiting(&self, inscription: &str) -> Result<Option<Ltc20Waiting>> {
    let (txid, index) = inscription
      .split_once('i')
      .filter(|_| is_inscription_id(inscription))
      .ok_or_else(|| Error::invalid(format!("\"{inscription}\" is not an inscription id")))?;
    let waiting = self
      .chain()
      .ni()?
      .ltc20_transfer(&format!("{txid}:{index}"))
      .await?;
    Ok(waiting.filter(|waiting| waiting.inscription == inscription))
  }

  /// The LTC-20 transfers waiting at an address (the wallet's inscription address when None), inscribed and not sent
  /// yet, as the mirror counts them: each is sent with plan_ltc20_send. Empty from a mirror that doesn't count LTC-20.
  pub async fn ltc20_transfers(&self, address: Option<&str>) -> Result<Vec<Ltc20Waiting>> {
    let address = match address {
      Some(address) => address.to_string(),
      None => self.inscription_address()?,
    };
    Ok(
      self
        .chain()
        .ni()?
        .ltc20_transfers(&address, 1000)
        .await?
        .unwrap_or_default()
        .into_iter()
        .filter(|waiting| is_inscription_id(&waiting.inscription))
        .collect(),
    )
  }

  /// The second step of an LTC-20 transfer: its inscription sent to the recipient, a `transfer` plan
  /// (plan_name_transfer), refused unless the mirror counts a transfer waiting on it. One the index didn't count, or
  /// one sent already, moves nothing however often it is sent.
  pub async fn plan_ltc20_send(
    &self,
    inscription: &str,
    to: &str,
    options: &Options,
  ) -> Result<Plan> {
    if self.chain().ni()?.ltc20_tokens(None, 1).await?.is_none() {
      return Err(Error::Setup(format!(
        "{} doesn't count LTC-20, so no transfer can be checked before it is sent",
        self.network()
      )));
    }
    let Some(waiting) = self.ltc20_waiting(inscription).await? else {
      return Err(Error::invalid(format!(
        "{inscription} carries no LTC-20 waiting to be sent: the index didn't count it as a transfer, it isn't in a \
         block yet, or it was sent already (sending it again moves nothing)"
      )));
    };
    let plan = self.plan_name_transfer(inscription, to, options).await?;
    // the transfer's own words, then how it moves and what it costs (plan_name_transfer's lines)
    let amount = grouped(&waiting.amount);
    let mut words = vec![
      format!("Send {amount} {} to {to} (step 2 of 2)", waiting.tick),
      format!(
        "  transfer  #{}, {inscription}, inscribed at {}",
        waiting.number, waiting.sender
      ),
    ];
    words.extend(
      plan
        .summary
        .iter()
        .filter(|line| {
          let word = line.split_whitespace().next().unwrap_or_default();
          matches!(word, "moves" | "fee" | "fees" | "total")
        })
        .cloned(),
    );
    words.push(format!(
      "  after     the index credits {to} with {amount} {} once it is in a block; this can't be undone",
      waiting.tick
    ));
    self.reword(&plan.id, words)
  }
}

/// The lines of an inscribe plan's summary that say what it costs: fees, postage, tip and total.
fn cost_lines(plan: &Plan) -> Vec<String> {
  plan
    .summary
    .iter()
    .filter(|line| {
      let word = line.split_whitespace().next().unwrap_or_default();
      matches!(word, "fee" | "fees" | "postage" | "tip" | "total")
    })
    .cloned()
    .collect()
}

#[cfg(test)]
mod tests {
  use super::*;

  fn deploy(tick: &str, max: &str, lim: Option<&str>, dec: Option<u8>) -> Ltc20 {
    Ltc20::Deploy {
      tick: tick.into(),
      max: max.into(),
      lim: lim.map(Into::into),
      dec,
    }
  }

  fn number(text: &str) -> BigDecimal {
    BigDecimal::from_str(text).unwrap()
  }

  #[test]
  fn messages_as_the_index_reads_them() {
    assert_eq!(
      deploy("lite", "21000000", Some("1000"), None)
        .body()
        .unwrap(),
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"21000000","lim":"1000"}"#
    );
    // `dec` is a JSON number, never text
    assert_eq!(
      deploy("LITE", "100.5", None, Some(2)).body().unwrap(),
      r#"{"p":"ltc-20","op":"deploy","tick":"LITE","max":"100.5","dec":2}"#
    );
    let mint = Ltc20::Mint {
      tick: "lite".into(),
      amt: "1000".into(),
    };
    assert_eq!(
      mint.body().unwrap(),
      r#"{"p":"ltc-20","op":"mint","tick":"lite","amt":"1000"}"#
    );
    let transfer = Ltc20::Transfer {
      tick: "lite".into(),
      amt: "0.5".into(),
    };
    assert_eq!(
      transfer.body().unwrap(),
      r#"{"p":"ltc-20","op":"transfer","tick":"lite","amt":"0.5"}"#
    );
    // what the index reads back: the same message
    let back = read(&transfer.body().unwrap()).unwrap();
    assert_eq!(
      (back.op.as_str(), back.amt),
      ("transfer", Some(number("0.5")))
    );
  }

  #[test]
  fn a_deploy_with_dec_as_text_is_no_message() {
    // the deploy the CLI wrote before (877e6331…i0 on the playground): the index counts nothing from it
    let written =
      r#"{"p":"ltc-20","op":"deploy","tick":"qwev","max":"1000000","lim":"5000","dec":"2"}"#;
    assert!(read(written).is_err());
    // the same deploy as ni writes it now
    let body = deploy("qwev", "1000000", Some("5000"), Some(2))
      .body()
      .unwrap();
    assert_eq!(
      body,
      r#"{"p":"ltc-20","op":"deploy","tick":"qwev","max":"1000000","lim":"5000","dec":2}"#
    );
    let back = read(&body).unwrap();
    assert_eq!(back.dec, Some(2));
    assert_eq!(back.max, Some(number("1000000")));
    assert_eq!(back.lim, Some(number("5000")));
  }

  // the index's own tests (reads_a_message_as_the_reference_does, counts_decimals_as_the_reference_does,
  // refuses_numbers_postgres_could_not_keep), against this copy of its reading
  #[test]
  fn reads_a_message_as_the_index_does() {
    let mint = read(r#"{"p":"ltc-20","op":"mint","tick":"LITE","amt":"1000"}"#).unwrap();
    assert_eq!(
      (mint.op.as_str(), mint.tick.to_lowercase().as_str()),
      ("mint", "lite")
    );
    assert_eq!(mint.amt, Some(number("1000")));
    // numbers as numbers, too
    assert_eq!(
      read(r#"{"p":"ltc-20","op":"mint","tick":"lite","amt":5}"#)
        .unwrap()
        .amt,
      Some(number("5"))
    );
    // a field of another type, a missing tick, a repeated field: no message
    assert!(read(r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","dec":"8"}"#).is_err());
    assert!(read(r#"{"p":"ltc-20","op":"mint","amt":"1"}"#).is_err());
    assert!(read(r#"{"p":"ltc-20","op":"mint","op":"deploy","tick":"lite"}"#).is_err());
    // `p` only has to contain the protocol
    assert!(read(r#"{"p":"xltc-20x","op":"mint","tick":"lite","amt":"1"}"#).is_ok());
  }

  #[test]
  fn counts_decimals_as_the_index_does() {
    for (text, count) in [
      ("1", 0),
      ("1.50", 1),
      ("0.000", 0),
      ("100.0", 0),
      ("1e3", 0),
      ("1.25e-2", 4),
    ] {
      assert_eq!(decimals(&number(text)), count, "{text}");
    }
  }

  #[test]
  fn refuses_numbers_the_index_could_not_keep() {
    assert!(storable(&number("21000000")));
    assert!(storable(&number("0.000000000000000001")));
    assert!(!storable(&number("1e-20000")));
    assert!(!storable(&number("1e200000")));
    assert!(read(r#"{"p":"ltc-20","op":"mint","tick":"lite","amt":"1e200000"}"#).is_err());
  }

  #[test]
  fn reads_what_the_index_counts_and_nothing_else() {
    let counts = |body: &str| read(body).is_ok();
    // deploys: dec 0 to 18 as a number (18 unsaid), a 4-byte tick, max above 0 and at most i64::MAX, lim not below 0
    assert!(counts(
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"21000000"}"#
    ));
    assert!(counts(
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":21000000,"lim":0,"dec":0}"#
    ));
    assert!(counts(
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"9223372036854775807","dec":18}"#
    ));
    assert!(counts(
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","dec":null}"#
    ));
    for body in [
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","dec":19}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","dec":-1}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","dec":2.5}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","dec":"18"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lites","max":"1"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lit","max":"1"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"0"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"-5"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"9223372036854775808"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"1","lim":"-1"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":"lite","max":"abc"}"#,
      r#"{"p":"brc-20","op":"deploy","tick":"lite","max":"1"}"#,
      r#"{"op":"deploy","tick":"lite","max":"1"}"#,
      r#"{"p":"ltc-20","op":"deploy","tick":5,"max":"1"}"#,
      r#"[{"p":"ltc-20","op":"deploy","tick":"lite","max":"1"}]"#,
    ] {
      assert!(!counts(body), "{body}");
    }
    // mints and transfers: an amt above 0
    assert!(counts(
      r#"{"p":"ltc-20","op":"transfer","tick":"lite","amt":"0.5"}"#
    ));
    for body in [
      r#"{"p":"ltc-20","op":"mint","tick":"lite"}"#,
      r#"{"p":"ltc-20","op":"mint","tick":"lite","amt":"0"}"#,
      r#"{"p":"ltc-20","op":"mint","tick":"lite","amt":"-1"}"#,
      r#"{"p":"ltc-20","op":"transfer","tick":"lite"}"#,
      r#"{"p":"ltc-20","op":"transfer","tick":"lite","amt":"0.000"}"#,
      r#"{"p":"ltc-20","op":"burn","tick":"lite","amt":"1"}"#,
    ] {
      assert!(!counts(body), "{body}");
    }
  }

  #[test]
  fn every_body_ni_writes_is_one_the_index_counts() {
    for message in [
      deploy("lite", "1", None, Some(0)),
      deploy("LiTe", "21000000", Some("0"), Some(18)),
      deploy("ab12", "9223372036854775807", Some("1000"), None),
      deploy("qwev", "1000000", Some("5000"), Some(2)),
      Ltc20::Mint {
        tick: "lite".into(),
        amt: "0.000000000000000001".into(),
      },
      Ltc20::Transfer {
        tick: "lite".into(),
        amt: "00012.50".into(),
      },
    ] {
      let body = message.body().unwrap();
      assert!(read(&body).is_ok(), "{body}");
    }
  }

  #[test]
  fn refused_where_the_index_would_count_nothing() {
    // the tick: 4 bytes, lowercased as the index keeps it
    for tick in ["abc", "abcde", "ab\"c", "", "ab\nc"] {
      assert!(deploy(tick, "1", None, None).body().is_err(), "{tick:?}");
    }
    // max above 0, at most i64::MAX, written as plain digits
    for max in [
      "0",
      "0.0",
      "-1",
      "1e5",
      "+1",
      "1.",
      ".5",
      "9223372036854775808",
      "1 000",
    ] {
      assert!(deploy("lite", max, None, None).body().is_err(), "{max}");
    }
    assert!(
      deploy("lite", "9223372036854775807", None, None)
        .body()
        .is_ok()
    );
    assert!(deploy("lite", "1", None, Some(19)).body().is_err());
    assert!(deploy("lite", "1", Some("0"), Some(0)).body().is_ok());
    // ni's own: a max or lim finer than the token's decimals
    assert!(deploy("lite", "1.25", None, Some(1)).body().is_err());
    assert!(deploy("lite", "1", Some("0.5"), Some(0)).body().is_err());
    for amt in ["0", "0.000", "-2", "abc", "1e3"] {
      let mint = Ltc20::Mint {
        tick: "lite".into(),
        amt: amt.into(),
      };
      assert!(mint.body().is_err(), "{amt}");
    }
  }

  #[test]
  fn numbers_written_as_the_mirror_writes_them() {
    assert_eq!(plain(&number("1000.000")), "1000");
    assert_eq!(plain(&number("2.50")), "2.5");
    assert_eq!(plain(&number("0")), "0");
    assert_eq!(plain(&number("1e3")), "1000");
  }
}
