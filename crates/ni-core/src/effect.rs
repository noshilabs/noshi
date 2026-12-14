// What a transaction somebody else laid out would do to this wallet: the wallet's own answer, worked out before it
// signs, from the transaction itself and from what the chain says of the coins it spends. Nothing a page says is
// believed: not what a coin is worth, not what it holds, not what the transaction is for. What the page says it is
// for is only compared with the answer, and where the two differ nothing is signed.
//
//   lands     where a sat goes: first in, first out, ordinal theory's one rule of movement
//   effect    over one transaction, or a few where a later one spends an earlier one's outputs: the money that
//             leaves the wallet and the money that comes to it, what the network takes, and the things
//             (inscriptions) that arrive, leave or stay
//   buying    a purchase is signed only if exactly the things named arrive, exactly the total named is paid, and
//             nothing of ours leaves
//   selling   a standing offer (partial.rs, Holds::Pair) is signed only for a coin of ours that holds exactly the
//             things named, with the output beside it paying us exactly the amount named
//
// Money here is what the wallet can spend: its coins that hold nothing. A coin under a thing is that thing's, and
// comes and goes with it. Runes are followed too, as amounts: in a transaction that spends any, they must all go
// to one output, as they do with no runestone (to the first output that is not one) or with a runestone that only
// names an output (its pointer). A runestone that moves runes any other way (edicts, or one that is broken and so
// burns them) is refused, whoever's they are: the wallet signs only what it can follow exactly.

use {
  crate::error::{Error, Result},
  bitcoin::{OutPoint, Script, Transaction, TxOut},
  ordinals::{Artifact, Runestone},
  std::collections::HashMap,
};

/// An inscription and where it sits on its coin.
#[derive(Clone, Debug, PartialEq)]
pub struct Thing {
  pub id: String,
  pub offset: u64,
}

/// An amount of one rune, by its name (as the mirror spells it, spacers and all: a rune's name is its own).
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Held {
  pub rune: String,
  pub amount: u128,
}

/// A coin a transaction spends, as the chain has it: asked of the mirror and the node, never taken from a page.
#[derive(Clone, Debug, PartialEq)]
pub struct Spent {
  pub outpoint: OutPoint,
  pub output: TxOut,
  pub things: Vec<Thing>,
  pub runes: Vec<Held>,
}

/// What changes for the wallet. Only one of `pays` and `receives` is more than nothing.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Effect {
  /// money that leaves the wallet and does not come back, the network's fee with it when the wallet pays that
  pub pays: u64,
  /// money that comes to the wallet beyond what left it
  pub receives: u64,
  /// what the network takes: everything spent, less everything paid out
  pub fee: u64,
  pub arriving: Vec<String>,
  pub leaving: Vec<String>,
  pub staying: Vec<String>,
  /// runes, the same three ways
  pub runes_arriving: Vec<Held>,
  pub runes_leaving: Vec<Held>,
  pub runes_staying: Vec<Held>,
}

/// What a page says a purchase is: these things and these runes, for this much in all.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Buying {
  pub get: Vec<String>,
  pub runes: Vec<Held>,
  pub pay: u64,
}

/// What a page says a standing offer is: these things and these runes, for this much.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Selling {
  pub give: Vec<String>,
  pub runes: Vec<Held>,
  pub receive: u64,
}

/// Adds an amount to a list of them, one entry a rune.
fn add(list: &mut Vec<Held>, held: &Held) {
  match list.iter_mut().find(|known| known.rune == held.rune) {
    Some(known) => known.amount += held.amount,
    None => list.push(held.clone()),
  }
}

/// The runes of `a` that are not in `b`.
fn less(a: &[Held], b: &[Held]) -> Vec<Held> {
  let mut left = Vec::new();
  for held in a {
    let there = b
      .iter()
      .find(|other| other.rune == held.rune)
      .map_or(0, |other| other.amount);
    if held.amount > there {
      left.push(Held {
        rune: held.rune.clone(),
        amount: held.amount - there,
      });
    }
  }
  left
}

fn sorted(list: &[Held]) -> Vec<Held> {
  let mut list = list
    .iter()
    .filter(|held| held.amount > 0)
    .cloned()
    .collect::<Vec<Held>>();
  list.sort();
  list
}

fn amounts(list: &[Held]) -> String {
  match list.is_empty() {
    true => "no runes".into(),
    false => list
      .iter()
      .map(|held| format!("{} {}", held.amount, held.rune))
      .collect::<Vec<String>>()
      .join(", "),
  }
}

