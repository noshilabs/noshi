// A coin with a co-signer: a place a wallet can put a coin of its own so that it can still take it out alone at
// any time, but so that someone it names can also let it go, together with a signature the wallet gave ahead of
// time. It is how a thing is put up for sale without leaving its owner's hands and without a standing signature
// anyone could use: a sale needs the co-signer's signature over the whole of it as well, at the moment it is made.
// The shape is the one ordinals markets have settled on (ord.net documents it as its passthrough output):
//
//   the place     tr(owner, multi_a(2, owner, co-signer)): a taproot output whose key is the owner's own, so the
//                 owner spends it alone by key, with one script beside it that takes both signatures
//   the move      the owner's coin into that place, whole. Others may add coins and outputs of their own to it (a
//                 market's, to pay the network); nothing of the wallet's but that one coin is in it
//   the terms     the owner's signature by the script for the coin there and the output beside it alone
//                 (Holds::Pair): "this may be spent in any transaction that pays me this", good only with the
//                 co-signer's
//   the way back  the coin out of the place to the wallet again, signed by the place's key ahead of time, so that
//                 whoever holds it can put a stranded coin back without the wallet's help
//
// The three come to the wallet as PSBTs and go back the same way, signed (consign), and only when they are the sale
// the asker says they are. And when the owner wants the sale over, a request by the same key asks the co-signer to
// stop signing for those terms (withdrawal): nothing moves.
//
// The place is always worked out here, from the wallet's own key for the coin and the co-signer's key: never taken
// from whoever asks. With any co-signer at all it is the wallet's, because the key is.

use {
  crate::{
    address::address_of,
    effect::{Selling, Spent, Thing, effect, lands, rune_target, selling},
    error::{Error, Result},
    keys::Wallet,
    partial::{Holds, answer, container, read, sign_own},
  },
  bitcoin::{
    OutPoint, Script, ScriptBuf, TapLeafHash, TapSighashType, Transaction, TxOut, Txid, Witness,
    XOnlyPublicKey,
    hashes::{Hash, sha256},
    key::TapTweak,
    opcodes::all::{OP_CHECKSIG, OP_CHECKSIGADD, OP_NUMEQUAL, OP_PUSHNUM_2},
    script::Builder,
    secp256k1::{Message, Secp256k1},
    sighash::{Prevouts, SighashCache},
    taproot::{ControlBlock, LeafVersion, Signature, TaprootBuilder, TaprootSpendInfo},
  },
};

/// The place: whose it is, and who may let it go with them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cosigned {
  /// the owner's key for the coin's own address, untweaked
  pub owner: XOnlyPublicKey,
  pub cosigner: XOnlyPublicKey,
}

impl Cosigned {
  /// The script beside the owner's key, multi_a(2, owner, co-signer): both signatures, or nothing.
  pub fn leaf(&self) -> ScriptBuf {
    Builder::new()
      .push_x_only_key(&self.owner)
      .push_opcode(OP_CHECKSIG)
      .push_x_only_key(&self.cosigner)
      .push_opcode(OP_CHECKSIGADD)
      .push_opcode(OP_PUSHNUM_2)
      .push_opcode(OP_NUMEQUAL)
      .into_script()
  }

  /// The co-signer a leaf names, when the leaf is this module's and its first key is `owner`.
  pub fn of(leaf: &Script, owner: XOnlyPublicKey) -> Option<Self> {
    let bytes = leaf.as_bytes();
    let cosigner = XOnlyPublicKey::from_slice(bytes.get(35..67)?).ok()?;
    let cosigned = Self { owner, cosigner };
    (cosigned.leaf().as_bytes() == bytes).then_some(cosigned)
  }

  fn spend(&self) -> TaprootSpendInfo {
    let tree = TaprootBuilder::new()
      .add_leaf(0, self.leaf())
      .expect("one leaf");
    tree
      .finalize(&Secp256k1::verification_only(), self.owner)
      .expect("one leaf is a whole tree")
  }

  /// The output's script: what a coin in the place is locked to.
  pub fn script(&self) -> ScriptBuf {
    ScriptBuf::new_p2tr_tweaked(self.spend().output_key())
  }

  pub fn leaf_hash(&self) -> TapLeafHash {
    TapLeafHash::from_script(&self.leaf(), LeafVersion::TapScript)
  }

  /// What a spend by the script shows after the two signatures: the script, and the proof that it is the place's.
  pub fn control(&self) -> ControlBlock {
    let spend = self.spend();
    spend
      .control_block(&(self.leaf(), LeafVersion::TapScript))
      .expect("its own leaf")
  }

  /// The witness of a spend by the script: the co-signer's signature, the owner's, the script and its proof.
  pub fn witness(&self, owner: &Signature, cosigner: &Signature) -> Witness {
    Witness::from_slice(&[
      cosigner.to_vec(),
      owner.to_vec(),
      self.leaf().into_bytes(),
      self.control().serialize(),
    ])
  }
}

