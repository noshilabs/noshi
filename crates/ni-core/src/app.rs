// What an app asks of the wallet (docs/APPS.md): it hands over transactions to sign and says what they are for, and
// the wallet works out for itself what they would do, shows that, and signs only what it worked out. The judge is here
// once, for every caller: noshi's bridge to an app in its frame, and any app's own test wallets, which can be
// judged the same way (so an app's tests of tampered transactions test this code too). What differs between them
// comes in through `Context`: how the chain is asked about a coin, which scripts are the wallet's, and what people
// call a thing, a rune or an address.
//
// Nothing here believes the page. Every coin spent is as the chain has it (`Context::fact`), never as a transaction
// says it is; a coin the chain doesn't know is not the wallet's to sign; and what was said of the bundle (the intent)
// must be what the wallet itself makes of it (effect.rs's `buying`, cosign.rs's `consigning` and `returning`).
//
// Besides buying and selling a thing, an app may list an LTC-20 transfer (`list`: one coin of the wallet's, holding
// the transfer alone, signed SIGHASH_SINGLE|ANYONECANPAY to the price paid to the wallet itself, as UniSat's and Magic
// Eden's BRC-20 listings are) and end such a listing (`cancel`: the coin back to its own address, less a fee no more
// than a move's). What the index says of the transfer is asked where the chain is (asks.rs, ltc20_refusal).

use {
  crate::{
    Error, Network,
    address::address_of,
    cosign::{consign, consigning, returning},
    effect::{Buying, Held, Selling, Spent, buying, effect},
    keys::Wallet,
    partial::{Asked, Holds, answer, read, sign_own},
  },
  bitcoin::{OutPoint, Script, ScriptBuf, Transaction, TxIn, TxOut, XOnlyPublicKey},
  serde_json::{Value, json},
  std::collections::HashMap,
};

/// What the judge needs from where it runs.
pub trait Context {
  /// A coin as the chain has it: its output, the inscriptions on it and where they sit, and its runes. None when the
  /// chain has no such unspent coin. An error when the chain can't be asked, or can't say all of it.
  fn fact(&self, outpoint: OutPoint) -> Result<Option<Spent>, String>;
  /// The script is one of this wallet's.
  fn ours(&self, script: &Script) -> bool;
  /// A thing (an inscription id) as people know it: its name, or its title.
  fn label(&self, id: &str) -> String;
  /// An amount of a rune as people say it.
  fn rune_label(&self, rune: &str, amount: u128) -> String;
  /// Who is paid at a script, when it is someone the caller knows (the app itself, say).
  fn payee(&self, script: &Script) -> Option<String>;
}

/// Every coin the transactions spend, each once, in order: what is asked of the chain (`Chain::facts`) before
/// judging. An error when one of them is no PSBT.
pub fn spends(psbts: &[Vec<u8>]) -> Result<Vec<OutPoint>, String> {
  let mut spends = Vec::new();
  for psbt in psbts {
    let asked = read(psbt).map_err(|why| why.to_string())?;
    for input in &asked.tx.input {
      if !spends.contains(&input.previous_output) {
        spends.push(input.previous_output);
      }
    }
  }
  Ok(spends)
}

/// A `Context` from answers gathered beforehand, as noshi judges: the chain's facts (`Chain::facts`, for every coin
/// `spends` lists), the wallet's own scripts, the names its things go by, and who the app is.
#[derive(Clone, Debug, Default)]
pub struct Gathered {
  pub facts: HashMap<OutPoint, Option<Spent>>,
  pub ours: Vec<ScriptBuf>,
  /// an inscription id, and the name or title people know it by
  pub labels: HashMap<String, String>,
  /// scripts the app is paid at, and the app's name ("Market")
  pub payees: Vec<(ScriptBuf, String)>,
}

impl Context for Gathered {
  fn fact(&self, outpoint: OutPoint) -> Result<Option<Spent>, String> {
    // a coin nobody asked about was not in what was handed over: the judge never meets one, but never guess
    self
      .facts
      .get(&outpoint)
      .cloned()
      .ok_or_else(|| format!("The coin {outpoint} wasn't checked"))
  }

  fn ours(&self, script: &Script) -> bool {
    self.ours.iter().any(|ours| ours.as_script() == script)
  }

  fn label(&self, id: &str) -> String {
    self.labels.get(id).cloned().unwrap_or_else(|| id.into())
  }

  fn rune_label(&self, rune: &str, amount: u128) -> String {
    format!("{amount} {rune}")
  }

