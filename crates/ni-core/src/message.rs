// Signed messages, as BIP-322's "simple" signatures: what a site asks a wallet to sign for a login, or anyone for a
// proof that an address is theirs. UniSat's signMessage(text, "bip322-simple") gives the same, and so does the noshi
// extension (extension/packages/wallet-bitcoin/src/message/bip322-simple.ts), which is UniSat's code; Magic Eden-style
// tools verify these.
//
// BIP-322 has no chain prefix: the message is hashed with the tag "BIP0322-signed-message" on every chain, Litecoin
// too. "Litecoin Signed Message:\n" is the older signmessage's prefix (Litecoin Core's, and the extension's "ecdsa"
// type), which signs with a legacy key and has no meaning for a Taproot address.
//
// The signature is a transaction's witness, never a transaction anyone could send: `to_spend` (version 0, an input from
// no coin whose scriptSig carries the message's hash, one output of nothing to the address) and `to_sign` (version 0,
// spending it into an OP_RETURN of nothing), signed as any key-path spend of the address is (tx.rs, sign_key_path:
// SIGHASH_DEFAULT, 64 bytes). The signature is that witness, serialized as Bitcoin serializes a witness, in base64.
//
// Only this wallet's Taproot addresses sign here (every address it has is one); verify takes any Taproot address and
// a 64-byte signature or a 65-byte one with its sighash type, as BIP-322's own test vector has.

use {
  crate::{
    address::taproot_script,
    error::{Error, Result},
    keys::Wallet,
    network::Network,
    tx::{sign_key_path, tx_out},
  },
  base64::{Engine, engine::general_purpose::STANDARD as BASE64},
  bitcoin::{
    Amount, OutPoint, ScriptBuf, Sequence, TapSighashType, Transaction, TxIn, TxOut, Txid, Witness,
    absolute::LockTime,
    consensus::encode::{deserialize, serialize},
    hashes::{Hash, HashEngine, sha256},
    key::{Secp256k1, XOnlyPublicKey},
    opcodes::all::OP_RETURN,
    script::{Builder, PushBytesBuf},
    secp256k1::{Message, schnorr},
    sighash::{Prevouts, SighashCache},
    transaction::Version,
  },
};

/// The most a message may be, in bytes: as the extension's signMessage allows (10,000 characters).
pub const MOST_MESSAGE: usize = 10_000;

/// BIP-322's message hash: SHA-256 tagged with "BIP0322-signed-message".
pub fn message_hash(message: &[u8]) -> [u8; 32] {
  let tag = sha256::Hash::hash(b"BIP0322-signed-message");
  let mut engine = sha256::Hash::engine();
  engine.input(tag.as_ref());
  engine.input(tag.as_ref());
  engine.input(message);
  sha256::Hash::from_engine(engine).to_byte_array()
}

/// BIP-322's `to_spend`: the message's hash in the scriptSig of an input from no coin, and one output of nothing to the
/// address that signs.
fn to_spend(script: &ScriptBuf, message: &[u8]) -> Transaction {
  let hash = PushBytesBuf::from(message_hash(message));
  Transaction {
    version: Version(0),
    lock_time: LockTime::ZERO,
    input: vec![TxIn {
      previous_output: OutPoint {
        txid: Txid::all_zeros(),
        vout: 0xFFFF_FFFF,
      },
      script_sig: Builder::new().push_int(0).push_slice(hash).into_script(),
      sequence: Sequence::ZERO,
      witness: Witness::new(),
    }],
    output: vec![TxOut {
      value: Amount::ZERO,
      script_pubkey: script.clone(),
    }],
  }
}

/// BIP-322's `to_sign`: `to_spend`'s output spent into an OP_RETURN of nothing; its witness is the signature.
fn to_sign(script: &ScriptBuf, message: &[u8]) -> Transaction {
  Transaction {
    version: Version(0),
    lock_time: LockTime::ZERO,
    input: vec![TxIn {
      previous_output: OutPoint {
        txid: to_spend(script, message).compute_txid(),
        vout: 0,
      },
      script_sig: ScriptBuf::new(),
      sequence: Sequence::ZERO,
      witness: Witness::new(),
    }],
    output: vec![TxOut {
      value: Amount::ZERO,
      script_pubkey: Builder::new().push_opcode(OP_RETURN).into_script(),
    }],
  }
}

/// A message's words as signed: refused when there are none or more than MOST_MESSAGE bytes.
pub fn check_message(message: &str) -> Result<()> {
  if message.is_empty() {
    return Err(Error::invalid("There is no message to sign"));
  }
  if message.len() > MOST_MESSAGE {
    return Err(Error::invalid(format!(
      "A message is at most {MOST_MESSAGE} bytes; this one is {}",
      message.len()
    )));
  }
  Ok(())
}

/// Signs `message` with the key of `address`, one of the wallet's, as BIP-322's simple signature: base64.
pub fn sign_message(wallet: &Wallet, address: &str, message: &str) -> Result<String> {
  check_message(message)?;
  let script = taproot_script(address, wallet.network(), "Address")?;
  let mut tx = to_sign(&script, message.as_bytes());
  sign_key_path(
    &mut tx,
    0,
    &[tx_out(&script, 0)],
    wallet,
    address,
    "The message",
  )?;
  let signature = BASE64.encode(serialize(&tx.input[0].witness));
  // what was signed is checked before it is handed over, as a transaction is (tx.rs, check_signed)
  if !verify_script(&script, message.as_bytes(), &signature)? {
    return Err(Error::bug("a message signature that doesn't verify"));
  }
  Ok(signature)
}