/// Where the runes a transaction spends go, by the rules of runes: the output its runestone points at, or with no
/// runestone (or none that points) the first output that is not one; None where they are burned (no such output,
/// or a broken runestone). Refused for a runestone that moves runes by edicts, or etches or mints: this wallet
/// signs no such thing with runes in it.
pub fn rune_target(tx: &Transaction) -> Result<Option<usize>> {
  let first = || {
    tx.output
      .iter()
      .position(|output| !output.script_pubkey.is_op_return())
  };
  match Runestone::decipher(tx) {
    None => Ok(first()),
    Some(Artifact::Cenotaph(_)) => Ok(None),
    Some(Artifact::Runestone(stone)) => {
      if !stone.edicts.is_empty() || stone.etching.is_some() || stone.mint.is_some() {
        return Err(refused("it moves runes in a way this wallet does not sign"));
      }
      match stone.pointer {
        None => Ok(first()),
        Some(pointer) => {
          let output = tx.output.get(pointer as usize);
          Ok(
            output
              .filter(|output| !output.script_pubkey.is_op_return())
              .map(|_| pointer as usize),
          )
        }
      }
    }
  }
}

fn refused(why: impl Into<String>) -> Error {
  Error::Refused(why.into())
}

/// Where the sat at `offset` of input `input` lands: the output, and its offset there. None when it is paid as fee
/// (the outputs end before it) or the input has no such sat.
pub fn lands(inputs: &[u64], outputs: &[u64], input: usize, offset: u64) -> Option<(usize, u64)> {
  if offset >= *inputs.get(input)? {
    return None;
  }
  let before = inputs[..input].iter().map(|value| u128::from(*value));
  let mut at = before.sum::<u128>() + u128::from(offset);
  for (output, value) in outputs.iter().enumerate() {
    if at < u128::from(*value) {
      return Some((output, u64::try_from(at).unwrap()));
    }
    at -= u128::from(*value);
  }
  None
}

/// A coin as the transactions leave it: what it is, what it holds, and whether each thing and rune on it was the
/// wallet's.
struct Made {
  output: TxOut,
  things: Vec<(Thing, bool)>,
  runes: Vec<(Held, bool)>,
}

/// What `txs` would do to the wallet whose scripts `ours` knows. They are taken in order; an input spends either a
/// coin of `spent` or an output of an earlier one of them, and each coin is spent once.
pub fn effect(
  txs: &[Transaction],
  spent: &[Spent],
  ours: impl Fn(&Script) -> bool,
) -> Result<Effect> {
  let mut unspent = spent
    .iter()
    .map(|coin| (coin.outpoint, coin))
    .collect::<HashMap<OutPoint, &Spent>>();
  if unspent.len() != spent.len() {
    return Err(refused("it names a coin twice"));
  }
  let mut made = HashMap::<OutPoint, Made>::new();
  let (mut money_out, mut fee) = (0u128, 0u128);
  let mut held = Vec::new();
  let mut held_runes = Vec::new();
  for tx in txs {
    let mut coins = Vec::with_capacity(tx.input.len());
    for input in &tx.input {
      let coin = match (
        made.remove(&input.previous_output),
        unspent.remove(&input.previous_output),
      ) {
        (Some(made), _) => made,
        (None, Some(coin)) => {
          let own = ours(&coin.output.script_pubkey);
          if own && coin.things.is_empty() && coin.runes.is_empty() {
            money_out += u128::from(coin.output.value.to_sat());
          }
          if own {
            coin
              .runes
              .iter()
              .for_each(|rune| add(&mut held_runes, rune));
          }
          held.extend(
            coin
              .things
              .iter()
              .filter(|_| own)
              .map(|thing| thing.id.clone()),
          );
          let things = coin
            .things
            .iter()
            .map(|thing| (thing.clone(), own))
            .collect();
          Made {
            output: coin.output.clone(),
            things,
            runes: coin.runes.iter().map(|rune| (rune.clone(), own)).collect(),
          }
        }
        (None, None) => {
          let coin = input.previous_output;
          return Err(refused(format!(
            "it spends a coin the chain doesn't have, or spends one twice ({coin})"
          )));
        }
      };
      coins.push(coin);
    }
    let inputs = coins
      .iter()
      .map(|coin| coin.output.value.to_sat())
      .collect::<Vec<u64>>();
    let outputs = tx
      .output
      .iter()
      .map(|output| output.value.to_sat())
      .collect::<Vec<u64>>();
    let sum = |values: &[u64]| values.iter().map(|value| u128::from(*value)).sum::<u128>();
    fee += sum(&inputs)
      .checked_sub(sum(&outputs))
      .ok_or_else(|| refused("it pays out more than it spends"))?;
    let txid = tx.compute_txid();
    let mut outputs_made = tx
      .output
      .iter()
      .map(|output| Made {
        output: output.clone(),
        things: Vec::new(),
        runes: Vec::new(),
      })
      .collect::<Vec<Made>>();
    // every rune the transaction spends goes to one output, or none (burned: it has left whoever held it)
    let runes = coins
      .iter()
      .flat_map(|coin| coin.runes.iter().cloned())
      .collect::<Vec<(Held, bool)>>();
    if !runes.is_empty()
      && let Some(output) = rune_target(tx)?
    {
      outputs_made[output].runes.extend(runes);
    }
    for (input, coin) in coins.into_iter().enumerate() {
      for (thing, own) in coin.things {
        // a thing that lands in no output is the network's: it has left whoever held it
        if let Some((output, offset)) = lands(&inputs, &outputs, input, thing.offset) {
          outputs_made[output].things.push((
            Thing {
              id: thing.id,
              offset,
            },
            own,
          ));
        }
      }
    }
    for (vout, coin) in outputs_made.into_iter().enumerate() {
      made.insert(
        OutPoint {
          txid,
          vout: vout as u32,
        },
        coin,
      );
    }
  }
  if txs.is_empty() {
    return Err(refused("there is nothing in it"));
  }

  let mut effect = Effect {
    fee: u64::try_from(fee).unwrap_or(u64::MAX),
    ..Effect::default()
  };
  let mut money_in = 0u128;
  for coin in made
    .values()
    .filter(|coin| ours(&coin.output.script_pubkey))
  {
    if coin.things.is_empty() && coin.runes.is_empty() {
      money_in += u128::from(coin.output.value.to_sat());
    }
    for (thing, own) in &coin.things {
      match own {
        true => effect.staying.push(thing.id.clone()),
        false => effect.arriving.push(thing.id.clone()),
      }
    }
    for (rune, own) in &coin.runes {
      match own {
        true => add(&mut effect.runes_staying, rune),
        false => add(&mut effect.runes_arriving, rune),
      }
    }
  }
  effect.runes_leaving = sorted(&less(&held_runes, &effect.runes_staying));
  effect.runes_staying = sorted(&effect.runes_staying);
  effect.runes_arriving = sorted(&effect.runes_arriving);
  effect.leaving = held
    .into_iter()
    .filter(|id| !effect.staying.contains(id))
    .collect();
  for ids in [
    &mut effect.arriving,
    &mut effect.leaving,
    &mut effect.staying,
  ] {
    ids.sort();
  }
  let net = |more: u128, less: u128| u64::try_from(more.saturating_sub(less)).unwrap_or(u64::MAX);
  (effect.pays, effect.receives) = (net(money_out, money_in), net(money_in, money_out));
  Ok(effect)
}

