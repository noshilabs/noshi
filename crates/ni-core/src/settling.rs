// What the wallet's own transactions on their way change, before ord has read them: the coins they spend are gone,
// and the change and inscriptions they make are the wallet's, the way Bitcoin Core trusts its own change. So the
// balance drops by what a spend costs, not by the whole coin (its change is `settling`), and a second spend before
// the first is in a block chains on the first's outputs (its change, a parent that came back) instead of spending its
// coins again, which the node would refuse (txn-mempool-conflict).
//
// A transaction is on its way from when it is sent until ord has read its block: in the mempool, or in a block above
// ord's height (Ni::settling asks the chain about each). Its outputs at the wallet's addresses are coins (a commit's
// change, a payment's change, a sweep) or hold inscriptions: every output of a reveal (a parent back, the new ones)
// and a transfer's first; or hold runes: a mint's first, the outputs a rune send's runestone names (the runes that
// stay, and each recipient's). In our layouts (inscribe.rs, send.rs) an input that holds inscriptions comes back as
// the output at the same place with the same value, so they keep their sats; a new inscription lands where its
// envelope's pointer says, else on the commit input's first sat.

use {
  crate::{envelope::parse_reveal, network::Network, ni::shown, tx::Location},
  bitcoin::{Transaction, Txid},
  ordinals::{Artifact, Runestone},
  std::collections::{HashMap, HashSet},
};

/// Transactions in an order where each comes after those it spends from (they may have been sent in the same moment).
fn in_order(mut left: Vec<Sent>) -> Vec<Sent> {
  let mut out = Vec::new();
  while !left.is_empty() {
    let txids = left
      .iter()
      .map(|s| s.tx.compute_txid())
      .collect::<HashSet<_>>();
    let next = left
      .iter()
      .position(|s| {
        s.tx
          .input
          .iter()
          .all(|i| !txids.contains(&i.previous_output.txid))
      })
      // a cycle can't be: take the first as it is
      .unwrap_or(0);
    out.push(left.remove(next));
  }
  out
}

/// What a transaction of ours is, for what its outputs hold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Layout {
  /// a commit: the commit output, change, a tip
  Commit,
  /// a reveal: parents back, then the new inscriptions' outputs
  Reveal,
  /// a transfer: the inscription's output moved first, then change
  Transfer,
  /// money only: a payment and change, or a sweep
  Coins,
  /// a rune mint: the minted runes' output first, then change and the rest
  Mint,
  /// a rune send: the runestone, the runes that stay, each recipient's runes, then change
  Runes,
}

/// One of our transactions that went out.
#[derive(Clone, Debug)]
pub struct Sent {
  pub tx: Transaction,
  pub layout: Layout,
}

/// An output our transactions on their way make at the wallet's addresses.
#[derive(Clone, Debug, PartialEq)]
pub struct Made {
  pub txid: Txid,
  pub vout: u32,
  pub value: u64,
  pub address: String,
  /// it holds inscriptions (a reveal's, a transfer's first): never money to spend
  pub inscribed: bool,
  /// the ones it holds, where known
  pub inscriptions: Vec<String>,
}

impl Made {
  pub fn outpoint(&self) -> String {
    format!("{}:{}", self.txid, self.vout)
  }
}

/// Our transactions on their way, and what they change.
#[derive(Clone, Debug, Default)]
pub struct Settling {
  network: Option<Network>,
  sent: Vec<Sent>,
  /// each outpoint they spend: which of them, at which input
  spent: HashMap<String, (usize, usize)>,
  /// what they make at the wallet's addresses that none of them spends
  made: Vec<Made>,
  /// where the inscriptions their reveals make are
  born: HashMap<String, Location>,
}

