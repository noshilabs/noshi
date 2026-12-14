// A transaction the wallet did not lay out by itself: one made with somebody else, as a sale is. The wallet signs
// only its own inputs of it, in one of two ways, named for what the signature holds its signer to:
//
//   Whole   the whole transaction (SIGHASH_DEFAULT): every input and every output. What a buyer signs.
//   Pair    this input and the output beside it, and nothing else (SIGHASH_SINGLE|ANYONECANPAY): "whoever spends
//           this coin pays me that". What a seller signs ahead of a sale, before there is a buyer.
//
// No other kind is offered: the rest sign a coin away to outputs its owner never saw. Whether the transaction is one
// the person wants is settled before this is called (effect.rs), as it is for everything else the wallet signs.
//
// Such a transaction comes and goes as a PSBT (BIP 174), the format wallets pass half-signed transactions in. It is
// read as a container only (`read`): the transaction, and what the sender claims of it. The reply is the same
// container with the wallet's signatures added and nothing else touched (`answer`).

use {
  crate::{
    address::address_of,
    error::{Error, Result},
    keys::Wallet,
  },
  bitcoin::{
    Psbt, TapSighashType, Transaction, TxOut, Witness,
    hashes::Hash,
    key::TapTweak,
    secp256k1::Message,
    sighash::{Prevouts, SighashCache},
    taproot::Signature,
  },
};

/// What a signature holds its signer to.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Holds {
  Whole,
  Pair,
}

/// What a sender hands over to be signed: the transaction, and for each input the coin it says the input spends
/// and the kind of signature it asks for. The claims are for comparing with what the chain says, never for use.
#[derive(Clone, Debug, PartialEq)]
pub struct Asked {
  pub tx: Transaction,
  pub claims: Vec<Option<TxOut>>,
  pub holds: Vec<Option<Holds>>,
}

pub(crate) fn container(psbt: &[u8]) -> Result<Psbt> {
  Psbt::deserialize(psbt)
    .map_err(|err| Error::invalid(format!("That is not a transaction to sign: {err}")))
}

/// Reads a PSBT. One that asks for any kind of signature but the two is refused here, before anything is looked up.
pub fn read(psbt: &[u8]) -> Result<Asked> {
  let psbt = container(psbt)?;
  let mut holds = Vec::with_capacity(psbt.inputs.len());
  for input in &psbt.inputs {
    holds.push(
      match input.sighash_type.map(|kind| kind.taproot_hash_ty()) {
        None => None,
        Some(Ok(TapSighashType::Default | TapSighashType::All)) => Some(Holds::Whole),
        Some(Ok(TapSighashType::SinglePlusAnyoneCanPay)) => Some(Holds::Pair),
        Some(_) => {
          return Err(Error::Refused(
            "it asks for a kind of signature that gives a coin away to outputs its owner never saw"
              .into(),
          ));
        }
      },
    );
  }
  let claims = psbt
    .inputs
    .iter()
    .map(|input| input.witness_utxo.clone())
    .collect();
  Ok(Asked {
    tx: psbt.unsigned_tx,
    claims,
    holds,
  })
}

/// The reply to a PSBT: the same container, with the signature of every input `signed` carries one for. `signed` is
/// the PSBT's own transaction after `sign_own`.
pub fn answer(psbt: &[u8], signed: &Transaction) -> Result<Vec<u8>> {
  let mut psbt = container(psbt)?;
  if psbt.unsigned_tx.compute_txid() != signed.compute_txid() {
    return Err(Error::bug(
      "the signatures are for another transaction than the one asked",
    ));
  }
  for (input, signed) in psbt.inputs.iter_mut().zip(&signed.input) {
    if let Some(signature) = signed.witness.nth(0).filter(|_| signed.witness.len() == 1) {
      let signature = Signature::from_slice(signature);
      input.tap_key_sig =
        Some(signature.map_err(|err| Error::bug(format!("a signature of our own: {err}")))?);
    }
  }
  Ok(psbt.serialize())
}

