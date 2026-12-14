// Litecoin addresses: the standard kinds (taproot, segwit v0, P2PKH, P2SH) with each network's prefixes, as
// ni-wallet reads them (btc-signer's Address). rust-bitcoin's Address is Bitcoin's; here an address is only ever a
// way to write an output script.

use {
  crate::{
    error::{Error, Result},
    network::Network,
  },
  bitcoin::{
    PubkeyHash, Script, ScriptBuf, ScriptHash, WitnessProgram, WitnessVersion, base58,
    bech32::{Fe32, Hrp, segwit},
    hashes::Hash,
    key::TweakedPublicKey,
  },
};

/// Litecoin Core's -dustrelayfee default is 0.0003 LTC/kvB, ten times Bitcoin's: 30 litoshis per byte. Measured on
/// regtest with mainnet policy: P2TR 3,300, P2WPKH 2,940, P2PKH 5,460 litoshis. Bitcoin's 330 and 546 are dust here,
/// and a transaction with a dust output doesn't relay.
pub const DUST_RELAY_FEE: u64 = 30;
pub const TAPROOT_DUST: u64 = 3300;
/// The largest standard output's limit (P2PKH): enough for any address.
pub const DUST: u64 = 5460;

/// BIP433's pay-to-anchor program.
const P2A_PROGRAM: [u8; 2] = [0x4e, 0x73];

/// The output script an address pays to, if it is a standard address on this network.
pub fn script_for(address: &str, network: Network) -> Result<ScriptBuf> {
  decode(address.trim(), network)
    .ok_or_else(|| Error::invalid(format!("\"{address}\" is not a {network} address")))
}

fn decode(address: &str, network: Network) -> Option<ScriptBuf> {
  let params = network.params();
  if !(14..=74).contains(&address.len()) {
    return None;
  }
  if address
    .to_ascii_lowercase()
    .starts_with(&format!("{}1", params.hrp))
  {
    let (hrp, version, program) = segwit::decode(address).ok()?;
    if hrp != Hrp::parse(params.hrp).ok()? {
      return None;
    }
    let version = WitnessVersion::try_from(version).ok()?;
    let known = match version {
      WitnessVersion::V0 => matches!(program.len(), 20 | 32),
      WitnessVersion::V1 => program.len() == 32 || program == P2A_PROGRAM,
      _ => false,
    };
    if !known {
      return None;
    }
    let program = WitnessProgram::new(version, &program).ok()?;
    return Some(ScriptBuf::new_witness_program(&program));
  }
  let data = base58::decode_check(address).ok()?;
  if data.len() != 21 {
    return None;
  }
  if data[0] == params.p2pkh {
    Some(ScriptBuf::new_p2pkh(
      &PubkeyHash::from_slice(&data[1..]).ok()?,
    ))
  } else if data[0] == params.p2sh {
    Some(ScriptBuf::new_p2sh(
      &ScriptHash::from_slice(&data[1..]).ok()?,
    ))
  } else {
    None
  }
}

/// Whether `address` is a standard address on a network. Testnet and regtest share their legacy prefixes, so only
/// bech32 addresses tell those two apart.
pub fn is_address(address: &str, network: Network) -> bool {
  decode(address, network).is_some()
}

/// The address of a standard output script on a network.
pub fn address_of(script: &Script, network: Network) -> Option<String> {
  let params = network.params();
  if script.is_p2pkh() {
    let mut data = vec![params.p2pkh];
    data.extend_from_slice(&script.as_bytes()[3..23]);
    return Some(base58::encode_check(&data));
  }
  if script.is_p2sh() {
    let mut data = vec![params.p2sh];
    data.extend_from_slice(&script.as_bytes()[2..22]);
    return Some(base58::encode_check(&data));
  }
  let version = script.witness_version()?;
  let program = &script.as_bytes()[2..];
  segwit::encode(
    Hrp::parse(params.hrp).ok()?,
    Fe32::try_from(version.to_num()).ok()?,
    program,
  )
  .ok()
}

/// The taproot address for an output key.
pub fn taproot_address(output_key: TweakedPublicKey, network: Network) -> String {
  address_of(&ScriptBuf::new_p2tr_tweaked(output_key), network)
    .expect("taproot scripts have addresses")
}