fn named(ids: &[String]) -> String {
  match ids.is_empty() {
    true => "nothing".into(),
    false => ids.join(", "),
  }
}

fn same(a: &[String], b: &[String]) -> bool {
  let sorted = |ids: &[String]| {
    let mut ids = ids.to_vec();
    ids.sort();
    ids
  };
  sorted(a) == sorted(b)
}

/// Whether an effect is the purchase the page says it is, and nothing more: exactly the things named arrive,
/// exactly the total named leaves, nothing of the wallet's goes, and the network takes no more than `most`.
pub fn buying(effect: &Effect, asked: &Buying, most: u64) -> Result<()> {
  if !effect.leaving.is_empty() {
    return Err(refused(format!(
      "it would take {} from this wallet",
      named(&effect.leaving)
    )));
  }
  if !effect.runes_leaving.is_empty() {
    return Err(refused(format!(
      "it would take {} from this wallet",
      amounts(&effect.runes_leaving)
    )));
  }
  // a coin under a thing or runes of ours is counted with them, not as money: spent here, what it holds beyond the
  // output they stay on could go anywhere unseen. A purchase pays with money alone
  if !effect.staying.is_empty() || !effect.runes_staying.is_empty() {
    let held = match effect.staying.is_empty() {
      true => amounts(&effect.runes_staying),
      false => named(&effect.staying),
    };
    return Err(refused(format!(
      "it would spend {held}, which this wallet holds: a purchase spends only its money"
    )));
  }
  if effect.runes_arriving != sorted(&asked.runes) {
    return Err(refused(format!(
      "it would bring {}, not {}",
      amounts(&effect.runes_arriving),
      amounts(&sorted(&asked.runes))
    )));
  }
  if asked.get.is_empty() && asked.runes.is_empty() {
    return Err(refused("it says it buys nothing"));
  }
  if !same(&effect.arriving, &asked.get) {
    return Err(refused(format!(
      "it would take {} litoshis from this wallet and bring {}, not {}",
      effect.pays,
      named(&effect.arriving),
      named(&asked.get)
    )));
  }
  if effect.pays != asked.pay || effect.receives != 0 {
    return Err(refused(format!(
      "it would take {} litoshis from this wallet, not the {} litoshis it says",
      effect.pays, asked.pay
    )));
  }
  if effect.fee > most {
    return Err(refused(format!(
      "the network would take {} litoshis, over the {most} litoshis this wallet allows",
      effect.fee
    )));
  }
  Ok(())
}

