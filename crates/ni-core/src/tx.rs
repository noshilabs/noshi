// What every transaction here shares (ni-wallet's inscribe.js and send.js): version 2, no lock time, ord's
// ENABLE_RBF_NO_LOCKTIME sequence, and taproot inputs only, so every signature is 64 bytes (SIGHASH_DEFAULT), sizes
// and fees are exact, and a txid is known before anything is signed.

use {
  crate::{
    error::{Error, Result},
    keys::Wallet,
  },
  bitcoin::{
    Amount, OutPoint, Script, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Txid, Witness,
    absolute::LockTime,
    hashes::Hash,
    key::{Keypair, TapTweak},
    secp256k1::Message,
    sighash::{Prevouts, SighashCache, TapSighashType},
    taproot::{LeafVersion, Signature, TapLeafHash},
    transaction::Version,
  },
  serde::{Deserialize, Serialize},
  std::cmp::Ordering,
};

/// ord's TARGET_POSTAGE: what an output holding inscriptions gets.
pub const DEFAULT_POSTAGE: u64 = 10_000;
/// litoshis/vB: Litecoin Core's relay minimum (0.00001 LTC/kvB)
pub const MIN_FEE_RATE: f64 = 1.0;
/// anything above is a typo, not a fee market: Litecoin Core's HIGH_TX_FEE_PER_KB (COIN / 100 per kvB,
/// src/wallet/wallet.h), the rate its wallet discourages
pub const MAX_FEE_RATE: f64 = 1000.0;
/// The most fee one transaction may pay before the wallet refuses to send it, 0.1 LTC: Litecoin Core's -maxtxfee
/// default, DEFAULT_TRANSACTION_MAXFEE (COIN / 10, src/wallet/wallet.h, litecoin-project/litecoin master, read
/// 2026-12-09). A person can raise it for one spend (`--max-fee`) or for a network (config `maxFee`), as Core's
/// -maxtxfee is raised; an agent can't. sendrawtransaction's own guard, DEFAULT_MAX_RAW_TX_FEE_RATE (COIN / 10 per
/// kvB, 10,000 lit/vB, src/node/transaction.h), is ten times MAX_FEE_RATE, which every transaction is checked against.
pub const MAX_TX_FEE: u64 = 10_000_000;
/// A plan whose fee rate is this many times the network's estimate says so (ni's own warning: Core has none).
pub const HIGH_FEE_FACTOR: f64 = 10.0;

/// ord's ENABLE_RBF_NO_LOCKTIME
pub(crate) const SEQUENCE: Sequence = Sequence(0xffff_fffd);
pub(crate) const MAX_STANDARD_WEIGHT: usize = 400_000;
/// outpoint, empty scriptSig, sequence
pub(crate) const INPUT_BYTES: usize = 32 + 4 + 1 + 4;
/// item count, push, 64-byte signature
pub(crate) const KEY_PATH_WITNESS: usize = 1 + 1 + 64;
/// two leaves: one sibling hash
pub(crate) const CONTROL_BLOCK: usize = 33 + 32;

/// A coin: an unspent output at one of the wallet's addresses.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Utxo {
  pub txid: Txid,
  pub vout: u32,
  pub value: u64,
  pub address: String,
}

impl Utxo {
  pub fn outpoint(&self) -> OutPoint {
    OutPoint {
      txid: self.txid,
      vout: self.vout,
    }
  }
}

/// Where an output (and the inscriptions on it) will be.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Location {
  pub txid: Txid,
  pub vout: u32,
  /// the inscription's sat within the output
  pub offset: u64,
  pub value: u64,
  pub address: String,
}

impl Location {
  pub fn outpoint(&self) -> OutPoint {
    OutPoint {
      txid: self.txid,
      vout: self.vout,
    }
  }