impl Settling {
  /// `ours`: the wallet's addresses; `held`: the inscriptions ord lists at its outputs, by outpoint (a parent going
  /// back keeps them).
  pub fn new(
    sent: Vec<Sent>,
    network: Network,
    ours: &HashSet<String>,
    held: &HashMap<String, Vec<String>>,
  ) -> Self {
    let sent = in_order(sent);
    let mut settling = Self::default();
    for (at, item) in sent.iter().enumerate() {
      let tx = &item.tx;
      let txid = tx.compute_txid();
      // what each input held, before it is spent here
      let mut moving = Vec::new();
      for (input, txin) in tx.input.iter().enumerate() {
        let outpoint = txin.previous_output.to_string();
        let inscriptions = match settling.made.iter().position(|m| m.outpoint() == outpoint) {
          Some(i) => settling.made.remove(i).inscriptions,
          None => held.get(&outpoint).cloned().unwrap_or_default(),
        };
        moving.push(inscriptions);
        settling.spent.insert(outpoint, (at, input));
      }
      let address = |vout: usize| shown(&tx.output[vout].script_pubkey, network);
      let mut inscriptions = vec![Vec::new(); tx.output.len()];
      // the outputs a send's runestone names: its pointer (the runes that stay) and each edict's (a recipient's); a
      // send whose runestone can't be read has none named, and then every output is taken to hold runes
      let named = match (item.layout, Runestone::decipher(tx)) {
        (Layout::Runes, Some(Artifact::Runestone(stone))) => Some(
          stone
            .edicts
            .iter()
            .map(|edict| edict.output as usize)
            .chain(stone.pointer.map(|pointer| pointer as usize))
            .collect::<HashSet<_>>(),
        ),
        _ => None,
      };
      let inscribed = |vout: usize| match item.layout {
        Layout::Reveal => true,
        // a mint's first output holds runes: never money to spend
        Layout::Transfer | Layout::Mint => vout == 0,
        // a send's runes, the wallet's and each recipient's (when that is the wallet too)
        Layout::Runes => named.as_ref().is_none_or(|named| named.contains(&vout)),
        Layout::Commit | Layout::Coins => false,
      };
      match item.layout {
        Layout::Reveal => {
          let parents = tx.input.len().saturating_sub(1);
          for (vout, held) in moving.into_iter().take(parents).enumerate() {
            if vout < inscriptions.len() {
              inscriptions[vout] = held;
            }
          }
          let start = tx.output[..parents.min(tx.output.len())]
            .iter()
            .map(|o| o.value.to_sat())
            .sum::<u64>();
          for envelope in parse_reveal(tx) {
            let sat = envelope.pointer.unwrap_or(start);
            let mut before = 0;
            for (vout, output) in tx.output.iter().enumerate() {
              let value = output.value.to_sat();
              if sat < before + value {
                inscriptions[vout].push(envelope.id.clone());
                settling.born.insert(
                  envelope.id.clone(),
                  Location {
                    txid,
                    vout: vout as u32,
                    offset: sat - before,
                    value,
                    address: address(vout),
                  },
                );
                break;
              }
              before += value;
            }
          }
        }
        Layout::Transfer => {
          if let (Some(first), Some(held)) = (inscriptions.first_mut(), moving.into_iter().next()) {
            *first = held;
          }
        }
        Layout::Commit | Layout::Coins | Layout::Mint | Layout::Runes => {}
      }
      for (vout, held) in inscriptions.into_iter().enumerate() {
        let address = address(vout);
        if ours.contains(&address) {
          settling.made.push(Made {
            txid,
            vout: vout as u32,
            value: tx.output[vout].value.to_sat(),
            address,
            inscribed: inscribed(vout),
            inscriptions: held,
          });
        }
      }
    }
    settling.network = Some(network);
    settling.sent = sent;
    settling
  }

  pub fn is_empty(&self) -> bool {
    self.sent.is_empty()
  }

  /// Whether one of them spends this outpoint.
  pub fn spends(&self, outpoint: &str) -> bool {
    self.spent.contains_key(outpoint)
  }

  /// What they make at the wallet's addresses that none of them spends.
  pub fn made(&self) -> &[Made] {
    &self.made
  }

  /// The output they make at this outpoint, unspent.
  pub fn output(&self, outpoint: &str) -> Option<&Made> {
    self.made.iter().find(|m| m.outpoint() == outpoint)
  }

  /// Where an inscription is now: where one of their reveals puts a new one, else `location` (ord's) followed
  /// through them, as a parent going back or an inscription moved.
  pub fn locate(&self, id: &str, location: Option<Location>) -> Option<Location> {
    if let Some(born) = self.born.get(id) {
      return Some(self.follow(born.clone()));
    }
    location.map(|location| self.follow(location))
  }