  fn payee(&self, script: &Script) -> Option<String> {
    let payee = self.payees.iter().find(|(to, _)| to.as_script() == script);
    payee.map(|(_, who)| who.clone())
  }
}

/// The most the network may take, and the network the wallet is on.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
  pub network: Network,
  /// out of a purchase
  pub most_fee: u64,
  /// out of a thing's coin on its way into a sale box, or back out of it
  pub most_move_fee: u64,
}

/// What it takes to sign what the wallet agreed to: kept from the judging and used by `sign`, so that what is signed
/// is what was judged.
#[derive(Clone, Debug)]
pub enum Signing {
  /// a purchase: the transaction, and what each of its inputs spends
  Buy { tx: Transaction, spent: Vec<TxOut> },
  /// sales to put up: every coin the moves spend, who co-signs, and what was asked of each
  Sell {
    facts: Vec<Spent>,
    cosigner: XOnlyPublicKey,
    askings: Vec<Selling>,
  },
  /// an LTC-20 listing: its coin and price only, signed SIGHASH_SINGLE|ANYONECANPAY
  List { tx: Transaction, spent: Vec<TxOut> },
  /// the end of an LTC-20 listing: its coin back to its own address
  Cancel { tx: Transaction, spent: Vec<TxOut> },
}

/// What the wallet makes of the transactions it is handed, as its sheet shows them (`does`: "buy", "sell", "list",
/// "cancel" or null; `things`; `amount`; `fee`; `payments`; `each` for several sold at one price each; `ltc20` for a
/// transfer's tick and amount; `refused`: why it won't sign), and, when it would sign, what signing takes.
pub fn judge(
  wallet: &Wallet,
  psbts: &[Vec<u8>],
  intent: &Value,
  context: &dyn Context,
  limits: Limits,
) -> Result<(Value, Option<Signing>), String> {
  let (mut view, signing, ids) = judged(wallet, psbts, intent, context, limits)?;
  // the wallet knows a thing by its record, and a rune's amount in its smallest unit; its reason names both as
  // people do
  if let Some(why) = view["refused"].as_str() {
    let mut named = ids.iter().fold(why.to_string(), |why, id| {
      why.replace(id, &context.label(id))
    });
    for (amount, name) in runes_said(&named) {
      let label = context.rune_label(&name, amount);
      named = named.replace(&format!("{amount} {name}"), &label);
    }
    view["refused"] = json!(named);
  }
  Ok((view, signing))
}

/// The person confirmed: the transactions back, with the wallet's signatures on what is its own. `psbts` are the
/// ones judged, and `signing` what `judge` gave for them (the caller judges again just before, never trusting an
/// earlier look).
pub fn sign(
  wallet: &Wallet,
  psbts: &[Vec<u8>],
  signing: Signing,
  limits: Limits,
) -> Result<Vec<Vec<u8>>, String> {
  let said = |why: Error| why.to_string();
  let signing_kind = match &signing {
    Signing::List { .. } => "list",
    _ => "other",
  };
  match signing {
    Signing::Buy { mut tx, spent } => {
      sign_own(wallet, &mut tx, &spent, Holds::Whole).map_err(said)?;
      let mut psbts = psbts.to_vec();
      let purchase = psbts
        .last_mut()
        .ok_or("Not signed: there is nothing in it to sign")?;
      *purchase = answer(purchase, &tx).map_err(said)?;
      Ok(psbts)
    }
    // a listing holds the wallet to its coin and its price alone; a cancel, to the whole of it
    Signing::List { mut tx, spent } | Signing::Cancel { mut tx, spent } => {
      let holds = match signing_kind {
        "list" => Holds::Pair,
        _ => Holds::Whole,
      };
      let [psbt] = psbts else {
        return Err("Not signed: it is one transaction".into());
      };
      if sign_own(wallet, &mut tx, &spent, holds).map_err(said)? != 1 {
        return Err("Not signed: its coin isn't this wallet's".into());
      }
      Ok(vec![answer(psbt, &tx).map_err(said)?])
    }
    Signing::Sell {
      facts,
      cosigner,
      askings,
    } => {
      let mut signed = Vec::new();
      for (three, asking) in psbts.chunks(3).zip(&askings) {
        let [moves, terms, back] = three else {
          return Err("Not signed: a sale is three transactions".into());
        };
        let asked = [moves, terms, back]
          .iter()
          .map(|psbt| read(psbt).map_err(said))
          .collect::<Result<Vec<Asked>, String>>()?;
        let own = facts_of(&facts, &asked);
        let done = consign(
          wallet,
          [&moves[..], &terms[..], &back[..]],
          &own,
          cosigner,
          asking,
          limits.most_move_fee,
        )
        .map_err(said)?;
        signed.extend(done);
      }
      Ok(signed)
    }
  }
}