fn refused(why: impl Into<String>) -> Error {
  Error::Refused(why.into())
}

/// The place for a coin of the wallet's: its own key for the coin's address, with `cosigner`. None for a coin that
/// is not the wallet's.
pub fn place(wallet: &Wallet, coin: &TxOut, cosigner: XOnlyPublicKey) -> Option<Cosigned> {
  let key = wallet.owns(&address_of(&coin.script_pubkey, wallet.network())?)?;
  Some(Cosigned {
    owner: key.pubkey.parse().ok()?,
    cosigner,
  })
}

fn owns(wallet: &Wallet, script: &Script) -> bool {
  address_of(script, wallet.network()).is_some_and(|address| wallet.owns(&address).is_some())
}

/// Whether `moves` and `terms` are the sale the asker says they are, and nothing else. `moves` spends one coin of
/// the wallet's, of the coins `spent` (each as the chain has it), into the wallet's own place with `cosigner`:
/// everything on the coin stays on it, and no more than `most` of its value goes to the network. `terms` is that
/// coin there with the output beside it, which pays the wallet exactly what is asked (effect::selling). The place,
/// and the coin as it will be there, for signing.
pub fn consigning(
  wallet: &Wallet,
  moves: &Transaction,
  terms: &Transaction,
  spent: &[Spent],
  cosigner: XOnlyPublicKey,
  asked: &Selling,
  most: u64,
) -> Result<(Cosigned, Spent)> {
  let mut mine = spent
    .iter()
    .filter(|coin| owns(wallet, &coin.output.script_pubkey));
  let (Some(coin), None) = (mine.next(), mine.next()) else {
    return Err(refused(
      "it does not move one coin of this wallet's, and only one",
    ));
  };
  let cosigned = place(wallet, &coin.output, cosigner)
    .ok_or_else(|| refused("the coin it offers is not this wallet's"))?;
  let there = cosigned.script();
  let ours = |script: &Script| owns(wallet, script) || *script == *there;
  let mut places = moves
    .output
    .iter()
    .enumerate()
    .filter(|(_, output)| output.script_pubkey == there);
  let (Some((vout, into)), None) = (places.next(), places.next()) else {
    return Err(refused(
      "it does not move the coin to a place only this wallet can take it out of",
    ));
  };
  let moved = effect(std::slice::from_ref(moves), spent, ours)?;
  let placed = Spent {
    outpoint: OutPoint {
      txid: moves.compute_txid(),
      vout: vout as u32,
    },
    output: into.clone(),
    things: carried(moves, spent, coin, vout),
    runes: coin.runes.clone(),
  };
  // runes on the coin go with it, into the place, and nowhere else
  let runes_go = coin.runes.is_empty() || rune_target(moves)? == Some(vout);
  if moved
    != (crate::effect::Effect {
      fee: moved.fee,
      staying: moved.staying.clone(),
      runes_staying: moved.runes_staying.clone(),
      ..Default::default()
    })
    || placed.things.len() != coin.things.len()
    || !runes_go
  {
    return Err(refused(
      "moving the coin would lose something that is on it, or take money with it",
    ));
  }
  let taken = coin
    .output
    .value
    .to_sat()
    .saturating_sub(into.value.to_sat());
  if taken > most {
    return Err(refused(format!(
      "the network would take {taken} litoshis out of the coin, over the {most} litoshis this wallet allows"
    )));
  }
  selling(terms, 0, &placed, asked, ours)?;
  // S4: the sale box holds the thing, never the seller's proceeds
  if !terms
    .output
    .first()
    .is_some_and(|output| owns(wallet, &output.script_pubkey))
  {
    return Err(refused(
      "the payment does not go to an address of this wallet's",
    ));
  }
  Ok((cosigned, placed))
}

/// The things on `coin` that land in output `vout` of `tx`, each where it lands.
fn carried(tx: &Transaction, spent: &[Spent], coin: &Spent, vout: usize) -> Vec<Thing> {
  let value = |outpoint: OutPoint| {
    spent
      .iter()
      .find(|coin| coin.outpoint == outpoint)
      .map(|coin| coin.output.value.to_sat())
  };
  let inputs = tx
    .input
    .iter()
    .filter_map(|input| value(input.previous_output))
    .collect::<Vec<u64>>();
  let outputs = tx
    .output
    .iter()
    .map(|output| output.value.to_sat())
    .collect::<Vec<u64>>();
  let Some(index) = tx
    .input
    .iter()
    .position(|input| input.previous_output == coin.outpoint)
  else {
    return Vec::new();
  };
  let lands_there = |thing: &Thing| match lands(&inputs, &outputs, index, thing.offset) {
    Some((output, offset)) if output == vout && inputs.len() == tx.input.len() => Some(Thing {
      id: thing.id.clone(),
      offset,
    }),
    _ => None,
  };
  coin.things.iter().filter_map(lands_there).collect()
}