  fn follow(&self, mut location: Location) -> Location {
    while let Some((at, input)) = self.spent.get(&location.outpoint().to_string()) {
      let item = &self.sent[*at];
      let moves = match item.layout {
        Layout::Reveal => *input + 1 < item.tx.input.len(),
        Layout::Transfer => *input == 0,
        Layout::Commit | Layout::Coins | Layout::Mint | Layout::Runes => false,
      };
      let Some(output) = item.tx.output.get(*input).filter(|_| moves) else {
        break;
      };
      location = Location {
        txid: item.tx.compute_txid(),
        vout: *input as u32,
        offset: location.offset,
        value: output.value.to_sat(),
        address: match self.network {
          Some(network) => shown(&output.script_pubkey, network),
          None => location.address.clone(),
        },
      };
    }
    location
  }
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{
      flows::{Context, child_op},
      inscribe::{Parent, reveal_key, sign_inscribe},
      keys::Wallet,
      send::{Amount, plan_send},
      tx::Utxo,
    },
    ni_protocol::sign_op,
  };

  // The BIP86 test-vector phrase (public)
  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  #[test]
  fn a_second_spend_chains_on_the_first() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let coin = Utxo {
      txid: "aa".repeat(32).parse().unwrap(),
      vout: 0,
      value: 1_000_000,
      address: wallet.receive(0).address,
    };
    let registration = Parent {
      id: format!("{}i0", "bb".repeat(32)),
      txid: "bb".repeat(32).parse().unwrap(),
      vout: 0,
      value: 10_000,
      address: wallet.receive(1).address,
      offset: 0,
    };
    let mut context = Context::new(&wallet, 1.0);
    context.address = wallet.receive(1).address;
    context.change_address = wallet.change(1).address;
    let op = sign_op(&format!("{}i0", "cc".repeat(32)), Some("alice.ltc"), "hi").unwrap();
    let first = child_op(
      &context,
      &registration,
      &op,
      vec![coin.clone()],
      reveal_key(),
    )
    .unwrap();
    let ours = [0, 1]
      .map(|i| wallet.receive(i).address)
      .into_iter()
      .chain([wallet.change(1).address])
      .collect::<HashSet<_>>();
    let held = HashMap::from([(
      format!("{}:0", registration.txid),
      vec![registration.id.clone()],
    )]);
    // as the journal keeps them: signed, the reveal's envelopes in its witness
    let signed = sign_inscribe(&first, &wallet).unwrap();
    let tx = |hex: &str| bitcoin::consensus::encode::deserialize_hex::<Transaction>(hex).unwrap();
    let settling = Settling::new(
      vec![
        Sent {
          tx: tx(&signed.commit.hex),
          layout: Layout::Commit,
        },
        Sent {
          tx: tx(&signed.reveal.hex),
          layout: Layout::Reveal,
        },
      ],
      Network::Regtest,
      &ours,
      &held,
    );
    // the coin is spent, its change is ours to spend, the commit output is spent by the reveal
    assert!(settling.spends(&format!("{}:0", coin.txid)));
    let change = first.commit.change.clone().unwrap();
    let made = settling.made();
    assert_eq!(made.len(), 3, "{made:?}");
    let coins = made.iter().filter(|m| !m.inscribed).collect::<Vec<_>>();
    assert_eq!(coins.len(), 1);
    assert_eq!(
      (coins[0].txid, coins[0].vout, coins[0].value),
      (change.txid, change.vout, change.value)
    );
    // the registration came back in the reveal's first output, the sign is in the second
    let at = Location {
      txid: registration.txid,
      vout: 0,
      offset: 0,
      value: registration.value,
      address: registration.address.clone(),
    };
    let back = settling.locate(&registration.id, Some(at)).unwrap();
    assert_eq!(
      (back.txid, back.vout, back.offset),
      (first.reveal.txid, 0, 0)
    );
    assert_eq!(made[1].inscriptions, std::slice::from_ref(&registration.id));
    let sign = settling.locate(&first.ids[0], None).unwrap();
    assert_eq!(
      (sign.txid, sign.vout, sign.offset),
      (first.reveal.txid, 1, 0)
    );
    assert_eq!(made[2].inscriptions, [first.ids[0].clone()]);
    // sent in the same moment, listed in any order: the same
    let reversed = Settling::new(
      vec![
        Sent {
          tx: tx(&signed.reveal.hex),
          layout: Layout::Reveal,
        },
        Sent {
          tx: tx(&signed.commit.hex),
          layout: Layout::Commit,
        },
      ],
      Network::Regtest,
      &ours,
      &held,
    );
    assert_eq!(reversed.made(), settling.made());

    // a second sign spends what the first left: the change, and the registration where it is now
    let second = child_op(
      &context,
      &Parent::at(&registration.id, &back),
      &op,
      vec![Utxo {
        txid: change.txid,
        vout: change.vout,
        value: change.value,
        address: change.address.clone(),
      }],
      reveal_key(),
    )
    .unwrap();
    assert_eq!(
      second.reveal.tx.input[0].previous_output.to_string(),
      format!("{}:0", first.reveal.txid)
    );
    // a payment's change is a coin
    let other = Wallet::from_mnemonic_with(
      PHRASE,
      Network::Regtest,
      &crate::keys::WalletOptions {
        account: 1,
        ..Default::default()
      },
    )
    .unwrap();
    let pay = plan_send(
      Network::Regtest,
      1.0,
      &[coin],
      &wallet.change(1).address,
      &other.receive(0).address,
      Amount::Lit(100_000),
    )
    .unwrap();
    let settling = Settling::new(
      vec![Sent {
        tx: pay.tx.clone(),
        layout: Layout::Coins,
      }],
      Network::Regtest,
      &ours,
      &HashMap::new(),
    );
    assert_eq!(settling.made().len(), 1);
    assert!(!settling.made()[0].inscribed);
  }
}