fn judged(
  wallet: &Wallet,
  psbts: &[Vec<u8>],
  intent: &Value,
  context: &dyn Context,
  limits: Limits,
) -> Result<(Value, Option<Signing>, Vec<String>), String> {
  let no = |why: String| {
    Ok((
      json!({ "does": null, "things": [], "amount": 0, "fee": 0, "payments": [], "refused": why }),
      None,
      Vec::new(),
    ))
  };
  let mut asked = Vec::new();
  for psbt in psbts {
    match read(psbt) {
      Ok(read) => asked.push(read),
      Err(why) => return no(why.to_string()),
    }
  }
  // every coin they spend that the chain has, as the chain has it: never as the sender says it is
  let mut facts: Vec<Spent> = Vec::new();
  for asked in &asked {
    for (input, claim) in asked.tx.input.iter().zip(&asked.claims) {
      let Some(fact) = context.fact(input.previous_output)? else {
        continue;
      };
      if claim.as_ref().is_some_and(|claim| fact.output != *claim) {
        return no("Not signed: it says a coin is something other than the chain has".into());
      }
      if facts.iter().all(|known| known.outpoint != fact.outpoint) {
        facts.push(fact);
      }
    }
  }
  let mut ids = facts
    .iter()
    .flat_map(|fact| fact.things.iter().map(|thing| thing.id.clone()))
    .collect::<Vec<String>>();
  ids.extend(list(&intent["sell"]["give"]));
  ids.extend(list(&intent["buy"]["get"]));
  ids.extend(list(&intent["list"]["give"]));
  ids.extend(list(&intent["cancel"]["give"]));
  let ours = |script: &Script| context.ours(script);
  let things = |ids: &[String]| {
    ids
      .iter()
      .map(|id| json!({ "id": id, "label": context.label(id) }))
      .collect::<Vec<Value>>()
  };

  // an LTC-20 transfer listed, or its listing ended: one coin of the wallet's, nothing else
  for does in ["list", "cancel"] {
    if intent[does].is_object() {
      let (view, signing) = own_coin(does, &asked, &facts, &intent[does], context, limits);
      return Ok((view, signing, ids));
    }
  }

  let pair = |asked: &Asked| asked.holds.contains(&Some(Holds::Pair));
  if asked.iter().any(pair) {
    // a sale to put up: the move into the wallet's own sale box, the terms, and the way back out of the box; or
    // several, three for each thing, with what each is to bring in (`each`)
    let one = |asked: &Value| Selling {
      give: list(&asked["give"]),
      runes: runes_in(&asked["runes"]),
      receive: asked["receive"].as_u64().unwrap_or(0),
    };
    let askings = match intent["sell"]["each"].as_array() {
      Some(each) => each.iter().map(one).collect::<Vec<Selling>>(),
      None => vec![one(&intent["sell"])],
    };
    let asking = one(&intent["sell"]);
    let cosigner = intent["sell"]["cosigner"]
      .as_str()
      .and_then(|key| key.parse::<XOnlyPublicKey>().ok());
    // what they come to together must be what is said of all of them
    let together = askings
      .iter()
      .try_fold(0u64, |sum, asking| sum.checked_add(asking.receive));
    let gives = askings
      .iter()
      .flat_map(|asking| asking.give.clone())
      .collect::<Vec<String>>();
    let said = match cosigner {
      _ if asked.len() != askings.len() * 3 || askings.is_empty() => Err(Error::Refused(
        "it is not a sale this wallet knows how to put up".into(),
      )),
      _ if together != Some(asking.receive) || gives != asking.give => Err(Error::Refused(
        "what it says of each thing does not come to what it says of all of them".into(),
      )),
      // each thing once, each coin of ours in one sale only: two sales of one thing at two prices would be shown
      // as one sale at their sum, and the cheaper one could be taken
      _ if gives
        .iter()
        .enumerate()
        .any(|(at, id)| gives[..at].contains(id))
        || asked.chunks(3).enumerate().any(|(at, three)| {
          let own = facts_of(&facts, three);
          asked.chunks(3).take(at).any(|before| {
            facts_of(&facts, before)
              .iter()
              .any(|fact| own.iter().any(|known| known.outpoint == fact.outpoint))
          })
        }) =>
      {
        Err(Error::Refused(
          "it sells one thing, or one coin, more than once".into(),
        ))
      }
      // several at once are one price each, which the sheet says: never one cheap among dear ones under one total
      _ if askings
        .iter()
        .any(|each| each.receive != askings[0].receive) =>
      {
        Err(Error::Refused(
          "the things are not each sold for the same amount".into(),
        ))
      }
      Some(cosigner) => asked
        .chunks(3)
        .zip(&askings)
        .try_for_each(|(three, asking)| {
          let [moves, terms, back] = three else {
            unreachable!("chunks of three")
          };
          consigning(
            wallet,
            &moves.tx,
            &terms.tx,
            &facts_of(&facts, three),
            cosigner,
            asking,
            limits.most_move_fee,
          )
          .and_then(|(_, placed)| returning(wallet, &back.tx, &placed, limits.most_move_fee))
        }),
      None => Err(Error::Refused(
        "it is not a sale this wallet knows how to put up".into(),
      )),
    };
    let mine = || facts.iter().filter(|coin| ours(&coin.output.script_pubkey));
    let held = mine()
      .flat_map(|coin| coin.things.iter().map(|thing| thing.id.clone()))
      .collect::<Vec<String>>();
    let runes = mine()
      .flat_map(|coin| coin.runes.clone())
      .collect::<Vec<Held>>();
    let mut shown = things(&held);
    shown.extend(runes.iter().map(
      |held| json!({ "id": held.rune, "label": context.rune_label(&held.rune, held.amount) }),
    ));
    let view = json!({
      "does": "sell", "things": shown, "fee": 0, "payments": [], "amount": asking.receive,
      "each": (askings.len() > 1).then(|| askings[0].receive),
      "refused": said.as_ref().err().map(|why| why.to_string()),
    });
    let signing = cosigner
      .filter(|_| said.is_ok())
      .map(|cosigner| Signing::Sell {
        facts,
        cosigner,
        askings,
      });
    return Ok((view, signing, ids));
  }

  // a purchase: the last of them, with whatever it stands on before it
  let asking = Buying {
    get: list(&intent["buy"]["get"]),
    runes: runes_in(&intent["buy"]["runes"]),
    pay: intent["buy"]["pay"].as_u64().unwrap_or(0),
  };
  let txs = asked
    .into_iter()
    .map(|asked| asked.tx)
    .collect::<Vec<Transaction>>();
  let Some((tx, before)) = txs.split_last() else {
    return no("Not signed: there is nothing in it to sign".into());
  };
  let worked = effect(&txs, &facts, ours);
  // what each input spends: a coin the chain has, or an output of a transaction before this one
  let made = |outpoint: OutPoint| {
    let from = before
      .iter()
      .find(|tx| tx.compute_txid() == outpoint.txid)?;
    from.output.get(outpoint.vout as usize).cloned()
  };
  let spent = |input: &TxIn| {
    let known = facts
      .iter()
      .find(|coin| coin.outpoint == input.previous_output);
    known
      .map(|coin| coin.output.clone())
      .or_else(|| made(input.previous_output))
  };
  let spent = tx.input.iter().map(spent).collect::<Option<Vec<TxOut>>>();
  let said = worked
    .as_ref()
    .map_err(|why| why.to_string())
    .and_then(|effect| buying(effect, &asking, limits.most_fee).map_err(|why| why.to_string()))
    .and_then(|()| match intent["buy"]["ltc20"].is_object() {
      true => landing(tx, spent.as_deref(), &facts, &asking.get, context),
      false => Ok(()),
    });
  let paid = tx.output.iter().filter(|pays| !ours(&pays.script_pubkey));
  let payments = paid.map(|pays| {
    let address = address_of(&pays.script_pubkey, limits.network).unwrap_or_default();
    json!({ "to": address, "name": context.payee(&pays.script_pubkey), "amount": pays.value.to_sat() })
  });
  // one line a recipient: a purchase of several lots from one seller pays them once a lot
  let mut merged: Vec<Value> = Vec::new();
  for payment in payments {
    match merged.iter_mut().find(|known| known["to"] == payment["to"]) {
      Some(known) => {
        known["amount"] =
          json!(known["amount"].as_u64().unwrap_or(0) + payment["amount"].as_u64().unwrap_or(0))
      }
      None => merged.push(payment),
    }
  }
  let mut shown = worked
    .as_ref()
    .map_or(Vec::new(), |effect| things(&effect.arriving));
  let arriving = worked
    .as_ref()
    .map_or(Vec::new(), |effect| effect.runes_arriving.clone());
  shown.extend(
    arriving
      .iter()
      .map(|held| json!({ "id": held.rune, "label": context.rune_label(&held.rune, held.amount) })),
  );
  let view = json!({
    "does": "buy",
    "things": shown,
    "amount": worked.as_ref().map_or(0, |effect| effect.pays),
    "fee": worked.as_ref().map_or(0, |effect| effect.fee),
    "payments": merged,
    "refused": said.as_ref().err(),
  });
  let signing = spent.filter(|_| said.is_ok()).map(|spent| Signing::Buy {
    tx: tx.clone(),
    spent,
  });
  Ok((view, signing, ids))
}

