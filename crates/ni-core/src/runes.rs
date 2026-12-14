// Runes, with ord's own code: the fork's `ordinals` crate enciphers and deciphers every runestone here, so what this
// wallet builds is what ord indexes. That crate has Litecoin's values (packages/ord/ord/LITECOIN.md): the first rune
// at block 2,675,600, and the unlock schedule of names from there.
//
//   mint   inputs: funding coins (largest first)        outputs: 0 the minted runes, with their postage,
//                                                                1 change (unless dust),
//                                                                then the tip (only with one),
//                                                                then the runestone (OP_RETURN OP_13 …)
//   send   inputs: the wallet's outputs holding the     outputs: 0 the runestone: an edict for each recipient, its
//                  rune (none with an inscription on             amount to its output, and a pointer to output 1
//                  it), then funding coins (largest              for every other rune,
//                  first)                                        1 the runes that stay, at the wallet, with postage,
//                                                                2… each recipient's runes, with their postage, in
//                                                                   the order given (one recipient: output 2 only),
//                                                                then change (unless dust)
//
// No transaction this wallet signs may burn runes by accident (check_tx): its runestone must be one ord reads as a
// runestone, never a cenotaph, and must say where its runes go: a pointer to an output that is there and can hold
// them. Coins and parents that hold runes are never spent (chain.rs lists cardinal coins only; plans.rs refuses such
// a parent), so runes leave only by a send (send.rs, plan_rune_send), as `ord wallet send` moves them.

use {
  crate::{
    chain::split_outpoint,
    clients::{OrdOutput, RuneInfo},
    error::{Error, Result},
    tx::Utxo,
  },
  bitcoin::{ScriptBuf, Transaction},
  ordinals::{Artifact, Edict, RuneId, Runestone},
  serde::Serialize,
};

/// What the wallet holds of one rune: the amount on all its outputs together, and each output holding it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneBalance {
  /// its spaced name, as ord writes it
  pub rune: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub symbol: Option<char>,
  pub divisibility: u8,
  /// in the rune's own units ("12.5"), as ord writes a pile
  pub amount: String,
  pub coins: Vec<RuneCoin>,
}

/// One output of the wallet's holding a rune.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuneCoin {
  pub outpoint: String,
  /// in the rune's own units
  pub amount: String,
  /// it holds this rune and nothing else (no other rune, no inscription): a lot the Market can sell whole
  pub lot: bool,
  #[serde(skip_serializing_if = "std::ops::Not::not")]
  pub frozen: bool,
}

/// An output of the wallet holding runes, as ord lists it: what a send may spend (send.rs, plan_rune_send).
#[derive(Clone, Debug, PartialEq)]
pub struct RunicOutput {
  pub utxo: Utxo,
  /// every rune on it, by its spaced name as ord writes it, with the amount in its smallest unit
  pub runes: Vec<(String, u128)>,
  /// the inscriptions on it; None when the index can't say. Either way, one with any is never spent
  pub inscriptions: Option<Vec<String>>,
}

impl RunicOutput {
  /// One from ord's /output or /outputs: None when it holds no runes, or when what it holds can't be read exactly (an
  /// amount past 64 bits arrives as a number that lost digits). An output nobody can say all of is never spent.
  pub fn of(output: &OrdOutput) -> Option<Self> {
    let (txid, vout) = split_outpoint(&output.outpoint).ok()?;
    let mut runes = Vec::new();
    for (rune, pile) in output.runes.as_ref()? {
      let amount = &pile["amount"];
      let amount = amount
        .as_u64()
        .map(u128::from)
        .or_else(|| amount.as_str().and_then(|amount| amount.parse().ok()))?;
      runes.push((rune.clone(), amount));
    }
    if runes.is_empty() {
      return None;
    }
    runes.sort();
    Some(Self {
      utxo: Utxo {
        txid: txid.parse().ok()?,
        vout,
        value: output.value,
        address: output.address.clone()?,
      },
      runes,
      inscriptions: output.inscriptions.clone(),
    })
  }

  /// How much of `rune` (its name, spacers or not) it holds, in its smallest unit.
  pub fn holds(&self, rune: &str) -> u128 {
    self
      .runes
      .iter()
      .filter(|(name, _)| same_rune(name, rune))
      .map(|(_, amount)| *amount)
      .fold(0, u128::saturating_add)
  }

  /// Nothing on it but runes: an index that says it holds no inscription.
  pub fn bare(&self) -> bool {
    self.inscriptions.as_ref().is_some_and(Vec::is_empty)
  }
}