  /// ord's satpoint: `<txid>:<vout>:<offset>`.
  pub fn satpoint(&self) -> String {
    format!("{}:{}:{}", self.txid, self.vout, self.offset)
  }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Size {
  pub weight: usize,
  pub vsize: usize,
}

/// A segwit transaction's size: every input has a witness, so marker and flag (2 weight units) are always there.
pub(crate) fn size_of(inputs: usize, outputs: &[&Script], witness: usize) -> Size {
  use crate::address::var_int_len;
  let outputs_bytes = outputs
    .iter()
    .map(|s| 8 + var_int_len(s.len()) + s.len())
    .sum::<usize>();
  let base =
    4 + var_int_len(inputs) + inputs * INPUT_BYTES + var_int_len(outputs.len()) + outputs_bytes + 4;
  let weight = base * 4 + 2 + witness;
  Size {
    weight,
    vsize: weight.div_ceil(4),
  }
}

/// The fee for a size at a rate, rounded up, exactly as ni-wallet computes it (`Math.ceil(vsize * feeRate)`).
pub(crate) fn fee_for(vsize: usize, fee_rate: f64) -> u64 {
  (vsize as f64 * fee_rate).ceil() as u64
}

/// Largest first; equal values by txid (as hex), then vout, so a plan is the same every time.
pub(crate) fn by_value_desc(a: &Utxo, b: &Utxo) -> Ordering {
  b.value
    .cmp(&a.value)
    .then_with(|| a.txid.to_string().cmp(&b.txid.to_string()))
    .then_with(|| a.vout.cmp(&b.vout))
}

pub(crate) fn check_sats(value: u64, what: &str, min: u64) -> Result<()> {
  if value < min {
    return Err(Error::invalid(format!(
      "{what}: {value} is not an integer ≥ {min}"
    )));
  }
  check_money(value, what)
}

/// All the litoshis there can ever be: 84,000,000 LTC, Litecoin Core's MAX_MONEY (its MoneyRange).
pub const MAX_MONEY: u64 = 84_000_000 * 100_000_000;

/// Refuses an amount past MAX_MONEY, as an agent's tool call or a form may send one, before any sum of it can
/// overflow: a release build doesn't check, and a sum that wraps would read as a small one.
pub(crate) fn check_money(value: u64, what: &str) -> Result<()> {
  if value > MAX_MONEY {
    return Err(Error::invalid(format!(
      "{what}: {value} litoshis is more than there can ever be (84,000,000 LTC)"
    )));
  }
  Ok(())
}

pub(crate) fn unsigned(inputs: &[OutPoint], outputs: Vec<TxOut>) -> Transaction {
  Transaction {
    version: Version::TWO,
    lock_time: LockTime::ZERO,
    input: inputs
      .iter()
      .map(|previous_output| TxIn {
        previous_output: *previous_output,
        script_sig: ScriptBuf::new(),
        sequence: SEQUENCE,
        witness: Witness::new(),
      })
      .collect(),
    output: outputs,
  }
}

pub(crate) fn tx_out(script: &Script, value: u64) -> TxOut {
  TxOut {
    value: Amount::from_sat(value),
    script_pubkey: script.into(),
  }
}

fn message(
  tx: &Transaction,
  index: usize,
  prevouts: &[TxOut],
  leaf: Option<TapLeafHash>,
) -> Result<Message> {
  let mut cache = SighashCache::new(tx);
  let prevouts = Prevouts::All(prevouts);
  let sighash = match leaf {
    None => cache.taproot_key_spend_signature_hash(index, &prevouts, TapSighashType::Default),
    Some(leaf) => {
      cache.taproot_script_spend_signature_hash(index, &prevouts, leaf, TapSighashType::Default)
    }
  }
  .map_err(|err| Error::bug(format!("sighash of input {index}: {err}")))?;
  Ok(Message::from_digest(sighash.to_byte_array()))
}

/// Signs input `index` by key path with the wallet key of `address` (BIP86: tweaked with no script tree).
pub(crate) fn sign_key_path(
  tx: &mut Transaction,
  index: usize,
  prevouts: &[TxOut],
  wallet: &Wallet,
  address: &str,
  what: &str,
) -> Result<()> {
  if !wallet.can_sign() {
    return Err(Error::Locked);
  }
  let keypair = wallet.keypair(address).ok_or_else(|| {
    Error::invalid(format!(
      "{what}: {address} is not an address of this wallet"
    ))
  })?;
  let message = message(tx, index, prevouts, None)?;
  let tweaked = keypair.tap_tweak(wallet.secp(), None).to_keypair();
  let signature = Signature {
    signature: wallet.secp().sign_schnorr(&message, &tweaked),
    sighash_type: TapSighashType::Default,
  };
  tx.input[index].witness = Witness::from_slice(&[signature.to_vec()]);
  Ok(())
}

/// Signs input `index` by script path: `keypair` (untweaked) signs for `script`, and the witness is the signature,
/// the script and its control block.
pub(crate) fn sign_script_path(
  tx: &mut Transaction,
  index: usize,
  prevouts: &[TxOut],
  wallet: &Wallet,
  keypair: &Keypair,
  script: &Script,
  control_block: &[u8],
) -> Result<()> {
  let leaf = TapLeafHash::from_script(script, LeafVersion::TapScript);
  let message = message(tx, index, prevouts, Some(leaf))?;
  let signature = Signature {
    signature: wallet.secp().sign_schnorr(&message, keypair),
    sighash_type: TapSighashType::Default,
  };
  tx.input[index].witness = Witness::from_slice(&[
    signature.to_vec(),
    script.to_bytes(),
    control_block.to_vec(),
  ]);
  Ok(())
}

/// What a signed transaction pays: inputs minus outputs.
pub(crate) fn fee_of(tx: &Transaction, prevouts: &[TxOut]) -> u64 {
  let inputs = prevouts.iter().map(|o| o.value.to_sat()).sum::<u64>();
  let outputs = tx.output.iter().map(|o| o.value.to_sat()).sum::<u64>();
  inputs.saturating_sub(outputs)
}

/// A signed transaction, ready to send.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Signed {
  pub txid: Txid,
  pub hex: String,
}