/// Where LTC-20 transfers bought land: each on output 1, the wallet's own, where the index credits it (the first
/// output whose running total passes the transfer's place among the inputs, ordinal order). A transfer landing
/// anywhere else, change of the wallet's included, is refused: an LTC-20 purchase is laid out to put them there.
/// Output 0 is the wallet's too (the two coins in front, back as one): the index takes the address from its list of
/// outputs that have one, so an OP_RETURN there would slip it to output 2's, and it reads a transfer at input 0, or
/// one past its coin's first sat, as landing on output 0.
fn landing(
  tx: &Transaction,
  spent: Option<&[TxOut]>,
  facts: &[Spent],
  get: &[String],
  context: &dyn Context,
) -> Result<(), String> {
  let Some(spent) = spent else {
    return Err("Not signed: it spends a coin nobody can say anything of".into());
  };
  let zero = tx.output.first();
  let one = tx
    .output
    .get(1)
    .filter(|one| context.ours(&one.script_pubkey))
    .filter(|_| zero.is_some_and(|zero| context.ours(&zero.script_pubkey)))
    .ok_or("Not signed: the transfers it buys don't come to this wallet")?;
  let ends = tx
    .output
    .iter()
    .scan(0u64, |sum, output| {
      *sum += output.value.to_sat();
      Some(*sum)
    })
    .collect::<Vec<u64>>();
  let mut before = 0u64;
  let mut landed = Vec::new();
  for (input, output) in tx.input.iter().zip(spent) {
    let coin = facts
      .iter()
      .find(|coin| coin.outpoint == input.previous_output);
    for thing in coin.into_iter().flat_map(|coin| &coin.things) {
      if !get.contains(&thing.id) {
        continue;
      }
      let at = before + thing.offset;
      let lands = ends.iter().position(|end| *end > at);
      if lands != Some(1) {
        return Err(format!(
          "Not signed: {} wouldn't land on the output that comes to this wallet ({} litoshis), where the index credits it",
          thing.id,
          one.value.to_sat()
        ));
      }
      landed.push(thing.id.clone());
    }
    before += output.value.to_sat();
  }
  match get.iter().all(|id| landed.contains(id)) {
    true => Ok(()),
    false => Err("Not signed: a transfer it names isn't on a coin it spends".into()),
  }
}