/// Whether two names are the same rune: its letters, whatever the spacers.
pub fn same_rune(a: &str, b: &str) -> bool {
  let letters = |name: &str| {
    name
      .chars()
      .filter(char::is_ascii_uppercase)
      .collect::<String>()
  };
  letters(a) == letters(b)
}

/// The runestone of a mint: one mint of `id`, to output 0.
pub fn mint_runestone(id: RuneId) -> ScriptBuf {
  Runestone {
    mint: Some(id),
    pointer: Some(0),
    ..Runestone::default()
  }
  .encipher()
}

/// The most mints one plan makes (Ni::plan_rune_mint_repeat), UniSat's repeat mint in a wallet that signs each one: a
/// runestone mints once, so these are as many transactions, CHAIN_TXS a block (ni.rs), so a hundred go out over five.
pub const MOST_MINTS: u32 = 100;

/// The rune a transaction's runestone mints, as ord reads it: None for no runestone, a cenotaph, or one without a mint.
pub fn minted_by(tx: &Transaction) -> Option<RuneId> {
  match Runestone::decipher(tx)? {
    Artifact::Runestone(runestone) => runestone.mint,
    Artifact::Cenotaph(_) => None,
  }
}

/// How many mints of a rune are left by ord's count (its cap less the mints in a block), as ord's mintable reads its
/// terms: no cap is none. None when ord's numbers don't read as whole numbers.
pub fn mints_left(info: &RuneInfo) -> Option<u128> {
  let whole = |number: &serde_json::Number| number.to_string().parse::<u128>().ok();
  let cap = match info
    .entry
    .terms
    .as_ref()
    .and_then(|terms| terms.cap.as_ref())
  {
    Some(cap) => whole(cap)?,
    None => 0,
  };
  let mints = match &info.entry.mints {
    Some(mints) => whole(mints)?,
    None => 0,
  };
  Some(cap.saturating_sub(mints))
}

/// The runestone of a send, as `ord wallet send` makes it for one recipient and `ord wallet split` for several: an
/// edict for each recipient, giving its amount of `id` to output 2, 3, … in turn, and every other rune of the inputs
/// (and what is left of this one) to output 1, the wallet's own. ord leaves that to the default (the first output that
/// isn't an OP_RETURN); here it is said with a pointer, so check_tx sees where they go. ord sorts edicts by rune id
/// only, and keeps their order otherwise, so each recipient's edict names its own output.
pub fn send_runestone(id: RuneId, amounts: &[u128]) -> ScriptBuf {
  Runestone {
    edicts: amounts
      .iter()
      .enumerate()
      .map(|(i, &amount)| Edict {
        id,
        amount,
        output: u32::try_from(i + 2).unwrap_or(u32::MAX),
      })
      .collect(),
    pointer: Some(1),
    ..Runestone::default()
  }
  .encipher()
}

/// An amount of a rune in its own units ("12.5") in its smallest unit, by its divisibility, as ord reads one
/// (Decimal): zeros at the end of the decimals don't count. Refused: more decimals than the rune has, zero, or text
/// that isn't an amount.
pub fn parse_amount(text: &str, divisibility: u8, rune: &str) -> Result<u128> {
  let bad = || Error::invalid(format!("\"{text}\" is not an amount of {rune} (like 12.5)"));
  let trimmed = text.trim();
  let (whole, decimals) = trimmed.split_once('.').unwrap_or((trimmed, ""));
  if (whole.is_empty() && decimals.is_empty())
    || !whole
      .bytes()
      .chain(decimals.bytes())
      .all(|b| b.is_ascii_digit())
  {
    return Err(bad());
  }
  let decimals = decimals.trim_end_matches('0');
  let places = usize::from(divisibility);
  if decimals.len() > places {
    return Err(Error::invalid(format!(
      "{rune} has {divisibility} decimal{}, and \"{trimmed}\" has more",
      if divisibility == 1 { "" } else { "s" }
    )));
  }
  let too_much = || Error::invalid(format!("\"{trimmed}\" is more {rune} than there can be"));
  let scale = 10u128
    .checked_pow(u32::from(divisibility))
    .ok_or_else(too_much)?;
  let whole = match whole {
    "" => 0,
    digits => digits.parse::<u128>().map_err(|_| too_much())?,
  };
  let decimals = match format!("{decimals:0<places$}") {
    digits if digits.is_empty() => 0,
    digits => digits.parse::<u128>().map_err(|_| bad())?,
  };
  let amount = whole
    .checked_mul(scale)
    .and_then(|whole| whole.checked_add(decimals))
    .ok_or_else(too_much)?;
  if amount == 0 {
    return Err(Error::invalid(format!(
      "\"{trimmed}\" is not a positive amount"
    )));
  }
  Ok(amount)
}