/// Whether `back` is the way back for a coin in its place and nothing else: it spends that coin alone, to one
/// output at an address of the wallet's, with everything on the coin still on it and no more than `most` of its
/// value to the network.
pub fn returning(wallet: &Wallet, back: &Transaction, placed: &Spent, most: u64) -> Result<()> {
  let alone = back.input.len() == 1 && back.input[0].previous_output == placed.outpoint;
  let home = back.output.first().filter(|_| back.output.len() == 1);
  let Some(home) = home.filter(|home| alone && owns(wallet, &home.script_pubkey)) else {
    return Err(refused(
      "it does not bring the coin back to this wallet, and nothing else",
    ));
  };
  let runes_go = placed.runes.is_empty() || rune_target(back)? == Some(0);
  if carried(back, std::slice::from_ref(placed), placed, 0).len() != placed.things.len()
    || !runes_go
  {
    return Err(refused(
      "bringing the coin back would lose something that is on it",
    ));
  }
  let taken = placed
    .output
    .value
    .to_sat()
    .saturating_sub(home.value.to_sat());
  if taken > most {
    return Err(refused(format!(
      "the network would take {taken} litoshis out of the coin, over the {most} litoshis this wallet allows"
    )));
  }
  Ok(())
}

fn message(
  tx: &Transaction,
  index: usize,
  spent: &[TxOut],
  leaf: Option<TapLeafHash>,
  holds: Holds,
) -> Result<Message> {
  let mut cache = SighashCache::new(tx);
  let (prevouts, kind) = match holds {
    Holds::Whole if spent.len() == tx.input.len() => {
      (Prevouts::All(spent), TapSighashType::Default)
    }
    Holds::Pair if index < spent.len() => (
      Prevouts::One(index, spent[index].clone()),
      TapSighashType::SinglePlusAnyoneCanPay,
    ),
    _ => return Err(Error::invalid("Each input needs the output it spends")),
  };
  let sighash = match leaf {
    Some(leaf) => cache.taproot_script_spend_signature_hash(index, &prevouts, leaf, kind),
    None => cache.taproot_key_spend_signature_hash(index, &prevouts, kind),
  };
  let sighash = sighash
    .map_err(|_| Error::invalid(format!("Input {index} has no output beside it to hold to")))?;
  Ok(Message::from_digest(sighash.to_byte_array()))
}

/// A signature by the place's script for input `index`, with the wallet's key for `address` (the owner's for the
/// terms, with Holds::Pair; a co-signer's for a whole sale, with Holds::Whole). `spent` is the output each input
/// spends. It is half of what the script asks for and is no witness by itself.
pub fn sign_leaf(
  wallet: &Wallet,
  address: &str,
  tx: &Transaction,
  index: usize,
  spent: &[TxOut],
  cosigned: &Cosigned,
  holds: Holds,
) -> Result<Signature> {
  if !wallet.can_sign() {
    return Err(Error::Locked);
  }
  let keypair = wallet
    .keypair(address)
    .ok_or_else(|| Error::invalid(format!("{address} is not an address of this wallet")))?;
  let message = message(tx, index, spent, Some(cosigned.leaf_hash()), holds)?;
  Ok(Signature {
    signature: wallet.secp().sign_schnorr(&message, &keypair),
    sighash_type: match holds {
      Holds::Whole => TapSighashType::Default,
      Holds::Pair => TapSighashType::SinglePlusAnyoneCanPay,
    },
  })
}

/// The owner takes a coin out of its place alone: input `index` of `tx`, signed by the place's key over the whole
/// transaction. `address` is the address the coin was at before it was moved in.
pub fn sign_out(
  wallet: &Wallet,
  address: &str,
  tx: &mut Transaction,
  index: usize,
  spent: &[TxOut],
  cosigned: &Cosigned,
) -> Result<()> {
  if !wallet.can_sign() {
    return Err(Error::Locked);
  }
  let keypair = wallet
    .keypair(address)
    .ok_or_else(|| Error::invalid(format!("{address} is not an address of this wallet")))?;
  let message = message(tx, index, spent, None, Holds::Whole)?;
  let tweaked = keypair
    .tap_tweak(wallet.secp(), cosigned.spend().merkle_root())
    .to_keypair();
  let signature = Signature {
    signature: wallet.secp().sign_schnorr(&message, &tweaked),
    sighash_type: TapSighashType::Default,
  };
  tx.input[index].witness = Witness::from_slice(&[signature.to_vec()]);
  Ok(())
}