/// Whether input `index` of `tx` and the output beside it are the standing offer the page says they are: a coin of
/// the wallet's that holds exactly the things named, and an output of the wallet's that pays exactly the amount
/// named, which is more than the coin itself is worth. That pair is all a Holds::Pair signature holds its signer
/// to, so it is all that is looked at.
pub fn selling(
  tx: &Transaction,
  index: usize,
  coin: &Spent,
  asked: &Selling,
  ours: impl Fn(&Script) -> bool,
) -> Result<()> {
  if tx.input.get(index).map(|input| input.previous_output) != Some(coin.outpoint) {
    return Err(refused("it is not for the coin it names"));
  }
  if !ours(&coin.output.script_pubkey) {
    return Err(refused("the coin it offers is not this wallet's"));
  }
  if sorted(&coin.runes) != sorted(&asked.runes) {
    return Err(refused(format!(
      "it would give {}, not {}",
      amounts(&sorted(&coin.runes)),
      amounts(&sorted(&asked.runes))
    )));
  }
  let holds = coin
    .things
    .iter()
    .map(|thing| thing.id.clone())
    .collect::<Vec<String>>();
  if (asked.give.is_empty() && asked.runes.is_empty()) || !same(&holds, &asked.give) {
    return Err(refused(format!(
      "it would give {}, not {}",
      named(&holds),
      named(&asked.give)
    )));
  }
  let pays = tx
    .output
    .get(index)
    .filter(|output| ours(&output.script_pubkey));
  let Some(pays) = pays.map(|output| output.value.to_sat()) else {
    return Err(refused(
      "what it would be paid does not come to this wallet",
    ));
  };
  if pays != asked.receive {
    return Err(refused(format!(
      "it would be paid {pays} litoshis, not the {} litoshis it says",
      asked.receive
    )));
  }
  if pays <= coin.output.value.to_sat() {
    return Err(refused(
      "the coin it offers holds more money than it would be paid",
    ));
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    bitcoin::{Amount, ScriptBuf, Txid, absolute::LockTime, hashes::Hash, transaction::Version},
  };

  const PRICE: u64 = 50_000_000;
  const FEE: u64 = 1_000_000;
  const NETWORK: u64 = 912;
  const NAME: &str = "moon";

  fn script(n: u8) -> ScriptBuf {
    ScriptBuf::from_bytes([&[0x51, 0x20][..], &[n; 32]].concat())
  }

  /// Wallet 1 is ours: the buyer in a purchase, the seller in an offer.
  fn ours(script: &Script) -> bool {
    script.as_bytes()[2] == 1
  }

  fn out(value: u64, to: u8) -> TxOut {
    TxOut {
      value: Amount::from_sat(value),
      script_pubkey: script(to),
    }
  }

  fn coin(n: u8, value: u64, of: u8, things: &[(&str, u64)]) -> Spent {
    Spent {
      outpoint: OutPoint {
        txid: Txid::from_byte_array([n; 32]),
        vout: 0,
      },
      output: out(value, of),
      things: things
        .iter()
        .map(|(id, offset)| Thing {
          id: (*id).into(),
          offset: *offset,
        })
        .collect(),
      runes: Vec::new(),
    }
  }

  fn tx(spends: &[&Spent], pays: Vec<TxOut>) -> Transaction {
    Transaction {
      version: Version::TWO,
      lock_time: LockTime::ZERO,
      input: spends
        .iter()
        .map(|coin| bitcoin::TxIn {
          previous_output: coin.outpoint,
          ..Default::default()
        })
        .collect(),
      output: pays,
    }
  }

  /// A purchase as a market lays one out: two coins of ours in front, the seller's coin (wallet 2, the name 300
  /// sats in), our funds; our two coins back as one, the seller's coin to us, the seller's payout, the market's
  /// fee (wallet 3), our change.
  struct Sale {
    coins: Vec<Spent>,
    tx: Transaction,
  }

  impl Sale {
    fn new() -> Self {
      let coins = vec![
        coin(10, 6_000, 1, &[]),
        coin(11, 7_000, 1, &[]),
        coin(12, 10_000, 2, &[(NAME, 300)]),
        coin(13, 300_000_000, 1, &[]),
      ];
      let pays = vec![
        out(13_000, 1),
        out(10_000, 1),
        out(PRICE - FEE, 2),
        out(FEE, 3),
        out(300_000_000 - PRICE - NETWORK, 1),
      ];
      let tx = tx(&coins.iter().collect::<Vec<&Spent>>(), pays);
      Self { coins, tx }
    }

    fn effect(&self) -> Result<Effect> {
      effect(std::slice::from_ref(&self.tx), &self.coins, ours)
    }

    /// What the wallet says of the sale once `change` has been made to it: the reason it won't sign, or nothing.
    fn after(mut self, change: impl FnOnce(&mut Self)) -> Option<String> {
      change(&mut self);
      let asked = Buying {
        get: vec![NAME.into()],
        pay: PRICE + NETWORK,
        ..Default::default()
      };
      let said = self
        .effect()
        .and_then(|effect| buying(&effect, &asked, 10_000));
      said.err().map(|why| why.to_string())
    }
  }

  #[test]
  fn sats_go_first_in_first_out() {
    assert_eq!(lands(&[10_000], &[10_000], 0, 9_999), Some((0, 9_999)));
    assert_eq!(lands(&[600, 10_000], &[600, 10_000], 1, 0), Some((1, 0)));
    assert_eq!(lands(&[600, 10_000], &[500, 10_000], 1, 0), Some((1, 100)));
    assert_eq!(lands(&[10_000], &[0, 10_000], 0, 0), Some((1, 0)));
    // what the outputs leave is the network's, and a sat that is not there lands nowhere
    assert_eq!(lands(&[10_000], &[9_000], 0, 9_000), None);
    assert_eq!(lands(&[10_000], &[10_000], 0, 10_000), None);
    assert_eq!(lands(&[10_000], &[10_000], 1, 0), None);
    assert_eq!(
      lands(&[u64::MAX, u64::MAX], &[u64::MAX, u64::MAX], 1, 5),
      Some((1, 5))
    );

    // against the rule spelled out sat by sat, on a few hundred small transactions
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut next = |below: u64| {
      seed ^= seed << 13;
      seed ^= seed >> 7;
      seed ^= seed << 17;
      seed % below
    };
    for _ in 0..300 {
      let inputs = (0..1 + next(4)).map(|_| next(9)).collect::<Vec<u64>>();
      let outputs = (0..next(5)).map(|_| next(9)).collect::<Vec<u64>>();
      let line = inputs
        .iter()
        .enumerate()
        .flat_map(|(i, value)| (0..*value).map(move |offset| (i, offset)));
      let places = outputs
        .iter()
        .enumerate()
        .flat_map(|(o, value)| (0..*value).map(move |offset| (o, offset)));
      let mut places = places.collect::<Vec<(usize, u64)>>().into_iter();
      for (input, offset) in line {
        assert_eq!(
          lands(&inputs, &outputs, input, offset),
          places.next(),
          "{inputs:?} {outputs:?}"
        );
      }
    }
  }

  #[test]
  fn an_honest_purchase() {
    let sale = Sale::new();
    let effect = sale.effect().unwrap();
    assert_eq!(
      effect,
      Effect {
        pays: PRICE + NETWORK,
        receives: 0,
        fee: NETWORK,
        arriving: vec![NAME.into()],
        ..Default::default()
      }
    );
    assert_eq!(sale.after(|_| {}), None);
  }

  /// Every way a market could tamper with a purchase, seen by the wallet.
  #[test]
  fn a_purchase_that_cheats_is_not_signed() {
    let said = |change: fn(&mut Sale)| Sale::new().after(change).expect("refused");
    let nothing =
      "Not signed: it would take 50000912 litoshis from this wallet and bring nothing, not moon";
    // the name is sent to someone else
    assert_eq!(said(|sale| sale.tx.output[1] = out(10_000, 9)), nothing);
    // the outputs in front are cut short, so the name slides into the seller's own payout
    assert_eq!(
      said(|sale| {
        sale.tx.output[0].value = Amount::from_sat(9_700);
        sale.tx.output[1].value = Amount::from_sat(3_300);
      }),
      nothing
    );
    // or into our own money, where it would be spent as money: it arrives, and the money it sits on is gone
    assert_eq!(
      said(|sale| {
        sale.tx.output[0].value = Amount::from_sat(13_301);
        sale.tx.output[1].value = Amount::from_sat(9_699);
      }),
      "Not signed: it would take 50004213 litoshis from this wallet, not the 50000912 litoshis it says"
    );
    // a stranger is paid out of our change, the market takes more, or the change is burned
    let more = "Not signed: it would take 51000912 litoshis from this wallet, not the 50000912 litoshis it says";
    assert_eq!(
      said(|sale| {
        sale.tx.output[4].value -= Amount::from_sat(1_000_000);
        sale.tx.output.push(out(1_000_000, 9));
      }),
      more
    );
    assert_eq!(
      said(|sale| {
        sale.tx.output[4].value -= Amount::from_sat(1_000_000);
        sale.tx.output[3].value += Amount::from_sat(1_000_000);
      }),
      more
    );
    assert_eq!(
      said(|sale| sale.tx.output[4].value -= Amount::from_sat(1_000_000)),
      more
    );
    // a coin of ours that holds something is spent with it
    assert_eq!(
      said(|sale| {
        sale.coins.push(coin(14, 10_000, 1, &[("ours", 0)]));
        sale.tx.input.push(bitcoin::TxIn {
          previous_output: sale.coins[4].outpoint,
          ..Default::default()
        });
        sale.tx.output.push(out(10_000, 9));
      }),
      "Not signed: it would take ours from this wallet"
    );
    // more than the network should take, with the total as it was said
    assert_eq!(
      Sale::new()
        .effect()
        .and_then(|effect| {
          buying(
            &effect,
            &Buying {
              get: vec![NAME.into()],
              pay: PRICE + NETWORK,
              ..Default::default()
            },
            NETWORK - 1,
          )
        })
        .unwrap_err()
        .to_string(),
      "Not signed: the network would take 912 litoshis, over the 911 litoshis this wallet allows"
    );
    // a page that names nothing, or something else
    let effect = Sale::new().effect().unwrap();
    for get in [
      vec![],
      vec!["sun".to_string()],
      vec![NAME.to_string(), "sun".to_string()],
    ] {
      assert!(
        buying(
          &effect,
          &Buying {
            get,
            pay: PRICE + NETWORK,
            ..Default::default()
          },
          10_000
        )
        .is_err()
      );
    }
  }

  /// A coin of ours that holds something, spent in a purchase with the thing kept on a smaller output of ours: the
  /// thing stays and the total is as said, but the rest of its coin goes to the seller. Money under a thing is the
  /// wallet's as much as its money is, and a purchase never needs it.
  #[test]
  fn a_purchase_never_spends_a_coin_of_ours_that_holds_something() {
    let said = Sale::new().after(|sale| {
      sale.coins.insert(0, coin(14, 10_000, 1, &[("ours", 0)]));
      sale.tx.input.insert(
        0,
        bitcoin::TxIn {
          previous_output: sale.coins[0].outpoint,
          ..Default::default()
        },
      );
      // ours stays on 546 sats of ours in front; the seller's name still lands on the output after the two coins
      sale.tx.output.insert(0, out(546, 1));
      sale.tx.output[3].value += Amount::from_sat(10_000 - 546);
    });
    assert_eq!(
      said.as_deref(),
      Some(
        "Not signed: it would spend ours, which this wallet holds: a purchase spends only its money"
      )
    );
    // and its runes the same way: a coin of ours holding runes is never in a purchase either
    let mut sale = Sale::new();
    let mut runic = coin(14, 10_000, 1, &[]);
    runic.runes = vec![Held {
      rune: "MOON".into(),
      amount: 5,
    }];
    sale.coins.push(runic);
    sale.tx.input.push(bitcoin::TxIn {
      previous_output: sale.coins[4].outpoint,
      ..Default::default()
    });
    sale.tx.output.push(out(546, 1));
    sale.tx.output[2].value += Amount::from_sat(10_000 - 546);
    let effect = sale.effect().unwrap();
    assert_eq!(effect.runes_staying.len(), 1);
    let asked = Buying {
      get: vec![NAME.into()],
      pay: PRICE + NETWORK,
      ..Default::default()
    };
    assert!(buying(&effect, &asked, 10_000).is_err());
  }

  #[test]
  fn what_the_chain_does_not_have_is_not_spent() {
    let said = |change: fn(&mut Sale)| Sale::new().after(change).expect("refused");
    let missing = said(|sale| drop(sale.coins.pop()));
    assert!(
      missing.starts_with("Not signed: it spends a coin the chain doesn't have"),
      "{missing}"
    );
    let twice = said(|sale| sale.tx.input[3] = sale.tx.input[0].clone());
    assert!(
      twice.starts_with("Not signed: it spends a coin the chain doesn't have, or spends one twice")
    );
    assert_eq!(
      said(|sale| sale.coins.push(sale.coins[0].clone())),
      "Not signed: it names a coin twice"
    );
    assert_eq!(
      said(|sale| sale.tx.output[4].value += Amount::from_sat(1_000_000)),
      "Not signed: it pays out more than it spends"
    );
    assert!(effect(&[], &[], ours).is_err());
  }

  #[test]
  fn a_thing_is_followed_through_one_transaction_into_the_next() {
    // the seller's coin is first moved to another address of theirs, and the purchase spends that
    let mut sale = Sale::new();
    let first = tx(&[&sale.coins[2]], vec![out(9_889, 4)]);
    sale.tx.input[2].previous_output = OutPoint {
      txid: first.compute_txid(),
      vout: 0,
    };
    sale.tx.output[1].value = Amount::from_sat(9_889);
    let effect = effect(&[first.clone(), sale.tx.clone()], &sale.coins, ours).unwrap();
    assert_eq!(effect.arriving, [NAME]);
    assert_eq!((effect.pays, effect.fee), (PRICE + NETWORK, NETWORK + 111));
    // the second without the first spends a coin the chain doesn't have
    assert!(super::effect(&[sale.tx], &sale.coins, ours).is_err());
    // and a move that leaves the name behind as the network's brings nothing
    let short = tx(&[&Sale::new().coins[2]], vec![out(200, 4)]);
    let mut sale = Sale::new();
    sale.tx.input[2].previous_output = OutPoint {
      txid: short.compute_txid(),
      vout: 0,
    };
    sale.tx.output[1].value = Amount::from_sat(200);
    assert!(
      super::effect(&[short, sale.tx], &sale.coins, ours)
        .unwrap()
        .arriving
        .is_empty()
    );
  }

  #[test]
  fn what_is_ours_and_moves_within_the_wallet_stays() {
    // our own name, moved to another address of ours, with our own money paying the network
    let coins = [
      coin(20, 10_000, 1, &[("ours", 0)]),
      coin(21, 50_000, 1, &[]),
    ];
    let moved = tx(
      &[&coins[0], &coins[1]],
      vec![out(10_000, 1), out(49_700, 1)],
    );
    assert_eq!(
      effect(&[moved], &coins, ours).unwrap(),
      Effect {
        pays: 300,
        fee: 300,
        staying: vec!["ours".into()],
        ..Effect::default()
      }
    );
    // sold: it leaves with its coin, and what we are paid comes in
    let all = [coins[0].clone(), coin(22, 9_000_300, 2, &[])];
    let sold = tx(&[&all[0], &all[1]], vec![out(10_000, 2), out(9_000_000, 1)]);
    assert_eq!(
      effect(&[sold], &all, ours).unwrap(),
      Effect {
        receives: 9_000_000,
        fee: 300,
        leaving: vec!["ours".into()],
        ..Effect::default()
      }
    );
  }

  #[test]
  fn a_standing_offer_is_for_our_coin_and_our_payout_and_nothing_else() {
    let held = coin(30, 10_000, 1, &[(NAME, 0)]);
    let offer = tx(&[&held], vec![out(PRICE - FEE, 1)]);
    let asked = Selling {
      give: vec![NAME.into()],
      receive: PRICE - FEE,
      ..Default::default()
    };
    assert!(selling(&offer, 0, &held, &asked, ours).is_ok());
    let said = |tx: &Transaction, coin: &Spent, asked: &Selling| {
      selling(tx, 0, coin, asked, ours).unwrap_err().to_string()
    };
    // the payout goes elsewhere, or is not what the page says, or is less than the coin is worth
    let elsewhere = tx(&[&held], vec![out(PRICE - FEE, 9)]);
    assert_eq!(
      said(&elsewhere, &held, &asked),
      "Not signed: what it would be paid does not come to this wallet"
    );
    let less = tx(&[&held], vec![out(PRICE - FEE - 1, 1)]);
    assert_eq!(
      said(&less, &held, &asked),
      "Not signed: it would be paid 48999999 litoshis, not the 49000000 litoshis it says"
    );
    let cheap = Selling {
      receive: 10_000,
      ..asked.clone()
    };
    let poor = tx(&[&held], vec![out(10_000, 1)]);
    assert_eq!(
      said(&poor, &held, &cheap),
      "Not signed: the coin it offers holds more money than it would be paid"
    );
    // the coin holds something the page did not name, or is not ours, or is another coin, or holds runes
    let two = Spent {
      things: coin(30, 10_000, 1, &[(NAME, 0), ("sun", 5)]).things,
      ..held.clone()
    };
    assert_eq!(
      said(&offer, &two, &asked),
      "Not signed: it would give moon, sun, not moon"
    );
    let empty = Spent {
      things: vec![],
      ..held.clone()
    };
    assert_eq!(
      said(&offer, &empty, &asked),
      "Not signed: it would give nothing, not moon"
    );
    let theirs = Spent {
      output: out(10_000, 2),
      ..held.clone()
    };
    assert_eq!(
      said(&offer, &theirs, &asked),
      "Not signed: the coin it offers is not this wallet's"
    );
    let other = Spent {
      outpoint: coin(31, 0, 1, &[]).outpoint,
      ..held.clone()
    };
    assert_eq!(
      said(&offer, &other, &asked),
      "Not signed: it is not for the coin it names"
    );
    let runic = Spent {
      runes: vec![Held {
        rune: "MOON•ROCKET".into(),
        amount: 5,
      }],
      ..held.clone()
    };
    assert_eq!(
      said(&offer, &runic, &asked),
      "Not signed: it would give 5 MOON•ROCKET, not no runes"
    );
    // with no output beside the coin there is nothing to be paid
    assert!(selling(&tx(&[&held], vec![]), 0, &held, &asked, ours).is_err());
  }

  /// A lot of runes on a coin of someone else's (2), and a buyer (1) with money: a purchase that gives the buyer
  /// the runes by a runestone pointing at their output, or by none at all.
  fn rune(amount: u128) -> Held {
    Held {
      rune: "MOON•ROCKET".into(),
      amount,
    }
  }

  fn lot() -> (Spent, Spent) {
    let mut lot = coin(40, 10_000, 2, &[]);
    lot.runes = vec![rune(1_000)];
    (lot, coin(41, 60_000_000, 1, &[]))
  }

  fn stone(pointer: Option<u32>) -> TxOut {
    let runestone = Runestone {
      pointer,
      ..Default::default()
    };
    TxOut {
      value: Amount::ZERO,
      script_pubkey: runestone.encipher(),
    }
  }

  #[test]
  fn runes_are_followed_to_where_they_go() {
    let (lot, money) = lot();
    let buys = |pays: Vec<TxOut>| {
      effect(
        &[tx(&[&lot, &money], pays)],
        &[lot.clone(), money.clone()],
        ours,
      )
    };
    // the seller paid, the runes to the buyer's output by the pointer, the change back
    let bought = buys(vec![
      out(PRICE, 2),
      out(10_000, 1),
      out(59_000_000 - PRICE, 1),
      stone(Some(1)),
    ])
    .unwrap();
    assert_eq!(bought.runes_arriving, [rune(1_000)]);
    assert!(bought.runes_leaving.is_empty());
    let asked = Buying {
      runes: vec![rune(1_000)],
      pay: bought.pays,
      ..Default::default()
    };
    assert!(buying(&bought, &asked, 1_000_000).is_ok());
    let more = Buying {
      runes: vec![rune(2_000)],
      ..asked.clone()
    };
    assert_eq!(
      buying(&bought, &more, 1_000_000).unwrap_err().to_string(),
      "Not signed: it would bring 1000 MOON•ROCKET, not 2000 MOON•ROCKET"
    );
    assert!(
      buying(
        &bought,
        &Buying {
          runes: vec![],
          ..asked.clone()
        },
        1_000_000
      )
      .is_err()
    );
    // the pointer at the seller's payout: the runes never arrive
    let away = buys(vec![
      out(PRICE, 2),
      out(10_000, 1),
      out(59_000_000 - PRICE, 1),
      stone(Some(0)),
    ])
    .unwrap();
    assert!(away.runes_arriving.is_empty());
    assert!(buying(&away, &asked, 1_000_000).is_err());
    // with no runestone they go to the first output that is no runestone: here the seller's
    let first = buys(vec![
      out(PRICE, 2),
      out(10_000, 1),
      out(59_000_000 - PRICE, 1),
    ])
    .unwrap();
    assert!(first.runes_arriving.is_empty());
  }

  #[test]
  fn runes_of_ours_go_nowhere_this_wallet_cannot_follow() {
    let (mut mine, money) = lot();
    mine.output = out(10_000, 1);
    let spends = |pays: Vec<TxOut>| {
      effect(
        &[tx(&[&mine, &money], pays)],
        &[mine.clone(), money.clone()],
        ours,
      )
    };
    // moved to a stranger: they leave
    let given = spends(vec![out(10_000, 2), out(59_990_000, 1), stone(Some(0))]).unwrap();
    assert_eq!(given.runes_leaving, [rune(1_000)]);
    let asked = Buying {
      get: vec!["x".into()],
      pay: given.pays,
      ..Default::default()
    };
    assert_eq!(
      buying(&given, &asked, 1_000_000).unwrap_err().to_string(),
      "Not signed: it would take 1000 MOON•ROCKET from this wallet"
    );
    // kept: they stay
    let kept = spends(vec![out(10_000, 1), out(59_990_000, 1), stone(Some(0))]).unwrap();
    assert_eq!(
      (kept.runes_staying.clone(), kept.runes_leaving.clone()),
      (vec![rune(1_000)], vec![])
    );
    // a broken runestone burns them: they leave
    let broken = TxOut {
      value: Amount::ZERO,
      script_pubkey: ScriptBuf::from_bytes(vec![0x6a, 0x5d, 0x01, 0xff]),
    };
    let burned = spends(vec![out(10_000, 1), out(59_990_000, 1), broken]).unwrap();
    assert_eq!(burned.runes_leaving, [rune(1_000)]);
    // and a runestone that moves them by edicts is not followed at all
    let edict = Runestone {
      edicts: vec![ordinals::Edict {
        id: ordinals::RuneId { block: 1, tx: 1 },
        amount: 1,
        output: 0,
      }],
      ..Default::default()
    };
    let edicted = spends(vec![
      out(10_000, 1),
      out(59_990_000, 1),
      TxOut {
        value: Amount::ZERO,
        script_pubkey: edict.encipher(),
      },
    ]);
    assert_eq!(
      edicted.unwrap_err().to_string(),
      "Not signed: it moves runes in a way this wallet does not sign"
    );
  }
}