/// An LTC-20 listing (`list`) or its end (`cancel`), judged: one transaction of one input and one output. The input is
/// a coin of the wallet's holding the transfer named and nothing else (no other inscription, no runes). A listing is
/// signed SIGHASH_SINGLE|ANYONECANPAY, and its output pays exactly `receive` to the wallet itself: whoever spends the
/// coin pays the seller that. A cancel is signed whole, its output the coin's own address (`to`), less the fee it says,
/// at most a move's (`most_move_fee`). What the index says of the transfer is checked apart (asks.rs).
fn own_coin(
  does: &str,
  asked: &[Asked],
  facts: &[Spent],
  said: &Value,
  context: &dyn Context,
  limits: Limits,
) -> (Value, Option<Signing>) {
  let give = list(&said["give"]);
  let ltc20 = &said["ltc20"];
  let receive = said["receive"].as_u64().unwrap_or(0);
  let shown = give
    .iter()
    .map(|id| json!({ "id": id, "label": context.label(id) }))
    .collect::<Vec<Value>>();
  let judged = (|| -> Result<(u64, Transaction, Vec<TxOut>), String> {
    let [one] = asked else {
      return Err(format!("Not signed: an LTC-20 {does} is one transaction"));
    };
    let tx = &one.tx;
    if tx.input.len() != 1 || tx.output.len() != 1 {
      return Err(format!(
        "Not signed: an LTC-20 {does} spends one coin into one output"
      ));
    }
    let [id] = &give[..] else {
      return Err(format!("Not signed: an LTC-20 {does} names one transfer"));
    };
    if !ltc20["tick"].is_string() || !ltc20["amount"].is_string() {
      return Err(format!(
        "Not signed: an LTC-20 {does} says the transfer's tick and amount"
      ));
    }
    let coin = facts
      .iter()
      .find(|fact| fact.outpoint == tx.input[0].previous_output)
      .ok_or("Not signed: the coin it spends isn't on the chain")?;
    if !context.ours(&coin.output.script_pubkey) {
      return Err("Not signed: the coin it spends isn't this wallet's".into());
    }
    if coin.things.len() != 1 || coin.things[0].id != *id || !coin.runes.is_empty() {
      return Err(format!(
        "Not signed: the coin it spends holds something besides {id}, or not {id}"
      ));
    }
    let out = &tx.output[0];
    let holds = one.holds.first().copied().flatten();
    match does {
      "list" => {
        if holds != Some(Holds::Pair) {
          return Err(
            "Not signed: a listing is signed for its coin and its price alone (SIGHASH_SINGLE|ANYONECANPAY)"
              .into(),
          );
        }
        if receive == 0 || !context.ours(&out.script_pubkey) || out.value.to_sat() != receive {
          return Err(format!(
            "Not signed: the listing doesn't pay {receive} litoshis to this wallet"
          ));
        }
        // the coin goes to whoever buys it: as a co-signed sale's terms (effect::selling), the payout is more
        if receive <= coin.output.value.to_sat() {
          return Err(
            "Not signed: the coin it offers holds more money than it would be paid".into(),
          );
        }
        Ok((0, tx.clone(), vec![coin.output.clone()]))
      }
      _ => {
        if holds == Some(Holds::Pair) {
          return Err("Not signed: a cancel is signed whole".into());
        }
        let to = address_of(&coin.output.script_pubkey, limits.network);
        if out.script_pubkey != coin.output.script_pubkey || said["to"].as_str() != to.as_deref() {
          return Err("Not signed: a cancel sends the transfer back to its own address".into());
        }
        let fee = coin
          .output
          .value
          .to_sat()
          .checked_sub(out.value.to_sat())
          .ok_or("Not signed: it pays out more than the coin holds")?;
        if Some(fee) != said["fee"].as_u64() {
          return Err(format!(
            "Not signed: it gives the network {fee} litoshis, not what it says"
          ));
        }
        if fee > limits.most_move_fee {
          return Err(format!(
            "Not signed: it gives the network {fee} litoshis, more than the {} a transfer's move may",
            limits.most_move_fee
          ));
        }
        if out.value.to_sat() < crate::address::dust_limit(&out.script_pubkey) {
          return Err("Not signed: what comes back would be too little to relay".into());
        }
        Ok((fee, tx.clone(), vec![coin.output.clone()]))
      }
    }
  })();
  let view = json!({
    "does": does, "things": shown, "amount": if does == "list" { receive } else { 0 },
    "fee": judged.as_ref().map_or(0, |(fee, ..)| *fee), "payments": [], "ltc20": ltc20,
    "refused": judged.as_ref().err(),
  });
  let signing = judged.ok().map(|(_, tx, spent)| match does {
    "list" => Signing::List { tx, spent },
    _ => Signing::Cancel { tx, spent },
  });
  (view, signing)
}