pub(crate) fn signed(tx: &Transaction) -> Signed {
  Signed {
    txid: tx.compute_txid(),
    hex: bitcoin::consensus::encode::serialize_hex(tx),
  }
}

/// Checks a signed transaction against its plan: the same txid, size and fee, or nothing is sent.
pub(crate) fn check_signed(
  tx: &Transaction,
  prevouts: &[TxOut],
  txid: Txid,
  vsize: usize,
  fee: u64,
  what: &str,
) -> Result<()> {
  if tx.compute_txid() != txid {
    return Err(Error::bug(format!(
      "the signed {what} has a different txid than planned"
    )));
  }
  if tx.vsize() != vsize {
    return Err(Error::bug(format!(
      "the {what} is {} vB, planned {vsize}",
      tx.vsize()
    )));
  }
  if fee_of(tx, prevouts) != fee {
    return Err(Error::bug(format!(
      "the signed {what} pays a different fee than planned"
    )));
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn sizes_and_fees() {
    // one key-path input, a taproot output and change: ni-wallet's 154 vB commit on regtest
    let p2tr = ScriptBuf::from_hex(&format!("5120{}", "00".repeat(32))).unwrap();
    let size = size_of(1, &[&p2tr, &p2tr], KEY_PATH_WITNESS);
    assert_eq!(size.vsize, 154);
    assert_eq!(fee_for(154, 1.0), 154);
    assert_eq!(fee_for(154, 2.5), 385);
    assert_eq!(fee_for(155, 2.5), 388);
    let coin = |value, byte: u8, vout| Utxo {
      txid: Txid::from_byte_array([byte; 32]),
      vout,
      value,
      address: String::new(),
    };
    let mut coins = [coin(5, 1, 0), coin(9, 2, 0), coin(9, 1, 1), coin(9, 1, 0)];
    coins.sort_by(by_value_desc);
    assert_eq!(
      coins.map(|c| (c.value, c.txid.to_byte_array()[0], c.vout)),
      [(9, 1, 0), (9, 1, 1), (9, 2, 0), (5, 1, 0)]
    );
  }
}