/// Signs every input of `tx` that spends a coin at one of the wallet's addresses, by its key. `spent` is the output
/// each input spends, in the inputs' order. How many it signed.
pub fn sign_own(
  wallet: &Wallet,
  tx: &mut Transaction,
  spent: &[TxOut],
  holds: Holds,
) -> Result<usize> {
  if !wallet.can_sign() {
    return Err(Error::Locked);
  }
  if spent.len() != tx.input.len() {
    return Err(Error::invalid("Each input needs the output it spends"));
  }
  let kind = match holds {
    Holds::Whole => TapSighashType::Default,
    Holds::Pair => TapSighashType::SinglePlusAnyoneCanPay,
  };
  let mut signed = 0;
  for index in 0..tx.input.len() {
    let own = address_of(&spent[index].script_pubkey, wallet.network());
    let Some(keypair) = own.and_then(|address| wallet.keypair(&address)) else {
      continue;
    };
    let mut cache = SighashCache::new(&*tx);
    let sighash = match holds {
      Holds::Whole => cache.taproot_key_spend_signature_hash(index, &Prevouts::All(spent), kind),
      Holds::Pair => {
        cache.taproot_key_spend_signature_hash(index, &Prevouts::One(index, &spent[index]), kind)
      }
    }
    .map_err(|_| Error::invalid(format!("Input {index} has no output beside it to hold to")))?;
    let tweaked = keypair.tap_tweak(wallet.secp(), None).to_keypair();
    let signature = Signature {
      signature: wallet
        .secp()
        .sign_schnorr(&Message::from_digest(sighash.to_byte_array()), &tweaked),
      sighash_type: kind,
    };
    tx.input[index].witness = Witness::from_slice(&[signature.to_vec()]);
    signed += 1;
  }
  Ok(signed)
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{address::script_for, network::Network, tx::unsigned},
    bitcoin::{Amount, OutPoint, XOnlyPublicKey},
  };

  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  fn coin(wallet: &Wallet, index: u32, value: u64) -> TxOut {
    let script = script_for(&wallet.receive(index).address, Network::Regtest).unwrap();
    TxOut {
      value: Amount::from_sat(value),
      script_pubkey: script,
    }
  }

  /// Whether input `index` carries a good signature of `kind` by the key of the coin it spends.
  fn good(tx: &Transaction, spent: &[TxOut], index: usize, kind: TapSighashType) -> bool {
    let signature = Signature::from_slice(&tx.input[index].witness[0]).unwrap();
    let prevouts = match kind {
      TapSighashType::Default => Prevouts::All(spent),
      _ => Prevouts::One(index, spent[index].clone()),
    };
    let sighash = SighashCache::new(tx)
      .taproot_key_spend_signature_hash(index, &prevouts, kind)
      .unwrap();
    let key = XOnlyPublicKey::from_slice(&spent[index].script_pubkey.as_bytes()[2..]).unwrap();
    signature.sighash_type == kind
      && bitcoin::secp256k1::Secp256k1::verification_only()
        .verify_schnorr(
          &signature.signature,
          &Message::from_digest(sighash.to_byte_array()),
          &key,
        )
        .is_ok()
  }

  fn outpoint(n: u8) -> OutPoint {
    OutPoint {
      txid: bitcoin::Txid::from_byte_array([n; 32]),
      vout: 0,
    }
  }

  #[test]
  fn signs_its_own_inputs_and_no_one_elses() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let other = Wallet::from_mnemonic(
      &crate::keys::generate_mnemonic(12).unwrap(),
      Network::Regtest,
    )
    .unwrap();
    let spent = [
      coin(&wallet, 0, 6_000),
      coin(&other, 0, 10_000),
      coin(&wallet, 1, 900_000),
    ];
    let pays = vec![coin(&wallet, 2, 16_000), coin(&other, 1, 800_000)];
    let mut tx = unsigned(&[outpoint(1), outpoint(2), outpoint(3)], pays);

    assert_eq!(sign_own(&wallet, &mut tx, &spent, Holds::Whole).unwrap(), 2);
    assert!(good(&tx, &spent, 0, TapSighashType::Default));
    assert!(tx.input[1].witness.is_empty());
    assert!(good(&tx, &spent, 2, TapSighashType::Default));
    assert_eq!(tx.input[0].witness[0].len(), 64);

    // the other's signature for its own coin and the output beside it holds whatever else the transaction becomes
    assert_eq!(sign_own(&other, &mut tx, &spent, Holds::Pair).unwrap(), 1);
    assert_eq!(tx.input[1].witness[0].len(), 65);
    assert!(good(&tx, &spent, 1, TapSighashType::SinglePlusAnyoneCanPay));
    tx.output[0].value += Amount::from_sat(1);
    assert!(good(&tx, &spent, 1, TapSighashType::SinglePlusAnyoneCanPay));
    assert!(!good(&tx, &spent, 0, TapSighashType::Default));
    tx.output[1].value -= Amount::from_sat(1);
    assert!(!good(
      &tx,
      &spent,
      1,
      TapSighashType::SinglePlusAnyoneCanPay
    ));
  }

  #[test]
  fn a_psbt_is_read_as_a_container_and_answered_with_our_signatures_only() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let other = Wallet::from_mnemonic(
      &crate::keys::generate_mnemonic(12).unwrap(),
      Network::Regtest,
    )
    .unwrap();
    let spent = [coin(&wallet, 0, 6_000), coin(&other, 0, 10_000)];
    let tx = unsigned(&[outpoint(1), outpoint(2)], vec![coin(&wallet, 1, 15_000)]);
    let mut psbt = Psbt::from_unsigned_tx(tx.clone()).unwrap();
    psbt.inputs[0].witness_utxo = Some(spent[0].clone());
    psbt.inputs[1].sighash_type = Some(TapSighashType::SinglePlusAnyoneCanPay.into());
    let sent = psbt.serialize();

    let asked = read(&sent).unwrap();
    assert_eq!(asked.tx, tx);
    assert_eq!(asked.claims, [Some(spent[0].clone()), None]);
    assert_eq!(asked.holds, [None, Some(Holds::Pair)]);
    let mut signed = asked.tx.clone();
    assert_eq!(
      sign_own(&wallet, &mut signed, &spent, Holds::Whole).unwrap(),
      1
    );
    let reply = Psbt::deserialize(&answer(&sent, &signed).unwrap()).unwrap();
    assert_eq!(reply.unsigned_tx, tx);
    let signature = reply.inputs[0].tap_key_sig.unwrap();
    assert_eq!(signature.to_vec(), signed.input[0].witness[0].to_vec());
    assert!(reply.inputs[1].tap_key_sig.is_none());
    assert_eq!(reply.inputs[1].sighash_type, psbt.inputs[1].sighash_type);

    // the kinds that give a coin away are refused as they are read, whatever else the PSBT says
    for kind in [
      TapSighashType::None,
      TapSighashType::Single,
      TapSighashType::NonePlusAnyoneCanPay,
      TapSighashType::AllPlusAnyoneCanPay,
    ] {
      psbt.inputs[1].sighash_type = Some(kind.into());
      assert!(
        matches!(read(&psbt.serialize()), Err(Error::Refused(_))),
        "{kind:?}"
      );
    }
    for kind in [TapSighashType::Default, TapSighashType::All] {
      psbt.inputs[1].sighash_type = Some(kind.into());
      assert_eq!(
        read(&psbt.serialize()).unwrap().holds[1],
        Some(Holds::Whole)
      );
    }
    assert!(matches!(read(b"not a psbt"), Err(Error::Invalid(_))));
    // signatures for another transaction are not put into this one
    let another = unsigned(&[outpoint(1), outpoint(2)], vec![coin(&wallet, 1, 14_000)]);
    assert!(matches!(answer(&sent, &another), Err(Error::Bug(_))));
  }

  #[test]
  fn refuses_what_it_cannot_sign_for() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let spent = [coin(&wallet, 0, 6_000), coin(&wallet, 1, 10_000)];
    // the second input has no output beside it
    let mut tx = unsigned(&[outpoint(1), outpoint(2)], vec![coin(&wallet, 2, 15_000)]);
    assert!(sign_own(&wallet, &mut tx, &spent, Holds::Pair).is_err());
    assert!(sign_own(&wallet, &mut tx, &spent[..1], Holds::Whole).is_err());
    let watching = Wallet::watch_only(&wallet.xpub(), Network::Regtest, wallet.account()).unwrap();
    assert!(matches!(
      sign_own(&watching, &mut tx, &spent, Holds::Whole),
      Err(Error::Locked)
    ));
  }
}