/// A sale as a wallet is handed one, and signs: the move, the terms and the way back, each a PSBT, come back with
/// the wallet's signature in it (the move by the coin's key, the terms by the place's script, the way back by the
/// place's key). `spent` is every coin the move spends, as the chain has it. Nothing is signed unless the three are
/// the sale `asked` says they are (consigning, returning).
pub fn consign(
  wallet: &Wallet,
  psbts: [&[u8]; 3],
  spent: &[Spent],
  cosigner: XOnlyPublicKey,
  asked: &Selling,
  most: u64,
) -> Result<[Vec<u8>; 3]> {
  let [moves, terms, back] = psbts.map(read);
  let (mut moves, terms, mut back) = (moves?.tx, terms?.tx, back?.tx);
  let (cosigned, placed) = consigning(wallet, &moves, &terms, spent, cosigner, asked, most)?;
  returning(wallet, &back, &placed, most)?;
  let output = |outpoint: OutPoint| {
    spent
      .iter()
      .find(|coin| coin.outpoint == outpoint)
      .map(|coin| coin.output.clone())
  };
  let outputs = moves
    .input
    .iter()
    .map(|input| output(input.previous_output))
    .collect::<Option<Vec<TxOut>>>();
  let outputs = outputs.ok_or_else(|| refused("it spends a coin nobody can say anything of"))?;
  let own = |output: &TxOut| {
    address_of(&output.script_pubkey, wallet.network())
      .filter(|address| wallet.owns(address).is_some())
  };
  let address = outputs
    .iter()
    .find_map(own)
    .ok_or_else(|| Error::bug("a sale of nothing of the wallet's got as far as signing"))?;
  let there = [placed.output.clone()];
  sign_own(wallet, &mut moves, &outputs, Holds::Whole)?;
  let by_script = sign_leaf(wallet, &address, &terms, 0, &there, &cosigned, Holds::Pair)?;
  sign_out(wallet, &address, &mut back, 0, &there, &cosigned)?;
  let mut terms = container(psbts[1])?;
  terms.inputs[0]
    .tap_script_sigs
    .insert((cosigned.owner, cosigned.leaf_hash()), by_script);
  Ok([
    answer(psbts[0], &moves)?,
    terms.serialize(),
    answer(psbts[2], &back)?,
  ])
}

/// A request to withdraw terms names them by their txid and the listing the co-signer took them as (32 bytes it
/// gave the listing), under this tag, as a tagged hash in BIP 340's manner: SHA256(T || T || terms || listing),
/// T = SHA256(tag), the txid as its bytes (not the reversed hex). So a request for one listing never ends another,
/// not even the same terms listed again. The co-signer makes the same hash for itself.
const WITHDRAW_TAG: &str = "ni/cosign/withdraw";

fn withdrawal_message(terms: Txid, listing: &[u8; 32]) -> Message {
  let tag = sha256::Hash::hash(WITHDRAW_TAG.as_bytes()).to_byte_array();
  Message::from_digest(
    sha256::Hash::hash(&[tag, tag, terms.to_byte_array(), *listing].concat()).to_byte_array(),
  )
}