/// A taproot address's script: fees here are sized for key-path spends, and only taproot keys can sign them.
pub fn taproot_script(address: &str, network: Network, what: &str) -> Result<ScriptBuf> {
  let script = decode(address, network).ok_or_else(|| {
    Error::invalid(format!(
      "{what}: \"{address}\" is not a valid address on this network"
    ))
  })?;
  if !script.is_p2tr() {
    return Err(Error::invalid(format!(
      "{what}: {address} is not a taproot address"
    )));
  }
  Ok(script)
}

/// Any standard address's script, with the caller's words in the error.
pub fn output_script(address: &str, network: Network, what: &str) -> Result<ScriptBuf> {
  decode(address, network).ok_or_else(|| {
    Error::invalid(format!(
      "{what}: \"{address}\" is not a valid address on this network"
    ))
  })
}

pub(crate) fn var_int_len(n: usize) -> usize {
  match n {
    0..0xfd => 1,
    0xfd..=0xffff => 3,
    0x10000..=0xffff_ffff => 5,
    _ => 9,
  }
}

fn is_witness_program(script: &[u8]) -> bool {
  (4..=42).contains(&script.len())
    && (script[0] == 0 || (0x51..=0x60).contains(&script[0]))
    && usize::from(script[1]) == script.len() - 2
}

/// The smallest value Litecoin nodes relay for an output with this script (Core's GetDustThreshold): what the output
/// and the input that later spends it weigh, at DUST_RELAY_FEE. 0 for OP_RETURN.
pub fn dust_limit(script: &Script) -> u64 {
  let script = script.as_bytes();
  if script.first() == Some(&0x6a) {
    return 0;
  }
  let output = 8 + var_int_len(script.len()) + script.len();
  // a spending input: outpoint, sequence and scriptSig length, plus a 107-byte P2PKH-style signature (a quarter of it
  // for witness programs)
  let input = 32
    + 4
    + 1
    + 4
    + if is_witness_program(script) {
      107 / 4
    } else {
      107
    };
  (output + input) as u64 * DUST_RELAY_FEE
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn round_trips_and_dust() {
    // a P2TR, P2WPKH, P2PKH and P2SH address on each network, through their scripts and back
    let taproot = ScriptBuf::from_hex(&format!("5120{}", "ab".repeat(32))).unwrap();
    let wpkh = ScriptBuf::from_hex(&format!("0014{}", "cd".repeat(20))).unwrap();
    let pkh = ScriptBuf::new_p2pkh(&PubkeyHash::from_slice(&[7; 20]).unwrap());
    let sh = ScriptBuf::new_p2sh(&ScriptHash::from_slice(&[9; 20]).unwrap());
    for network in Network::ALL {
      for script in [&taproot, &wpkh, &pkh, &sh] {
        let address = address_of(script, network).unwrap();
        assert_eq!(&script_for(&address, network).unwrap(), script, "{address}");
      }
    }
    let ltc = address_of(&taproot, Network::Mainnet).unwrap();
    assert!(ltc.starts_with("ltc1p"));
    assert!(
      address_of(&taproot, Network::Testnet)
        .unwrap()
        .starts_with("tltc1p")
    );
    assert!(
      address_of(&taproot, Network::Regtest)
        .unwrap()
        .starts_with("rltc1p")
    );
    assert!(address_of(&pkh, Network::Mainnet).unwrap().starts_with('L'));
    assert!(address_of(&sh, Network::Mainnet).unwrap().starts_with('M'));
    assert!(!is_address(&ltc, Network::Regtest));
    // uppercase bech32 is the same address
    assert_eq!(
      script_for(&ltc.to_uppercase(), Network::Mainnet).unwrap(),
      taproot
    );
    // measured on regtest with mainnet policy
    assert_eq!(dust_limit(&taproot), TAPROOT_DUST);
    assert_eq!(dust_limit(&wpkh), 2940);
    assert_eq!(dust_limit(&pkh), DUST);
    assert_eq!(dust_limit(&ScriptBuf::new_op_return([1, 2])), 0);
  }
}