/// Whether `signature` (base64) is `address`'s BIP-322 simple signature of `message`. An address that isn't Taproot
/// is refused; a signature that doesn't decode is not one.
pub fn verify_message(
  network: Network,
  address: &str,
  message: &str,
  signature: &str,
) -> Result<bool> {
  let script = taproot_script(address, network, "Address")?;
  verify_script(&script, message.as_bytes(), signature)
}

fn verify_script(script: &ScriptBuf, message: &[u8], signature: &str) -> Result<bool> {
  if !script.is_p2tr() {
    return Err(Error::invalid(
      "Only a Taproot address's signature is checked here",
    ));
  }
  let Ok(bytes) = BASE64.decode(signature.trim()) else {
    return Ok(false);
  };
  let Ok(witness) = deserialize::<Witness>(&bytes) else {
    return Ok(false);
  };
  // a key-path spend: one item, the signature, with its sighash type when it isn't the default
  let (Some(item), 1) = (witness.nth(0), witness.len()) else {
    return Ok(false);
  };
  let (signature, sighash) = match item.len() {
    64 => (item, TapSighashType::Default),
    65 => match TapSighashType::from_consensus_u8(item[64]) {
      Ok(TapSighashType::Default) | Err(_) => return Ok(false),
      Ok(kind) => (&item[..64], kind),
    },
    _ => return Ok(false),
  };
  let Ok(signature) = schnorr::Signature::from_slice(signature) else {
    return Ok(false);
  };
  let Ok(key) = XOnlyPublicKey::from_slice(&script.as_bytes()[2..34]) else {
    return Ok(false);
  };
  let tx = to_sign(script, message);
  let prevouts = [tx_out(script, 0)];
  let hash = SighashCache::new(&tx)
    .taproot_key_spend_signature_hash(0, &Prevouts::All(&prevouts), sighash)
    .map_err(|err| Error::bug(format!("a message's sighash: {err}")))?;
  Ok(
    Secp256k1::verification_only()
      .verify_schnorr(
        &signature,
        &Message::from_digest(hash.to_byte_array()),
        &key,
      )
      .is_ok(),
  )
}

#[cfg(test)]
mod tests {
  use super::*;

  // The BIP86 test-vector phrase (public)
  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  #[test]
  fn hashes_as_bip322_does() {
    // BIP-322's test vectors
    assert_eq!(
      hex::encode(message_hash(b"")),
      "c90c269c4f8fcbe6880f72a721ddfbf1914268a794cbb21cfafee13770ae19f1"
    );
    assert_eq!(
      hex::encode(message_hash(b"Hello World")),
      "f0eb03b1a75ac6d9847f55c624a99169b5dccba2a31f5b23bea77ba270de0a7a"
    );
  }

  #[test]
  fn verifies_bip322s_taproot_vector() {
    // BIP-322's P2TR vector (bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3, "Hello World"), signed
    // with SIGHASH_ALL: the same witness program, which is all a signature is over, on any chain
    let script = "bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3"
      .parse::<bitcoin::Address<bitcoin::address::NetworkUnchecked>>()
      .unwrap()
      .assume_checked()
      .script_pubkey();
    let signature = "AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ==";
    assert!(verify_script(&script, b"Hello World", signature).unwrap());
    assert!(!verify_script(&script, b"Hello World!", signature).unwrap());
  }

  #[test]
  fn signs_what_verifies_and_nothing_else() {
    for network in [Network::Mainnet, Network::Regtest] {
      let wallet = Wallet::from_mnemonic(PHRASE, network).unwrap();
      let things = wallet.receive(1).address;
      let coins = wallet.receive(0).address;
      let message = "app.example wants you to sign in\nnonce: 7c1d9a";
      let signature = sign_message(&wallet, &things, message).unwrap();
      // one witness item of 64 bytes: SIGHASH_DEFAULT, as UniSat's taproot signatures are
      let witness = deserialize::<Witness>(&BASE64.decode(&signature).unwrap()).unwrap();
      assert_eq!((witness.len(), witness.nth(0).unwrap().len()), (1, 64));
      assert!(verify_message(network, &things, message, &signature).unwrap());
      // not another message, not another address, not a signature changed by a bit
      assert!(!verify_message(network, &things, "app.example", &signature).unwrap());
      assert!(!verify_message(network, &coins, message, &signature).unwrap());
      let mut bytes = BASE64.decode(&signature).unwrap();
      bytes[10] ^= 1;
      assert!(!verify_message(network, &things, message, &BASE64.encode(&bytes)).unwrap());
      assert!(!verify_message(network, &things, message, "not base64!").unwrap());
      // the coin address signs too, for itself
      let theirs = sign_message(&wallet, &coins, message).unwrap();
      assert!(verify_message(network, &coins, message, &theirs).unwrap());
    }
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    // refused: nothing, too much, an address that isn't the wallet's
    assert!(sign_message(&wallet, &wallet.receive(1).address, "").is_err());
    let long = "a".repeat(MOST_MESSAGE + 1);
    assert!(sign_message(&wallet, &wallet.receive(1).address, &long).is_err());
    let other = Wallet::from_mnemonic_with(
      PHRASE,
      Network::Regtest,
      &crate::keys::WalletOptions {
        account: 1,
        ..Default::default()
      },
    )
    .unwrap();
    let error = sign_message(&wallet, &other.receive(0).address, "hello")
      .unwrap_err()
      .to_string();
    assert!(error.contains("not an address of this wallet"), "{error}");
  }
}