/// The owner's request to the co-signer to stop signing for the terms with txid `terms`, listed as `listing`, by
/// their key for `address` (the place's own). It moves nothing and gives nothing away: the most it can do is end a
/// sale of the owner's own, which is what it is for.
pub fn withdrawal(
  wallet: &Wallet,
  address: &str,
  terms: Txid,
  listing: &[u8; 32],
) -> Result<[u8; 64]> {
  if !wallet.can_sign() {
    return Err(Error::Locked);
  }
  let keypair = wallet
    .keypair(address)
    .ok_or_else(|| Error::invalid(format!("{address} is not an address of this wallet")))?;
  Ok(
    *wallet
      .secp()
      .sign_schnorr(&withdrawal_message(terms, listing), &keypair)
      .as_ref(),
  )
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{address::script_for, network::Network, tx::unsigned},
    bitcoin::{Amount, Psbt},
  };

  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
  const NAME: &str = "moon";

  fn wallets() -> (Wallet, Wallet) {
    let other = crate::keys::generate_mnemonic(12).unwrap();
    (
      Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap(),
      Wallet::from_mnemonic(&other, Network::Regtest).unwrap(),
    )
  }

  fn at(wallet: &Wallet, index: u32, value: u64) -> TxOut {
    let script = script_for(&wallet.receive(index).address, Network::Regtest).unwrap();
    TxOut {
      value: Amount::from_sat(value),
      script_pubkey: script,
    }
  }

  fn key(wallet: &Wallet, index: u32) -> XOnlyPublicKey {
    wallet.receive(index).pubkey.parse().unwrap()
  }

  fn outpoint(n: u8) -> OutPoint {
    OutPoint {
      txid: Txid::from_byte_array([n; 32]),
      vout: 0,
    }
  }

  /// The owner's coin with a name 300 sats in, the place it goes to with the other wallet as co-signer, the move
  /// (222 out of the coin to the network) and the terms (49,000,000 to the owner).
  struct Sale {
    owner: Wallet,
    market: Wallet,
    spent: Vec<Spent>,
    cosigned: Cosigned,
    moves: Transaction,
    terms: Transaction,
    asked: Selling,
  }

  impl Sale {
    fn new() -> Self {
      let (owner, market) = wallets();
      let coin = Spent {
        outpoint: outpoint(7),
        output: at(&owner, 0, 10_000),
        things: vec![Thing {
          id: NAME.into(),
          offset: 300,
        }],
        runes: Vec::new(),
      };
      let cosigned = Cosigned {
        owner: key(&owner, 0),
        cosigner: key(&market, 0),
      };
      let into = TxOut {
        value: Amount::from_sat(9_778),
        script_pubkey: cosigned.script(),
      };
      let moves = unsigned(&[coin.outpoint], vec![into]);
      let terms = unsigned(&[outpoint(0)], vec![at(&owner, 1, 49_000_000)]);
      let asked = Selling {
        runes: Vec::new(),
        give: vec![NAME.into()],
        receive: 49_000_000,
      };
      let mut sale = Self {
        owner,
        market,
        spent: vec![coin],
        cosigned,
        moves,
        terms,
        asked,
      };
      sale.follow();
      sale
    }

    /// The terms are for wherever the move puts the coin.
    fn follow(&mut self) {
      let vout = self
        .moves
        .output
        .iter()
        .position(|output| output.script_pubkey == self.cosigned.script());
      self.terms.input[0].previous_output = OutPoint {
        txid: self.moves.compute_txid(),
        vout: vout.unwrap_or(0) as u32,
      };
    }

    fn check(&self) -> Result<(Cosigned, Spent)> {
      consigning(
        &self.owner,
        &self.moves,
        &self.terms,
        &self.spent,
        self.cosigned.cosigner,
        &self.asked,
        1_000,
      )
    }

    fn said(mut self, change: impl FnOnce(&mut Self)) -> String {
      change(&mut self);
      self.follow();
      self.check().unwrap_err().to_string()
    }
  }

  fn good(signature: &Signature, message: Message, key: XOnlyPublicKey) -> bool {
    Secp256k1::verification_only()
      .verify_schnorr(&signature.signature, &message, &key)
      .is_ok()
  }

  #[test]
  fn the_place_is_the_owners_whoever_the_cosigner_is() {
    let sale = Sale::new();
    let (cosigned, placed) = sale.check().unwrap();
    assert_eq!(cosigned, sale.cosigned);
    // the coin as it will be there: a little smaller, the name where it was
    assert_eq!(placed.output.value.to_sat(), 9_778);
    assert_eq!(
      placed.things,
      [Thing {
        id: NAME.into(),
        offset: 300
      }]
    );
    assert_eq!(placed.outpoint, sale.terms.input[0].previous_output);
    // the script is multi_a(2, owner, co-signer), and is read back only as that
    let leaf = cosigned.leaf();
    assert_eq!(leaf.len(), 70);
    assert_eq!(leaf.as_bytes()[33..35], [0xac, 0x20]);
    assert_eq!(leaf.as_bytes()[67..], [0xba, 0x52, 0x9c]);
    assert_eq!(Cosigned::of(&leaf, cosigned.owner), Some(cosigned));
    assert_eq!(Cosigned::of(&leaf, cosigned.cosigner), None);
    assert_eq!(
      Cosigned::of(&at(&sale.owner, 0, 1).script_pubkey, cosigned.owner),
      None
    );
    assert_eq!(
      place(&sale.owner, &sale.spent[0].output, cosigned.cosigner),
      Some(cosigned)
    );
    assert_eq!(
      place(&sale.market, &sale.spent[0].output, cosigned.cosigner),
      None
    );
    // another co-signer is another place, and still the owner's
    let other = Cosigned {
      cosigner: key(&sale.market, 5),
      ..cosigned
    };
    assert_ne!(other.script(), cosigned.script());
  }

  #[test]
  fn the_move_may_carry_someone_elses_coin_to_pay_the_network() {
    // a market's small coin goes in after the owner's and pays the fee: the owner's coin arrives whole
    let mut sale = Sale::new();
    let anchor = Spent {
      outpoint: outpoint(8),
      output: at(&sale.market, 2, 5_000),
      things: vec![],
      runes: Vec::new(),
    };
    sale.moves = unsigned(
      &[sale.spent[0].outpoint, anchor.outpoint],
      vec![
        TxOut {
          value: Amount::from_sat(10_000),
          script_pubkey: sale.cosigned.script(),
        },
        at(&sale.market, 2, 4_700),
      ],
    );
    sale.spent.push(anchor);
    sale.follow();
    let (_, placed) = sale.check().unwrap();
    assert_eq!(
      (placed.output.value.to_sat(), placed.things[0].offset),
      (10_000, 300)
    );
    // in front of the owner's coin it would push the name out of place: into the other's change, here
    let mut wrong = Sale::new();
    let anchor = Spent {
      outpoint: outpoint(8),
      output: at(&wrong.market, 2, 5_000),
      things: vec![],
      runes: Vec::new(),
    };
    wrong.moves = unsigned(
      &[anchor.outpoint, wrong.spent[0].outpoint],
      vec![
        TxOut {
          value: Amount::from_sat(4_700),
          script_pubkey: wrong.cosigned.script(),
        },
        at(&wrong.market, 2, 10_000),
      ],
    );
    wrong.spent.push(anchor);
    wrong.follow();
    assert!(wrong.check().is_err());
    // and a second coin of the wallet's own has no business in it
    let mut two = Sale::new();
    two.spent.push(Spent {
      outpoint: outpoint(9),
      output: at(&two.owner, 3, 50_000),
      things: vec![],
      runes: Vec::new(),
    });
    assert_eq!(
      two.check().unwrap_err().to_string(),
      "Not signed: it does not move one coin of this wallet's, and only one"
    );
  }

  #[test]
  fn a_sale_that_is_not_what_it_says_is_not_signed() {
    let honest = Sale::new();
    let (thief, elsewhere) = (
      key(&honest.market, 9),
      at(&honest.market, 9, 9_778).script_pubkey,
    );
    let nowhere =
      "Not signed: it does not move the coin to a place only this wallet can take it out of";
    // the coin is moved to someone else's address, or to a place whose key is someone else's
    assert_eq!(
      Sale::new().said(|sale| sale.moves.output[0].script_pubkey = elsewhere.clone()),
      nowhere
    );
    let theirs = Cosigned {
      owner: thief,
      cosigner: honest.cosigned.cosigner,
    };
    assert_eq!(
      Sale::new().said(|sale| sale.moves.output[0].script_pubkey = theirs.script()),
      nowhere
    );
    // or to a place with the two keys the other way round
    let swapped = Cosigned {
      owner: honest.cosigned.cosigner,
      cosigner: honest.cosigned.owner,
    };
    assert_eq!(
      Sale::new().said(|sale| sale.moves.output[0].script_pubkey = swapped.script()),
      nowhere
    );
    // the move would leave the name behind as the network's, or in someone else's output
    let lost =
      "Not signed: moving the coin would lose something that is on it, or take money with it";
    assert_eq!(
      Sale::new().said(|sale| sale.moves.output[0].value = Amount::from_sat(300)),
      lost
    );
    assert_eq!(
      Sale::new().said(|sale| {
        sale.moves.output[0].value = Amount::from_sat(9_000);
        sale.moves.output.insert(
          0,
          TxOut {
            value: Amount::from_sat(500),
            script_pubkey: elsewhere.clone(),
          },
        );
      }),
      lost
    );
    // the network takes more out of the coin than the wallet allows
    assert_eq!(
      Sale::new().said(|sale| sale.moves.output[0].value = Amount::from_sat(8_000)),
      "Not signed: the network would take 2000 litoshis out of the coin, over the 1000 litoshis this wallet allows"
    );
    // the terms pay someone else, or less than is said, or are for another coin
    assert_eq!(
      Sale::new().said(|sale| sale.terms.output[0].script_pubkey = elsewhere.clone()),
      "Not signed: what it would be paid does not come to this wallet"
    );
    assert_eq!(
      Sale::new().said(|sale| sale.asked.receive += 1),
      "Not signed: it would be paid 49000000 litoshis, not the 49000001 litoshis it says"
    );
    let mut other = Sale::new();
    other.terms.input[0].previous_output.vout = 1;
    assert_eq!(
      other.check().unwrap_err().to_string(),
      "Not signed: it is not for the coin it names"
    );
    // somebody else's coin
    let mut theirs = Sale::new();
    theirs.spent[0].output = at(&theirs.market, 0, 10_000);
    assert!(theirs.check().is_err());
  }

  #[test]
  fn the_way_back_brings_the_coin_home_and_nothing_else() {
    let sale = Sale::new();
    let (_, placed) = sale.check().unwrap();
    let back = unsigned(&[placed.outpoint], vec![at(&sale.owner, 0, 9_556)]);
    assert!(returning(&sale.owner, &back, &placed, 1_000).is_ok());
    let said = |back: &Transaction| {
      returning(&sale.owner, back, &placed, 1_000)
        .unwrap_err()
        .to_string()
    };
    let elsewhere = "Not signed: it does not bring the coin back to this wallet, and nothing else";
    assert_eq!(
      said(&unsigned(
        &[placed.outpoint],
        vec![at(&sale.market, 0, 9_556)]
      )),
      elsewhere
    );
    assert_eq!(
      said(&unsigned(
        &[placed.outpoint],
        vec![at(&sale.owner, 0, 9_000), at(&sale.owner, 1, 500)]
      )),
      elsewhere
    );
    assert_eq!(
      said(&unsigned(
        &[placed.outpoint, outpoint(9)],
        vec![at(&sale.owner, 0, 9_556)]
      )),
      elsewhere
    );
    assert_eq!(
      said(&unsigned(&[outpoint(9)], vec![at(&sale.owner, 0, 9_556)])),
      elsewhere
    );
    assert_eq!(
      said(&unsigned(&[placed.outpoint], vec![at(&sale.owner, 0, 200)])),
      "Not signed: bringing the coin back would lose something that is on it"
    );
    assert!(
      said(&unsigned(
        &[placed.outpoint],
        vec![at(&sale.owner, 0, 8_000)]
      ))
      .contains("out of the coin")
    );
  }

  #[test]
  fn the_two_signatures_and_the_way_out() {
    let sale = Sale::new();
    let (cosigned, placed) = sale.check().unwrap();
    let owner_at = sale.owner.receive(0).address;
    // the owner's terms: by the script, for the coin and its payout alone
    let spent = [placed.output.clone()];
    let terms = sign_leaf(
      &sale.owner,
      &owner_at,
      &sale.terms,
      0,
      &spent,
      &cosigned,
      Holds::Pair,
    )
    .unwrap();
    assert_eq!(terms.sighash_type, TapSighashType::SinglePlusAnyoneCanPay);
    let said = message(
      &sale.terms,
      0,
      &spent,
      Some(cosigned.leaf_hash()),
      Holds::Pair,
    )
    .unwrap();
    assert!(good(&terms, said, cosigned.owner));
    // it is no signature by the place's key, so it opens nothing alone
    let place_key = XOnlyPublicKey::from_slice(&cosigned.script().as_bytes()[2..]).unwrap();
    assert!(!good(
      &terms,
      message(&sale.terms, 0, &spent, None, Holds::Pair).unwrap(),
      place_key
    ));

    // a purchase around it: the co-signer signs the whole of it, by the same script
    let funds = at(&sale.market, 3, 60_000_000);
    let buy = unsigned(
      &[placed.outpoint, outpoint(8)],
      vec![sale.terms.output[0].clone(), at(&sale.market, 4, 10_000)],
    );
    let all = [placed.output.clone(), funds];
    let market_at = sale.market.receive(0).address;
    let whole = sign_leaf(
      &sale.market,
      &market_at,
      &buy,
      0,
      &all,
      &cosigned,
      Holds::Whole,
    )
    .unwrap();
    assert!(good(
      &whole,
      message(&buy, 0, &all, Some(cosigned.leaf_hash()), Holds::Whole).unwrap(),
      cosigned.cosigner
    ));
    // the owner's terms hold in it as they are, and the co-signer's signature holds in no other transaction
    assert!(good(
      &terms,
      message(&buy, 0, &all, Some(cosigned.leaf_hash()), Holds::Pair).unwrap(),
      cosigned.owner
    ));
    let mut other = buy.clone();
    other.output[1].value = Amount::from_sat(9_999);
    assert!(!good(
      &whole,
      message(&other, 0, &all, Some(cosigned.leaf_hash()), Holds::Whole).unwrap(),
      cosigned.cosigner
    ));
    // the witness of that spend: the co-signer's signature under the owner's, then the script and its proof
    let witness = cosigned.witness(&terms, &whole);
    assert_eq!(witness.len(), 4);
    assert_eq!(
      (
        witness[0].len(),
        witness[1].len(),
        witness[2].len(),
        witness[3].len()
      ),
      (64, 65, 70, 33)
    );

    // and the owner takes the coin out alone, by the place's own key
    let mut out = unsigned(&[placed.outpoint], vec![at(&sale.owner, 0, 9_556)]);
    sign_out(&sale.owner, &owner_at, &mut out, 0, &spent, &cosigned).unwrap();
    let signature = Signature::from_slice(&out.input[0].witness[0]).unwrap();
    assert!(good(
      &signature,
      message(&out, 0, &spent, None, Holds::Whole).unwrap(),
      place_key
    ));
    // which nobody else can do
    sign_out(&sale.market, &market_at, &mut out, 0, &spent, &cosigned).unwrap();
    let theirs = Signature::from_slice(&out.input[0].witness[0]).unwrap();
    assert!(!good(
      &theirs,
      message(&out, 0, &spent, None, Holds::Whole).unwrap(),
      place_key
    ));
  }

  #[test]
  fn a_sale_handed_over_as_three_psbts_comes_back_signed() {
    let sale = Sale::new();
    let (cosigned, placed) = sale.check().unwrap();
    let back = unsigned(&[placed.outpoint], vec![at(&sale.owner, 0, 9_556)]);
    let psbt = |tx: &Transaction| Psbt::from_unsigned_tx(tx.clone()).unwrap().serialize();
    let handed = [psbt(&sale.moves), psbt(&sale.terms), psbt(&back)];
    let consign = |psbts: [&[u8]; 3], asked: &Selling| {
      consign(
        &sale.owner,
        psbts,
        &sale.spent,
        cosigned.cosigner,
        asked,
        1_000,
      )
    };
    let signed = consign([&handed[0], &handed[1], &handed[2]], &sale.asked).unwrap();
    let [moves, terms, home] = signed.map(|psbt| Psbt::deserialize(&psbt).unwrap());
    // the move by the coin's key, the way back by the place's, each over the whole of its transaction
    let key = |script: &Script| XOnlyPublicKey::from_slice(&script.as_bytes()[2..]).unwrap();
    let (here, there) = ([sale.spent[0].output.clone()], [placed.output.clone()]);
    let moved = message(&sale.moves, 0, &here, None, Holds::Whole).unwrap();
    assert!(good(
      &moves.inputs[0].tap_key_sig.unwrap(),
      moved,
      key(&here[0].script_pubkey)
    ));
    let returned = message(&back, 0, &there, None, Holds::Whole).unwrap();
    assert!(good(
      &home.inputs[0].tap_key_sig.unwrap(),
      returned,
      key(&there[0].script_pubkey)
    ));
    // the terms by the place's script, for the coin there and its payout alone, and by no key that opens the place
    let said = terms.inputs[0].tap_script_sigs[&(cosigned.owner, cosigned.leaf_hash())];
    assert_eq!(said.sighash_type, TapSighashType::SinglePlusAnyoneCanPay);
    let agreed = message(
      &sale.terms,
      0,
      &there,
      Some(cosigned.leaf_hash()),
      Holds::Pair,
    )
    .unwrap();
    assert!(good(&said, agreed, cosigned.owner));
    assert_eq!(terms.inputs[0].tap_key_sig, None);

    // nothing is signed for a sale that is not what it says: a way back to someone else, another price
    let elsewhere = psbt(&unsigned(
      &[placed.outpoint],
      vec![at(&sale.market, 0, 9_556)],
    ));
    assert!(consign([&handed[0], &handed[1], &elsewhere], &sale.asked).is_err());
    let more = Selling {
      runes: Vec::new(),
      give: sale.asked.give.clone(),
      receive: sale.asked.receive + 1,
    };
    assert!(consign([&handed[0], &handed[1], &handed[2]], &more).is_err());
    assert!(consign([&handed[1], &handed[0], &handed[2]], &sale.asked).is_err());

    // S4: terms paying proceeds back into the sale box (not the wallet's own spendable address) are refused
    let mut terms_into_box = sale.terms.clone();
    terms_into_box.output[0].script_pubkey = cosigned.script();
    let boxed_terms = psbt(&terms_into_box);
    let err = consign([&handed[0], &boxed_terms, &handed[2]], &sale.asked).unwrap_err();
    assert!(
      err.to_string().contains("address of this wallet's"),
      "unexpected error: {err}"
    );
  }

  #[test]
  fn a_withdrawal_is_the_owners_and_names_its_terms() {
    let sale = Sale::new();
    let terms = sale.terms.compute_txid();
    let listing = [7; 32];
    let signed = withdrawal(&sale.owner, &sale.owner.receive(0).address, terms, &listing).unwrap();
    let signature = bitcoin::secp256k1::schnorr::Signature::from_slice(&signed).unwrap();
    let verify = |terms: Txid, listing: &[u8; 32], key: XOnlyPublicKey| {
      Secp256k1::verification_only()
        .verify_schnorr(&signature, &withdrawal_message(terms, listing), &key)
        .is_ok()
    };
    assert!(verify(terms, &listing, key(&sale.owner, 0)));
    assert!(!verify(
      sale.moves.compute_txid(),
      &listing,
      key(&sale.owner, 0)
    ));
    assert!(!verify(terms, &[8; 32], key(&sale.owner, 0)));
    assert!(!verify(terms, &listing, key(&sale.market, 0)));
    assert!(
      withdrawal(
        &sale.owner,
        &sale.market.receive(0).address,
        terms,
        &listing
      )
      .is_err()
    );
    // the co-signer's own vector: the txid as written, taken back to its bytes, then the listing
    let terms: Txid = "1f1e1d1c1b1a191817161514131211100f0e0d0c0b0a09080706050403020100"
      .parse()
      .unwrap();
    assert_eq!(
      withdrawal_message(terms, &[0x22; 32]).as_ref().to_vec(),
      bitcoin::hex::FromHex::from_hex(
        "a50b6e3ec9ec6ed9f54e5da922d64142c16a0d3eb49f936cd9a5754d693b2ac7"
      )
      .map(|bytes: Vec<u8>| bytes)
      .unwrap()
    );
  }
}