/// The ids in a list of them, as the intent gives them.
fn list(list: &Value) -> Vec<String> {
  let list = list
    .as_array()
    .into_iter()
    .flatten()
    .filter_map(Value::as_str);
  list.map(String::from).collect()
}

/// Runes, as the intent gives them: `[{ "rune": "MOON•ROCKET", "amount": "8500000" }]` (the amount as text, or as a
/// number when it is small).
pub fn runes_in(list: &Value) -> Vec<Held> {
  let list = list.as_array().into_iter().flatten();
  let held = list.map(|held| Held {
    rune: held["rune"].as_str().unwrap_or_default().into(),
    amount: held["amount"]
      .as_str()
      .and_then(|amount| amount.parse().ok())
      .or_else(|| held["amount"].as_u64().map(u128::from))
      .unwrap_or(0),
  });
  held.collect()
}

/// The coins of `facts` that any of `three` spends.
fn facts_of(facts: &[Spent], three: &[Asked]) -> Vec<Spent> {
  let spends = |fact: &&Spent| {
    three.iter().any(|asked| {
      asked
        .tx
        .input
        .iter()
        .any(|input| input.previous_output == fact.outpoint)
    })
  };
  facts.iter().filter(spends).cloned().collect()
}

/// The amounts of runes a wallet's reason gives, as "8500000 MOON•ROCKET•FUEL": each amount and rune.
fn runes_said(said: &str) -> Vec<(u128, String)> {
  let words = said.split([' ', ',']).collect::<Vec<&str>>();
  let rune = |word: &str| {
    word.chars().all(|c| c.is_ascii_uppercase() || c == '•')
      && word.contains(|c: char| c.is_ascii_uppercase())
  };
  let pairs = words
    .windows(2)
    .filter_map(|pair| Some((pair[0].parse::<u128>().ok()?, pair[1])));
  pairs
    .filter(|(_, word)| rune(word))
    .map(|(amount, word)| (amount, word.to_string()))
    .collect()
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{address::script_for, effect::Thing},
    bitcoin::{
      Amount, Psbt, Sequence, TapSighashType, Txid, Witness, absolute::LockTime, hashes::Hash,
      psbt::PsbtSighashType, transaction::Version,
    },
  };

  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  const TRANSFER: &str = "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffi0";

  fn wallets() -> (Wallet, Wallet) {
    let seller = crate::keys::WalletOptions {
      account: 1,
      ..Default::default()
    };
    (
      Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap(),
      Wallet::from_mnemonic_with(PHRASE, Network::Regtest, &seller).unwrap(),
    )
  }

  fn to(address: &str, value: u64) -> TxOut {
    TxOut {
      value: Amount::from_sat(value),
      script_pubkey: script_for(address, Network::Regtest).unwrap(),
    }
  }

  fn coin(n: u8, output: TxOut, things: &[&str]) -> Spent {
    Spent {
      outpoint: OutPoint {
        txid: Txid::from_byte_array([n; 32]),
        vout: 0,
      },
      output,
      things: things
        .iter()
        .map(|id| Thing {
          id: (*id).into(),
          offset: 0,
        })
        .collect(),
      runes: Vec::new(),
    }
  }

  fn spending(coins: &[&Spent], outputs: Vec<TxOut>) -> Transaction {
    Transaction {
      version: Version::TWO,
      lock_time: LockTime::ZERO,
      input: coins
        .iter()
        .map(|coin| TxIn {
          previous_output: coin.outpoint,
          script_sig: ScriptBuf::new(),
          sequence: Sequence::ENABLE_RBF_NO_LOCKTIME,
          witness: Witness::new(),
        })
        .collect(),
      output: outputs,
    }
  }

  fn context(wallet: &Wallet, coins: &[Spent]) -> Gathered {
    let ours = [wallet.receive(0), wallet.receive(1), wallet.change(0)]
      .iter()
      .map(|key| script_for(&key.address, Network::Regtest).unwrap())
      .collect();
    Gathered {
      facts: coins
        .iter()
        .map(|coin| (coin.outpoint, Some(coin.clone())))
        .collect(),
      ours,
      ..Gathered::default()
    }
  }

  const LIMITS: Limits = Limits {
    network: Network::Regtest,
    most_fee: 20_000,
    most_move_fee: 1_000,
  };

  /// Whose address the mirror's LTC-20 index credits a transfer spent at input `input` of `tx` with (the fork's
  /// src/index/ni/ltc20.rs, `landing` and index_block): output 0 from input 0, else the first output whose values add
  /// up past the inputs' before it; then that output's place in the list of outputs that have an address, OP_RETURNs
  /// left out of it, so the count can slip.
  fn credited(tx: &Transaction, spent: &[u64], input: usize) -> Option<String> {
    let before = spent[..input].iter().sum::<u64>();
    let mut sum = 0;
    let vout = match input {
      0 => 0,
      _ => tx.output.iter().position(|output| {
        sum += output.value.to_sat();
        sum > before
      })?,
    };
    let addresses = tx
      .output
      .iter()
      .filter_map(|output| address_of(&output.script_pubkey, Network::Regtest))
      .collect::<Vec<String>>();
    addresses.get(vout).cloned()
  }

  /// An LTC-20 purchase laid out as the Market lays one out (two small coins in front, the listing, the money), and
  /// the same with an OP_RETURN of nothing put first: the transfer's sat still lands on output 1, the wallet's, but the
  /// index counts the outputs that have an address, so it credits output 2's, the seller's payout.
  #[test]
  fn an_ltc20_purchase_is_signed_only_where_the_index_credits_the_wallet() {
    let (buyer, seller) = wallets();
    let coins = [
      coin(1, to(&buyer.receive(0).address, 5_000), &[]),
      coin(2, to(&buyer.receive(0).address, 6_000), &[]),
      coin(3, to(&seller.receive(1).address, 10_000), &[TRANSFER]),
      coin(4, to(&buyer.receive(0).address, 300_000), &[]),
    ];
    let values = coins
      .iter()
      .map(|coin| coin.output.value.to_sat())
      .collect::<Vec<u64>>();
    let judged = |outputs: Vec<TxOut>, pay: u64| {
      let tx = spending(&coins.iter().collect::<Vec<&Spent>>(), outputs);
      let psbt = Psbt::from_unsigned_tx(tx.clone()).unwrap().serialize();
      let intent = json!({ "buy": { "get": [TRANSFER], "pay": pay,
        "ltc20": { "tick": "nosh", "amount": "120" } } });
      let (view, _) = judge(&buyer, &[psbt], &intent, &context(&buyer, &coins), LIMITS).unwrap();
      (view, credited(&tx, &values, 2))
    };

    let (honest, to_whom) = judged(
      vec![
        to(&buyer.receive(0).address, 11_000),
        to(&buyer.receive(1).address, 10_000),
        to(&seller.receive(0).address, 50_000),
        to(&buyer.change(0).address, 249_000),
      ],
      51_000,
    );
    assert_eq!(honest["refused"], Value::Null, "{honest}");
    assert_eq!(to_whom, Some(buyer.receive(1).address));

    let (slipped, to_whom) = judged(
      vec![
        TxOut {
          value: Amount::ZERO,
          script_pubkey: ScriptBuf::from_bytes(vec![0x6a]),
        },
        to(&buyer.receive(1).address, 21_000),
        to(&seller.receive(0).address, 50_000),
        to(&buyer.change(0).address, 249_000),
      ],
      62_000,
    );
    assert_eq!(to_whom, Some(seller.receive(0).address));
    assert_eq!(
      slipped["refused"], "Not signed: the transfers it buys don't come to this wallet",
      "{slipped}"
    );
  }

  /// An LTC-20 listing pays the seller more than the transfer's own coin holds, as a co-signed sale's terms must
  /// (effect::selling): the coin goes to whoever buys it, so a payout under it gives money away.
  #[test]
  fn an_ltc20_listing_pays_more_than_its_coin_holds() {
    let (wallet, _) = wallets();
    let held = coin(5, to(&wallet.receive(1).address, 10_000), &[TRANSFER]);
    let listed = |receive: u64| {
      let tx = spending(&[&held], vec![to(&wallet.receive(0).address, receive)]);
      let mut psbt = Psbt::from_unsigned_tx(tx).unwrap();
      psbt.inputs[0].sighash_type = Some(PsbtSighashType::from(
        TapSighashType::SinglePlusAnyoneCanPay,
      ));
      let intent = json!({ "list": { "give": [TRANSFER], "receive": receive,
        "ltc20": { "tick": "nosh", "amount": "120" } } });
      let context = context(&wallet, std::slice::from_ref(&held));
      let (view, signing) = judge(&wallet, &[psbt.serialize()], &intent, &context, LIMITS).unwrap();
      (view["refused"].clone(), signing.is_some())
    };
    assert_eq!(listed(96_000), (Value::Null, true));
    assert_eq!(
      listed(4_000),
      (
        json!("Not signed: the coin it offers holds more money than it would be paid"),
        false
      )
    );
  }

  #[test]
  fn runes_are_read_as_the_intent_gives_them() {
    let held = runes_in(
      &json!([{ "rune": "MOON•ROCKET", "amount": "8500000" }, { "rune": "A", "amount": 3 }]),
    );
    assert_eq!(
      held,
      vec![
        Held {
          rune: "MOON•ROCKET".into(),
          amount: 8_500_000
        },
        Held {
          rune: "A".into(),
          amount: 3
        }
      ]
    );
    assert_eq!(
      runes_said("it would take 8500000 MOON•ROCKET, 2 A from this wallet"),
      vec![(8_500_000, "MOON•ROCKET".into()), (2, "A".into())]
    );
  }
}