/// An amount in a rune's smallest unit, in its own units ("12.5"), as ord writes a pile.
pub fn format_amount(amount: u128, divisibility: u8) -> String {
  let Some(scale) = 10u128.checked_pow(u32::from(divisibility)) else {
    return amount.to_string();
  };
  let (whole, decimals) = (amount / scale, amount % scale);
  if decimals == 0 {
    return whole.to_string();
  }
  let decimals = format!("{decimals:0>width$}", width = usize::from(divisibility));
  format!("{whole}.{}", decimals.trim_end_matches('0'))
}

/// A rune's id (`<block>:<tx>`), as ord gives it.
pub fn rune_id(id: &str) -> Result<RuneId> {
  id.parse()
    .map_err(|_| Error::invalid(format!("{id} is not a rune id (like 2675600:1)")))
}

/// Refuses a transaction that would burn runes: a runestone ord reads as a cenotaph, or one whose runes have nowhere
/// said to go. A transaction without a runestone passes: it moves no runes this wallet put in it.
pub fn check_tx(tx: &Transaction) -> Result<()> {
  let burns = |why: &str| {
    Err(Error::bug(format!(
      "the transaction would burn runes ({why}): it is not sent"
    )))
  };
  let holds = |output: u32| {
    tx.output
      .get(output as usize)
      .is_some_and(|out| !out.script_pubkey.is_op_return())
  };
  match Runestone::decipher(tx) {
    None => Ok(()),
    Some(Artifact::Cenotaph(cenotaph)) => burns(&match cenotaph.flaw {
      Some(flaw) => format!("a cenotaph: {flaw}"),
      None => "a cenotaph".into(),
    }),
    Some(Artifact::Runestone(runestone)) => {
      match runestone.pointer {
        None => return burns("its runestone has no pointer"),
        Some(pointer) if !holds(pointer) => {
          return burns("its runestone points at an output that can't hold them");
        }
        Some(_) => {}
      }
      if runestone.edicts.iter().any(|edict| !holds(edict.output)) {
        return burns("an edict sends them to an output that can't hold them");
      }
      Ok(())
    }
  }
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::tx::{tx_out, unsigned},
    bitcoin::{OutPoint, TxOut, opcodes, script::Builder},
    ordinals::Edict,
  };

  fn tx(outputs: Vec<TxOut>) -> Transaction {
    unsigned(&[OutPoint::null()], outputs)
  }

  fn coin() -> TxOut {
    let script = Builder::new()
      .push_opcode(opcodes::all::OP_PUSHNUM_1)
      .push_slice([7; 32])
      .into_script();
    tx_out(&script, 10_000)
  }

  fn stone(runestone: Runestone) -> TxOut {
    tx_out(&runestone.encipher(), 0)
  }

  #[test]
  fn a_mint_is_a_runestone_ord_reads_back() {
    let id = rune_id("2675600:1").unwrap();
    assert!(rune_id("UNCOMMON").is_err());
    let mint = tx(vec![coin(), coin(), tx_out(&mint_runestone(id), 0)]);
    assert_eq!(
      Runestone::decipher(&mint),
      Some(Artifact::Runestone(Runestone {
        mint: Some(id),
        pointer: Some(0),
        ..Runestone::default()
      }))
    );
    check_tx(&mint).unwrap();
    // no runestone at all: nothing of ours to burn
    check_tx(&tx(vec![coin()])).unwrap();
    // what a repeat mint's follower reads back: the rune it mints, and nothing from a send or no runestone
    assert_eq!(minted_by(&mint), Some(id));
    assert_eq!(
      minted_by(&tx(vec![
        tx_out(&send_runestone(id, &[5]), 0),
        coin(),
        coin()
      ])),
      None
    );
    assert_eq!(minted_by(&tx(vec![coin()])), None);
  }

  #[test]
  fn mints_left_by_ords_count() {
    let info = |terms: serde_json::Value, mints: serde_json::Value| -> RuneInfo {
      serde_json::from_value(serde_json::json!({ "id": "2675600:1", "mintable": true,
        "entry": { "spaced_rune": "A•B", "divisibility": 0, "mints": mints, "terms": terms } }))
      .unwrap()
    };
    assert_eq!(
      mints_left(&info(
        serde_json::json!({ "amount": 1, "cap": 1000 }),
        7.into()
      )),
      Some(993)
    );
    // past 64 bits, ord's u128 arrives as a number that lost digits: not read, so no repeat is checked against it
    assert_eq!(
      mints_left(&info(
        serde_json::from_str(r#"{ "cap": 340282366920938463463374607431768211455 }"#).unwrap(),
        0.into()
      )),
      None
    );
    // no cap, as ord's mintable reads it, is none; more mints than the cap is none
    assert_eq!(
      mints_left(&info(serde_json::json!({ "amount": 1 }), 0.into())),
      Some(0)
    );
    assert_eq!(
      mints_left(&info(serde_json::Value::Null, 0.into())),
      Some(0)
    );
    assert_eq!(
      mints_left(&info(serde_json::json!({ "cap": 5 }), 9.into())),
      Some(0)
    );
    // a number that isn't whole
    assert_eq!(
      mints_left(&info(serde_json::json!({ "cap": 5.5 }), 0.into())),
      None
    );
  }

  #[test]
  fn nothing_that_burns_runes_is_signed() {
    let id = rune_id("2675600:1").unwrap();
    let refused = |outputs: Vec<TxOut>, why: &str| {
      let error = check_tx(&tx(outputs)).unwrap_err().to_string();
      assert!(error.contains("would burn runes"), "{error}");
      assert!(error.contains(why), "{error}");
    };
    // a cenotaph: OP_RETURN OP_13 with a payload that isn't a runestone (an opcode where a push must be)
    let broken = Builder::new()
      .push_opcode(opcodes::all::OP_RETURN)
      .push_opcode(opcodes::all::OP_PUSHNUM_13)
      .push_opcode(opcodes::all::OP_VERIFY)
      .into_script();
    refused(vec![coin(), tx_out(&broken, 0)], "cenotaph");
    // a mint that doesn't say where the runes go
    let unpointed = Runestone {
      mint: Some(id),
      ..Runestone::default()
    };
    refused(vec![coin(), stone(unpointed)], "no pointer");
    // a pointer at the runestone itself: an OP_RETURN holds nothing
    let at_itself = Runestone {
      mint: Some(id),
      pointer: Some(1),
      ..Runestone::default()
    };
    refused(vec![coin(), stone(at_itself)], "can't hold them");
    // an edict to the runestone's own output
    let edict = Runestone {
      edicts: vec![Edict {
        id,
        amount: 1,
        output: 1,
      }],
      pointer: Some(0),
      ..Runestone::default()
    };
    refused(vec![coin(), stone(edict)], "an edict");
    // a pointer past the outputs is a cenotaph to ord
    let past = Runestone {
      mint: Some(id),
      pointer: Some(5),
      ..Runestone::default()
    };
    refused(vec![coin(), stone(past)], "would burn runes");
  }

  #[test]
  fn a_send_says_where_every_rune_goes() {
    let id = rune_id("2675600:1").unwrap();
    let send = tx(vec![
      tx_out(&send_runestone(id, &[1_250]), 0),
      coin(),
      coin(),
      coin(),
    ]);
    assert_eq!(
      Runestone::decipher(&send),
      Some(Artifact::Runestone(Runestone {
        edicts: vec![Edict {
          id,
          amount: 1_250,
          output: 2,
        }],
        pointer: Some(1),
        ..Runestone::default()
      }))
    );
    check_tx(&send).unwrap();
    // without the recipient's output, the edict points past the outputs: a cenotaph, never signed
    let short = tx(vec![tx_out(&send_runestone(id, &[1_250]), 0), coin()]);
    assert!(check_tx(&short).is_err());
  }

  #[test]
  fn a_send_to_several_is_never_a_cenotaph() {
    // as ord reads it: the edicts in the order given, each to its own output from 2 on, the rest by the pointer
    for id in ["2675600:1", "840000:16383", "1:0"] {
      let id = rune_id(id).unwrap();
      for amounts in [
        vec![1],
        vec![250, 1_000_000, 5],
        vec![u128::MAX, u128::MAX - 1],
        (1..=12).collect::<Vec<u128>>(),
      ] {
        let n = amounts.len();
        let stone = send_runestone(id, &amounts);
        let outputs = std::iter::once(tx_out(&stone, 0))
          .chain((0..=n).map(|_| coin()))
          .collect::<Vec<_>>();
        let send = tx(outputs);
        let Some(Artifact::Runestone(read)) = Runestone::decipher(&send) else {
          panic!("not a runestone: {amounts:?}");
        };
        assert_eq!(read.pointer, Some(1));
        assert_eq!(
          read
            .edicts
            .iter()
            .map(|edict| (edict.id, edict.amount, edict.output))
            .collect::<Vec<_>>(),
          amounts
            .iter()
            .enumerate()
            .map(|(i, &amount)| (id, amount, i as u32 + 2))
            .collect::<Vec<_>>()
        );
        check_tx(&send).unwrap();
        // one output short, the last edict names the output count, which ord reads as "split among them all":
        // never signed; two short, it points past the outputs, which ord makes a cenotaph
        let short = |missing: usize| {
          tx(
            std::iter::once(tx_out(&stone, 0))
              .chain((0..(n + 1).saturating_sub(missing)).map(|_| coin()))
              .collect(),
          )
        };
        assert!(check_tx(&short(1)).is_err());
        assert!(matches!(
          Runestone::decipher(&short(2)),
          Some(Artifact::Cenotaph(_))
        ));
        assert!(check_tx(&short(2)).is_err());
      }
    }
  }

  #[test]
  fn amounts_by_divisibility() {
    assert_eq!(parse_amount("12.5", 2, "A").unwrap(), 1_250);
    assert_eq!(parse_amount(" 12 ", 2, "A").unwrap(), 1_200);
    assert_eq!(parse_amount(".5", 1, "A").unwrap(), 5);
    assert_eq!(parse_amount("3.", 0, "A").unwrap(), 3);
    // zeros at the end of the decimals don't count, as in ord
    assert_eq!(parse_amount("7.500", 1, "A").unwrap(), 75);
    let refused = |text: &str, divisibility: u8, why: &str| {
      let error = parse_amount(text, divisibility, "LITECOIN•GOODS")
        .unwrap_err()
        .to_string();
      assert!(error.contains(why), "{text}: {error}");
    };
    refused("1.25", 1, "has 1 decimal, and");
    refused("0.001", 2, "has 2 decimals");
    refused("1.5", 0, "has 0 decimals");
    refused("0", 2, "not a positive amount");
    refused("0.00", 2, "not a positive amount");
    for bad in ["", ".", "-1", "1e3", "1,5", "+2", "x"] {
      refused(bad, 2, "is not an amount of LITECOIN•GOODS");
    }
    refused(&"9".repeat(40), 0, "more LITECOIN•GOODS than there can be");
    assert_eq!(format_amount(1_250, 2), "12.5");
    assert_eq!(format_amount(1_200, 2), "12");
    assert_eq!(format_amount(5, 3), "0.005");
    assert_eq!(format_amount(42, 0), "42");
    assert!(same_rune("LITECOIN•GOODS", "LITECOINGOODS"));
    assert!(!same_rune("LITECOIN•GOODS", "LITECOIN•GOOD"));
  }

  #[test]
  fn what_an_output_holds() {
    let output = |runes: serde_json::Value, inscriptions: serde_json::Value| {
      serde_json::from_value::<OrdOutput>(serde_json::json!({
        "address": "rltc1qexample", "indexed": true, "inscriptions": inscriptions,
        "outpoint": format!("{}:1", "ab".repeat(32)), "runes": runes, "spent": false, "value": 10_000 }))
      .unwrap()
    };
    let held = RunicOutput::of(&output(
      serde_json::json!({ "LITECOIN•GOODS": { "amount": 1_250, "divisibility": 2, "symbol": "⧉" },
        "OTHER•RUNE": { "amount": "340282366920938463463374607431768211455", "divisibility": 0 } }),
      serde_json::json!([]),
    ))
    .unwrap();
    assert_eq!(held.holds("LITECOINGOODS"), 1_250);
    assert_eq!(held.holds("OTHER•RUNE"), u128::MAX);
    assert_eq!(held.holds("NOT•HERE"), 0);
    assert!(held.bare());
    assert_eq!((held.utxo.vout, held.utxo.value), (1, 10_000));
    // an inscription on it, or an index that can't tell: never bare
    let inscribed = serde_json::json!([format!("{}i0", "cd".repeat(32))]);
    let runes = serde_json::json!({ "LITECOIN•GOODS": { "amount": 1, "divisibility": 2 } });
    assert!(
      !RunicOutput::of(&output(runes.clone(), inscribed))
        .unwrap()
        .bare()
    );
    assert!(
      !RunicOutput::of(&output(runes, serde_json::Value::Null))
        .unwrap()
        .bare()
    );
    // no runes, runes nobody can say, an amount that lost digits on the way: not an output a send spends
    assert_eq!(
      RunicOutput::of(&output(serde_json::json!({}), serde_json::json!([]))),
      None
    );
    assert_eq!(
      RunicOutput::of(&output(serde_json::Value::Null, serde_json::json!([]))),
      None
    );
    let float = serde_json::json!({ "LITECOIN•GOODS": { "amount": 3.4e38, "divisibility": 0 } });
    assert_eq!(RunicOutput::of(&output(float, serde_json::json!([]))), None);
  }
}
