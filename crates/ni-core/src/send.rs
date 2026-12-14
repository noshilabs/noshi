// Payments, transfers and recovery sweeps, without inscriptions (ni-wallet's send.js, transaction for transaction):
//
//   plan_send      inputs: funding coins (largest first)           outputs: 0 the payment, 1 change (unless dust),
//                                                                           then any extra outputs (a rune mint's)
//   plan_transfer  inputs: 0 an inscription's output, then         outputs: 0 that output's value to the recipient,
//                          funding coins for the fee                        1 change (unless dust)
//   plan_recovery  inputs: commit outputs whose reveal never        outputs: 0 all of it, minus the fee
//                          confirmed, spent through the recovery leaf
//   plan_rune_send inputs: outputs holding the rune, then          outputs: 0 the runestone, 1 the runes that stay,
//                          funding coins for postage and fee                2… each recipient's runes, then change
//   plan_split     inputs: one coin of money                       outputs: 0… the coins it splits into, all at one
//                                                                           address of the wallet's, then change for
//                                                                           given amounts (unless dust)
//
// plan_transfer is also how any inscription is sent (plans.rs, plan_inscription_send): the whole output, as a name's
// registration goes, so no sat of it is ever cut from the inscription on it.

use {
  crate::{
    address::{dust_limit, output_script, taproot_script},
    error::{Error, Result},
    etch::MAX_RUNESTONE,
    inscribe::CommitTree,
    keys::Wallet,
    network::{Network, check_fee_rate},
    runes::{RunicOutput, format_amount, send_runestone},
    tx::{
      CONTROL_BLOCK, KEY_PATH_WITNESS, Signed, Utxo, by_value_desc, check_sats, check_signed,
      fee_for, sign_key_path, sign_script_path, signed, size_of, tx_out, unsigned,
    },
  },
  bitcoin::{OutPoint, ScriptBuf, Transaction, TxOut, Txid},
  ordinals::RuneId,
  serde::{Deserialize, Serialize},
};

/// How much to send: litoshis, or every funding coin minus the fee.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Amount {
  Lit(u64),
  All,
}

/// A transaction that moves money (or an inscription's output), unsigned.
#[derive(Clone, Debug)]
pub struct SendPlan {
  pub network: Network,
  pub fee_rate: f64,
  pub tx: Transaction,
  pub txid: Txid,
  pub vsize: usize,
  pub fee: u64,
  pub inputs: Vec<Utxo>,
  pub to: String,
  /// what output 0 pays: the payment, or the moved output's value; for a rune send, the recipients' postage
  pub amount: u64,
  pub change: Option<Utxo>,
  /// what leaves the wallet as money: amount + fee for a payment, the fee for a transfer, the fee for a sweep, the fee
  /// and what coins add to the postage for a rune send
  pub total: u64,
  /// how many of its first inputs hold runes (a rune send's), not money
  pub runic: usize,
  pub(crate) prevouts: Vec<TxOut>,
  /// the recovery leaves, for a sweep
  pub(crate) leaves: Vec<(ScriptBuf, Vec<u8>)>,
}

fn coins_of(coins: &[Utxo], network: Network, what: &str) -> Result<Vec<(Utxo, ScriptBuf)>> {
  let mut out: Vec<(Utxo, ScriptBuf)> = Vec::new();
  for (i, coin) in coins.iter().enumerate() {
    let at = format!("{what} {i}");
    check_sats(coin.value, &format!("{at} value"), 1)?;
    let outpoint = coin.outpoint();
    if out.iter().any(|(c, _)| c.outpoint() == outpoint) {
      return Err(Error::invalid(format!("{at}: {outpoint} is listed twice")));
    }
    let script = taproot_script(&coin.address, network, &at)?;
    out.push((coin.clone(), script));
  }
  out.sort_by(|(a, _), (b, _)| by_value_desc(a, b));
  Ok(out)
}

/// What a coin selection settled on.
struct Outcome {
  vsize: usize,
  fee: u64,
  /// what output 0 pays
  amount: u64,
  change: Option<(String, u64)>,
  total: u64,
}

fn finish(
  network: Network,
  fee_rate: f64,
  inputs: Vec<(Utxo, ScriptBuf)>,
  outputs: Vec<TxOut>,
  to: &str,
  outcome: Outcome,
) -> SendPlan {
  let tx = unsigned(
    &inputs.iter().map(|(c, _)| c.outpoint()).collect::<Vec<_>>(),
    outputs,
  );
  let txid = tx.compute_txid();
  SendPlan {
    network,
    fee_rate,
    prevouts: inputs.iter().map(|(c, s)| tx_out(s, c.value)).collect(),
    tx,
    txid,
    vsize: outcome.vsize,
    fee: outcome.fee,
    inputs: inputs.into_iter().map(|(c, _)| c).collect(),
    to: to.into(),
    amount: outcome.amount,
    change: outcome.change.map(|(address, value)| Utxo {
      txid,
      vout: 1,
      value,
      address,
    }),
    total: outcome.total,
    runic: 0,
    leaves: Vec::new(),
  }
}

/// planSend: a payment from cardinal coins, largest first, with change back unless it would be dust.
/// `Amount::All` sends every funding coin, minus the fee, with no change.
pub fn plan_send(
  network: Network,
  fee_rate: f64,
  funding: &[Utxo],
  change_address: &str,
  to: &str,
  amount: Amount,
) -> Result<SendPlan> {
  plan_send_with(network, fee_rate, funding, change_address, to, amount, &[])
}

/// plan_send with `extra` outputs after the payment and the change, paid for like the payment (a rune mint's service
/// fee and runestone, runes.rs). `Amount::All` takes none.
pub fn plan_send_with(
  network: Network,
  fee_rate: f64,
  funding: &[Utxo],
  change_address: &str,
  to: &str,
  amount: Amount,
  extra: &[TxOut],
) -> Result<SendPlan> {
  let fee_rate = check_fee_rate(fee_rate)?;
  let to_script = output_script(to, network, "Recipient")?;
  let change_script = output_script(change_address, network, "Change address")?;
  let coins = coins_of(funding, network, "Funding UTXO")?;
  let size = |n: usize, with_change: bool| {
    let mut scripts = vec![to_script.as_script()];
    if with_change {
      scripts.push(change_script.as_script());
    }
    scripts.extend(extra.iter().map(|out| out.script_pubkey.as_script()));
    size_of(n, &scripts, n * KEY_PATH_WITNESS)
  };
  let extras = extra.iter().map(|out| out.value.to_sat()).sum::<u64>();
  let available = coins.iter().map(|(c, _)| c.value).sum::<u64>();

  if amount == Amount::All {
    if !extra.is_empty() {
      return Err(Error::invalid("Sending everything takes no other outputs"));
    }
    let bare = size(coins.len(), false);
    let fee = fee_for(bare.vsize, fee_rate);
    let value = available as i128 - i128::from(fee);
    if coins.is_empty() || value < i128::from(dust_limit(&to_script)) {
      return Err(Error::InsufficientFunds {
        needed: dust_limit(&to_script) + fee,
        available,
      });
    }
    let value = value as u64;
    return Ok(finish(
      network,
      fee_rate,
      coins,
      vec![tx_out(&to_script, value)],
      to,
      Outcome {
        vsize: bare.vsize,
        fee,
        amount: value,
        change: None,
        total: value + fee,
      },
    ));
  }

  let Amount::Lit(amount) = amount else {
    unreachable!()
  };
  check_sats(amount, "Amount", dust_limit(&to_script))?;
  let mut picked = Vec::new();
  let mut sum = 0u64;
  for coin in &coins {
    picked.push(coin.clone());
    sum += coin.0.value;
    let bare = size(picked.len(), false);
    if sum < amount + extras + fee_for(bare.vsize, fee_rate) {
      continue;
    }
    let with_change = size(picked.len(), true);
    let change =
      sum as i128 - i128::from(amount + extras) - i128::from(fee_for(with_change.vsize, fee_rate));
    // change below dust would not relay; it goes to the miner instead
    let (vsize, fee, change) = if change >= i128::from(dust_limit(&change_script)) {
      (
        with_change.vsize,
        fee_for(with_change.vsize, fee_rate),
        change as u64,
      )
    } else {
      (bare.vsize, sum - amount - extras, 0)
    };
    let mut outputs = vec![tx_out(&to_script, amount)];
    if change > 0 {
      outputs.push(tx_out(&change_script, change));
    }
    outputs.extend(extra.iter().cloned());
    return Ok(finish(
      network,
      fee_rate,
      picked,
      outputs,
      to,
      Outcome {
        vsize,
        fee,
        amount,
        change: (change > 0).then(|| (change_address.to_string(), change)),
        total: amount + extras + fee,
      },
    ));
  }
  Err(Error::InsufficientFunds {
    needed: amount + extras + fee_for(size(coins.len().max(1), false).vsize, fee_rate),
    available: sum,
  })
}

/// planTransfer: moves an inscription's whole output (a name's registration or a site root, each alone in its
/// output) to another address. That output is input 0 and goes to output 0 with the same value, so every sat of it,
/// and every inscription on them, lands there; the fee comes from funding, with change back unless dust.
pub fn plan_transfer(
  network: Network,
  fee_rate: f64,
  inscription: &Utxo,
  funding: &[Utxo],
  change_address: &str,
  to: &str,
) -> Result<SendPlan> {
  let fee_rate = check_fee_rate(fee_rate)?;
  let to_script = output_script(to, network, "Recipient")?;
  let change_script = output_script(change_address, network, "Change address")?;
  let held = coins_of(
    std::slice::from_ref(inscription),
    network,
    "Inscription output",
  )?
  .remove(0);
  if held.0.value < dust_limit(&to_script) {
    return Err(Error::invalid(format!(
      "The inscription's output ({}) is dust at {to}",
      held.0.value
    )));
  }
  let coins = coins_of(funding, network, "Funding UTXO")?
    .into_iter()
    .filter(|(c, _)| c.outpoint() != held.0.outpoint())
    .collect::<Vec<_>>();
  let size = |n: usize, with_change: bool| {
    let mut scripts = vec![to_script.as_script()];
    if with_change {
      scripts.push(change_script.as_script());
    }
    size_of(1 + n, &scripts, (1 + n) * KEY_PATH_WITNESS)
  };
  let mut picked = Vec::new();
  let mut sum = 0u64;
  for coin in &coins {
    picked.push(coin.clone());
    sum += coin.0.value;
    let bare = size(picked.len(), false);
    if sum < fee_for(bare.vsize, fee_rate) {
      continue;
    }
    let with_change = size(picked.len(), true);
    let change = sum as i128 - i128::from(fee_for(with_change.vsize, fee_rate));
    let (vsize, fee, change) = if change >= i128::from(dust_limit(&change_script)) {
      (
        with_change.vsize,
        fee_for(with_change.vsize, fee_rate),
        change as u64,
      )
    } else {
      (bare.vsize, sum, 0)
    };
    let mut outputs = vec![tx_out(&to_script, held.0.value)];
    if change > 0 {
      outputs.push(tx_out(&change_script, change));
    }
    let value = held.0.value;
    let mut inputs = vec![held.clone()];
    inputs.extend(picked);
    return Ok(finish(
      network,
      fee_rate,
      inputs,
      outputs,
      to,
      Outcome {
        vsize,
        fee,
        amount: value,
        change: (change > 0).then(|| (change_address.to_string(), change)),
        total: fee,
      },
    ));
  }
  Err(Error::InsufficientFunds {
    needed: fee_for(size(coins.len().max(1), false).vsize, fee_rate),
    available: sum,
  })
}

/// How a coin splits (plan_split): into `Even(n)` coins of the same value, the fee out of them; or into the amounts
/// given, in litoshis, a coin each, with what is left back as change unless it would be dust.
#[derive(Clone, Debug, PartialEq)]
pub enum Split {
  Even(usize),
  Amounts(Vec<u64>),
}

/// The most coins one split makes: a hundred P2TR outputs are about 4,300 vbytes, far under what a node relays.
pub const MOST_SPLIT: usize = 100;

/// planSplit, as the extension's split screen does for a coin of money (UniSat's splits an output's inscriptions apart;
/// this is for money only, so coins holding inscriptions or runes never come here: plans.rs takes the coin from the
/// spendable ones): one coin in, and out the coins it splits into, all at `to` (an address of the wallet's own), then
/// change at `change_address` for given amounts. Nothing leaves the wallet but the fee: `total` is the fee.
///
/// An even split pays the fee out of the coin and gives each new coin an equal part of the rest; the few litoshis an
/// even part leaves over (fewer than the number of coins) go to the miner. Refused: fewer than 2 coins or more than
/// MOST_SPLIT, an amount (or an even part) under dust, or amounts and fee past what the coin holds.
pub fn plan_split(
  network: Network,
  fee_rate: f64,
  coin: &Utxo,
  to: &str,
  change_address: &str,
  split: &Split,
) -> Result<SendPlan> {
  let fee_rate = check_fee_rate(fee_rate)?;
  let to_script = output_script(to, network, "Split address")?;
  let change_script = output_script(change_address, network, "Change address")?;
  let input = coins_of(std::slice::from_ref(coin), network, "Coin")?.remove(0);
  let value = input.0.value;
  let dust = dust_limit(&to_script);
  let count = match split {
    Split::Even(n) => *n,
    Split::Amounts(amounts) => amounts.len(),
  };
  let least = match split {
    Split::Even(_) => 2,
    Split::Amounts(_) => 1,
  };
  if count < least || count > MOST_SPLIT {
    return Err(Error::invalid(match split {
      Split::Even(_) => format!("Split a coin into 2 to {MOST_SPLIT} coins"),
      Split::Amounts(_) => format!("Give 1 to {MOST_SPLIT} amounts to split a coin into"),
    }));
  }
  let size = |with_change: bool| {
    let mut scripts = vec![to_script.as_script(); count];
    if with_change {
      scripts.push(change_script.as_script());
    }
    size_of(1, &scripts, KEY_PATH_WITNESS)
  };
  let (amounts, vsize, fee, change) = match split {
    Split::Even(n) => {
      let bare = size(false);
      let fee = fee_for(bare.vsize, fee_rate);
      let each = value.saturating_sub(fee) / *n as u64;
      if each < dust {
        return Err(Error::invalid(format!(
          "A coin of {} litoshis is too small to split into {n}: each would be {} litoshis after the fee, under the \
           {} a node relays",
          crate::plan::format_lit(value),
          crate::plan::format_lit(each),
          crate::plan::format_lit(dust)
        )));
      }
      // what an even part leaves over goes to the miner with the fee
      (vec![each; *n], bare.vsize, value - each * *n as u64, 0)
    }
    Split::Amounts(amounts) => {
      for (i, amount) in amounts.iter().enumerate() {
        check_sats(*amount, &format!("Amount {}", i + 1), dust)?;
      }
      let sum = amounts
        .iter()
        .try_fold(0u64, |sum, amount| sum.checked_add(*amount))
        .ok_or_else(|| Error::invalid("Together that is more than there can be"))?;
      let bare = size(false);
      if value < sum.saturating_add(fee_for(bare.vsize, fee_rate)) {
        return Err(Error::InsufficientFunds {
          needed: sum.saturating_add(fee_for(bare.vsize, fee_rate)),
          available: value,
        });
      }
      let with_change = size(true);
      let change =
        value as i128 - i128::from(sum) - i128::from(fee_for(with_change.vsize, fee_rate));
      // change below dust would not relay; it goes to the miner instead
      if change >= i128::from(dust_limit(&change_script)) {
        (
          amounts.clone(),
          with_change.vsize,
          fee_for(with_change.vsize, fee_rate),
          change as u64,
        )
      } else {
        (amounts.clone(), bare.vsize, value - sum, 0)
      }
    }
  };
  let mut outputs = amounts
    .iter()
    .map(|amount| tx_out(&to_script, *amount))
    .collect::<Vec<_>>();
  if change > 0 {
    outputs.push(tx_out(&change_script, change));
  }
  let tx = unsigned(&[input.0.outpoint()], outputs);
  let txid = tx.compute_txid();
  Ok(SendPlan {
    network,
    fee_rate,
    prevouts: vec![tx_out(&input.1, value)],
    tx,
    txid,
    vsize,
    fee,
    inputs: vec![input.0],
    to: to.into(),
    amount: amounts.iter().sum(),
    change: (change > 0).then(|| Utxo {
      txid,
      vout: count as u32,
      value: change,
      address: change_address.into(),
    }),
    total: fee,
    runic: 0,
    leaves: Vec::new(),
  })
}

/// A send of runes to plan (plan_rune_send).
#[derive(Clone, Debug)]
pub struct RuneSendRequest {
  pub network: Network,
  pub fee_rate: f64,
  /// the rune: its id, its spaced name (as ord writes it on outputs) and its divisibility
  pub id: RuneId,
  pub rune: String,
  pub divisibility: u8,
  /// who gets how much of it, in its smallest unit: one output each, in this order, from output 2
  pub recipients: Vec<RuneRecipient>,
  /// the wallet's outputs holding runes
  pub runic: Vec<RunicOutput>,
  /// coins for the postage and the fee
  pub funding: Vec<Utxo>,
  /// where the runes that stay go: the wallet's inscription address
  pub runes_address: String,
  pub change_address: String,
  /// what each recipient's output gets, and the wallet's at least
  pub postage: u64,
}

/// One recipient of a rune send: its address, and how much of the rune it gets, in the rune's smallest unit.
#[derive(Clone, Debug, PartialEq)]
pub struct RuneRecipient {
  pub to: String,
  pub amount: u128,
}

/// planRuneSend, as `ord wallet send <address> <amount>:<rune>` builds it for one recipient (the fork's
/// src/wallet.rs, create_unsigned_send_or_burn_runes_transaction) and `ord wallet split` for several (the fork's
/// src/subcommand/wallet/split.rs): the wallet's outputs holding the rune, in ord's order (by outpoint), until they
/// hold the amounts together, never one with an inscription on it; then funding coins, largest first, for the
/// postage and the fee.
/// Out: the runestone (runes.rs, send_runestone: an edict for each recipient), the runes that stay at the wallet's own
/// address, each recipient's runes on its own output, in the order given, each output with `postage`, then change
/// unless dust. Where ord leaves the pointer to its default and makes no output for the runes that stay when nothing
/// would stay, here the pointer is said and that output is always made. As ord's split, a runestone past the 83 bytes
/// a node relays is refused: too many recipients for one transaction.
///
/// The runes that stay also keep what the spent outputs held beyond the recipients' postage, so nothing that held
/// runes turns into money here: `total`, what leaves the wallet as money, is the fee and what the coins add to the
/// postages (the recipients', when the runes' outputs held only the wallet's).
pub fn plan_rune_send(request: &RuneSendRequest) -> Result<SendPlan> {
  let network = request.network;
  let fee_rate = check_fee_rate(request.fee_rate)?;
  let rune = request.rune.as_str();
  let shown = |amount: u128| format!("{} {rune}", format_amount(amount, request.divisibility));
  let recipients = &request.recipients;
  if recipients.is_empty() {
    return Err(Error::invalid(format!("Name someone to send {rune} to")));
  }
  let several = recipients.len() > 1;
  let mut to_scripts = Vec::new();
  let mut amount = 0u128;
  for (i, recipient) in recipients.iter().enumerate() {
    let which = match several {
      true => format!("Recipient {}", i + 1),
      false => "Recipient".into(),
    };
    if recipient.amount == 0 {
      return Err(Error::invalid(match several {
        true => format!("{which}: send more than 0 {rune}"),
        false => format!("Send more than 0 {rune}"),
      }));
    }
    amount = amount
      .checked_add(recipient.amount)
      .ok_or_else(|| Error::invalid(format!("Together that is more {rune} than there can be")))?;
    to_scripts.push(output_script(&recipient.to, network, &which)?);
  }
  let runes_script = output_script(&request.runes_address, network, "Runes address")?;
  let change_script = output_script(&request.change_address, network, "Change address")?;
  let dust = to_scripts
    .iter()
    .map(|script| dust_limit(script))
    .chain([dust_limit(&runes_script)])
    .max()
    .unwrap_or_default();
  check_sats(request.postage, "Postage", dust)?;
  let runestone = send_runestone(
    request.id,
    &recipients.iter().map(|r| r.amount).collect::<Vec<_>>(),
  );
  if runestone.len() > MAX_RUNESTONE {
    return Err(Error::invalid(format!(
      "Too many recipients for one transaction: its runestone would be {} bytes, more than the {MAX_RUNESTONE} a node \
       relays. Send to fewer at once",
      runestone.len()
    )));
  }
  let postages = request
    .postage
    .checked_mul(recipients.len() as u64)
    .ok_or_else(|| Error::invalid("Too much postage"))?;

  // ord's order, by outpoint; one with an inscription on it would move the inscription too, so it stays
  let mut holding = request
    .runic
    .iter()
    .filter(|output| output.holds(rune) > 0)
    .collect::<Vec<_>>();
  holding.sort_by_key(|output| output.utxo.outpoint());
  let mut picked = Vec::new();
  let mut held = 0u128;
  for output in holding.iter().filter(|output| output.bare()) {
    if held >= amount {
      break;
    }
    held = held.saturating_add(output.holds(rune));
    picked.push(*output);
  }
  if held < amount {
    let inscribed = holding
      .iter()
      .filter(|output| !output.bare())
      .map(|output| output.holds(rune))
      .fold(0, u128::saturating_add);
    return Err(Error::invalid(format!(
      "Not enough {rune}: {}this wallet holds {}{}",
      match several {
        true => format!(
          "the {} recipients get {} together, and ",
          recipients.len(),
          shown(amount)
        ),
        false => String::new(),
      },
      shown(held),
      if inscribed > 0 {
        format!(
          ", and {} more in outputs that hold inscriptions too, which it never spends",
          shown(inscribed)
        )
      } else {
        String::new()
      }
    )));
  }
  let mut runic: Vec<(Utxo, ScriptBuf)> = Vec::new();
  for (i, output) in picked.iter().enumerate() {
    let at = format!("Runes' output {i}");
    check_sats(output.utxo.value, &format!("{at} value"), 1)?;
    runic.push((
      output.utxo.clone(),
      taproot_script(&output.utxo.address, network, &at)?,
    ));
  }
  // an output that holds runes is never a coin for the fee, wherever it came from
  let coins = coins_of(&request.funding, network, "Funding UTXO")?
    .into_iter()
    .filter(|(coin, _)| {
      !request
        .runic
        .iter()
        .any(|output| output.utxo.outpoint() == coin.outpoint())
    })
    .collect::<Vec<_>>();

  let value = runic.iter().map(|(output, _)| output.value).sum::<u64>();
  let keep = value.saturating_sub(postages).max(request.postage);
  // what the coins add to the postages (never less than nothing: `keep` takes what is over)
  let topped = postages + keep - value;
  let size = |coins: usize, with_change: bool| {
    let mut scripts = vec![runestone.as_script(), runes_script.as_script()];
    scripts.extend(to_scripts.iter().map(|script| script.as_script()));
    if with_change {
      scripts.push(change_script.as_script());
    }
    let inputs = runic.len() + coins;
    size_of(inputs, &scripts, inputs * KEY_PATH_WITNESS)
  };
  let mut sum = 0u64;
  for (n, coin) in coins.iter().enumerate() {
    sum += coin.0.value;
    let bare = size(n + 1, false);
    if sum < topped + fee_for(bare.vsize, fee_rate) {
      continue;
    }
    let with_change = size(n + 1, true);
    let change =
      sum as i128 - i128::from(topped) - i128::from(fee_for(with_change.vsize, fee_rate));
    // change below dust would not relay; it goes to the miner instead
    let (vsize, fee, change) = if change >= i128::from(dust_limit(&change_script)) {
      (
        with_change.vsize,
        fee_for(with_change.vsize, fee_rate),
        change as u64,
      )
    } else {
      (bare.vsize, sum - topped, 0)
    };
    let mut outputs = vec![tx_out(&runestone, 0), tx_out(&runes_script, keep)];
    outputs.extend(
      to_scripts
        .iter()
        .map(|script| tx_out(script, request.postage)),
    );
    let change_vout = outputs.len() as u32;
    if change > 0 {
      outputs.push(tx_out(&change_script, change));
    }
    let inputs = runic
      .iter()
      .cloned()
      .chain(coins[..=n].iter().cloned())
      .collect::<Vec<_>>();
    let tx = unsigned(
      &inputs.iter().map(|(c, _)| c.outpoint()).collect::<Vec<_>>(),
      outputs,
    );
    let txid = tx.compute_txid();
    return Ok(SendPlan {
      network,
      fee_rate,
      prevouts: inputs.iter().map(|(c, s)| tx_out(s, c.value)).collect(),
      tx,
      txid,
      vsize,
      fee,
      inputs: inputs.into_iter().map(|(c, _)| c).collect(),
      to: recipients
        .iter()
        .map(|recipient| recipient.to.as_str())
        .collect::<Vec<_>>()
        .join(", "),
      amount: postages,
      change: (change > 0).then(|| Utxo {
        txid,
        vout: change_vout,
        value: change,
        address: request.change_address.clone(),
      }),
      total: topped + fee,
      runic: runic.len(),
      leaves: Vec::new(),
    });
  }
  Err(Error::InsufficientFunds {
    needed: topped + fee_for(size(coins.len().max(1), false).vsize, fee_rate),
    available: sum,
  })
}

/// A commit output and its tree, as the journal keeps it (ni-wallet's plan.commit): what a sweep needs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CommitOutput {
  pub txid: Txid,
  pub vout: u32,
  pub value: u64,
  pub address: String,
  pub tree: CommitTree,
}

/// planRecovery: sweeps commit outputs whose reveal never confirmed (refused, replaced or lost) through their
/// recovery leaf. Only the wallet whose recovery key planned the commit can sign it.
pub fn plan_recovery(
  network: Network,
  fee_rate: f64,
  commits: &[CommitOutput],
  to: &str,
) -> Result<SendPlan> {
  let fee_rate = check_fee_rate(fee_rate)?;
  let to_script = output_script(to, network, "Recipient")?;
  if commits.is_empty() {
    return Err(Error::invalid(
      "commits must list at least one commit output",
    ));
  }
  let mut witness = 0;
  let mut available = 0;
  let mut inputs = Vec::new();
  let mut leaves = Vec::new();
  for (i, commit) in commits.iter().enumerate() {
    let what = format!("Commit {i}");
    check_sats(commit.value, &format!("{what} value"), 1)?;
    let script = ScriptBuf::from_hex(&commit.tree.recovery.script)
      .map_err(|_| Error::invalid(format!("{what}: no recovery leaf")))?;
    let control_block = hex::decode(&commit.tree.recovery.control_block)
      .map_err(|_| Error::invalid(format!("{what}: no recovery leaf")))?;
    if control_block.len() != CONTROL_BLOCK {
      return Err(Error::invalid(format!("{what}: unexpected control block")));
    }
    let output = taproot_script(&commit.address, network, &what)?;
    // item count, signature, leaf script, control block
    witness +=
      1 + (1 + 64) + crate::address::var_int_len(script.len()) + script.len() + (1 + CONTROL_BLOCK);
    available += commit.value;
    inputs.push((
      Utxo {
        txid: commit.txid,
        vout: commit.vout,
        value: commit.value,
        address: commit.address.clone(),
      },
      output,
    ));
    leaves.push((script, control_block));
  }
  let size = size_of(inputs.len(), &[to_script.as_script()], witness);
  let fee = fee_for(size.vsize, fee_rate);
  let amount = available as i128 - i128::from(fee);
  if amount < i128::from(dust_limit(&to_script)) {
    return Err(Error::InsufficientFunds {
      needed: dust_limit(&to_script) + fee,
      available,
    });
  }
  let amount = amount as u64;
  // inputs in the commits' order: a sweep is not a coin selection
  let tx = unsigned(
    &inputs
      .iter()
      .map(|(c, _)| OutPoint {
        txid: c.txid,
        vout: c.vout,
      })
      .collect::<Vec<_>>(),
    vec![tx_out(&to_script, amount)],
  );
  let txid = tx.compute_txid();
  Ok(SendPlan {
    network,
    fee_rate,
    prevouts: inputs.iter().map(|(c, s)| tx_out(s, c.value)).collect(),
    tx,
    txid,
    vsize: size.vsize,
    fee,
    inputs: inputs.into_iter().map(|(c, _)| c).collect(),
    to: to.into(),
    amount,
    change: None,
    total: fee,
    runic: 0,
    leaves,
  })
}

/// signSend: signs a payment or a transfer with the wallet's keys (key path), then checks it against its plan.
pub fn sign_send(plan: &SendPlan, wallet: &Wallet) -> Result<Signed> {
  let mut tx = plan.tx.clone();
  for (i, coin) in plan.inputs.iter().enumerate() {
    sign_key_path(
      &mut tx,
      i,
      &plan.prevouts,
      wallet,
      &coin.address,
      &format!("Input {i}"),
    )?;
  }
  check_signed(
    &tx,
    &plan.prevouts,
    plan.txid,
    plan.vsize,
    plan.fee,
    "payment",
  )?;
  Ok(signed(&tx))
}

/// signRecovery: signs a sweep with the wallet's recovery key (script path); another wallet can't.
pub fn sign_recovery(plan: &SendPlan, wallet: &Wallet) -> Result<Signed> {
  let keypair = wallet.recovery_keypair()?;
  let ours = crate::envelope::key_script(&keypair.x_only_public_key().0);
  let mut tx = plan.tx.clone();
  for (i, (script, control_block)) in plan.leaves.iter().enumerate() {
    if *script != ours {
      return Err(Error::invalid(format!(
        "Commit {i}: this wallet's recovery key can't sign it"
      )));
    }
    sign_script_path(
      &mut tx,
      i,
      &plan.prevouts,
      wallet,
      &keypair,
      script,
      control_block,
    )?;
  }
  check_signed(
    &tx,
    &plan.prevouts,
    plan.txid,
    plan.vsize,
    plan.fee,
    "recovery",
  )?;
  Ok(signed(&tx))
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::runes::{check_tx, rune_id},
    ordinals::{Artifact, Edict, Runestone},
  };

  // The BIP86 test-vector phrase (public)
  const PHRASE: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

  fn outpoint(byte: &str, vout: u32) -> (Txid, u32) {
    (byte.repeat(32).parse().unwrap(), vout)
  }

  fn runic(
    at: (Txid, u32),
    value: u64,
    address: &str,
    runes: &[(&str, u128)],
    inscribed: bool,
  ) -> RunicOutput {
    RunicOutput {
      utxo: Utxo {
        txid: at.0,
        vout: at.1,
        value,
        address: address.into(),
      },
      runes: runes
        .iter()
        .map(|(rune, amount)| (rune.to_string(), *amount))
        .collect(),
      inscriptions: Some(if inscribed {
        vec![format!("{}i0", at.0)]
      } else {
        Vec::new()
      }),
    }
  }

  #[test]
  fn a_rune_send_as_ord_makes_it() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let other = Wallet::from_mnemonic_with(
      PHRASE,
      Network::Regtest,
      &crate::keys::WalletOptions {
        account: 1,
        ..Default::default()
      },
    )
    .unwrap();
    let held_at = wallet.receive(1).address;
    let id = rune_id("2675600:1").unwrap();
    // an output with the rune and another rune on it, one with the rune and an inscription, and one with the rune
    // after them by outpoint
    let first = runic(
      outpoint("11", 0),
      10_000,
      &held_at,
      &[("LITECOIN•GOODS", 1_000), ("OTHER•RUNE", 5)],
      false,
    );
    let inscribed = runic(
      outpoint("22", 0),
      10_000,
      &held_at,
      &[("LITECOIN•GOODS", 50_000)],
      true,
    );
    let later = runic(
      outpoint("33", 1),
      10_000,
      &held_at,
      &[("LITECOIN•GOODS", 700)],
      false,
    );
    let coin = Utxo {
      txid: outpoint("aa", 0).0,
      vout: 0,
      value: 1_000_000,
      address: wallet.receive(0).address,
    };
    let request = RuneSendRequest {
      network: Network::Regtest,
      fee_rate: 2.0,
      id,
      rune: "LITECOIN•GOODS".into(),
      divisibility: 2,
      recipients: vec![RuneRecipient {
        to: other.receive(0).address,
        amount: 600,
      }],
      runic: vec![later.clone(), inscribed.clone(), first.clone()],
      // the runes' outputs listed among the coins too: never taken for the fee
      funding: vec![coin.clone(), first.utxo.clone()],
      runes_address: held_at.clone(),
      change_address: wallet.change(1).address,
      postage: 10_000,
    };
    let plan = plan_rune_send(&request).unwrap();

    // in: the first output by outpoint, which holds enough, then the coin
    assert_eq!(
      plan
        .tx
        .input
        .iter()
        .map(|i| i.previous_output)
        .collect::<Vec<_>>(),
      [first.utxo.outpoint(), coin.outpoint()]
    );
    assert_eq!(plan.runic, 1);
    // out: the runestone, the runes that stay, the recipient's, change
    let outputs = &plan.tx.output;
    assert_eq!(outputs.len(), 4);
    assert!(outputs[0].script_pubkey.is_op_return());
    assert_eq!(outputs[0].value.to_sat(), 0);
    let script = |address: &str| output_script(address, Network::Regtest, "test").unwrap();
    assert_eq!(outputs[1].script_pubkey, script(&held_at));
    let to = request.recipients[0].to.clone();
    assert_eq!(outputs[2].script_pubkey, script(&to));
    assert_eq!(outputs[3].script_pubkey, script(&request.change_address));
    assert_eq!(
      (outputs[1].value.to_sat(), outputs[2].value.to_sat()),
      (10_000, 10_000)
    );
    assert_eq!(
      plan.change.as_ref().map(|c| (c.vout, c.value)),
      Some((3, outputs[3].value.to_sat()))
    );
    // the edict gives the amount to the recipient; the pointer sends the rest of it, and OTHER•RUNE, back
    assert_eq!(
      Runestone::decipher(&plan.tx),
      Some(Artifact::Runestone(Runestone {
        edicts: vec![Edict {
          id,
          amount: 600,
          output: 2,
        }],
        pointer: Some(1),
        ..Runestone::default()
      }))
    );
    check_tx(&plan.tx).unwrap();
    // the fee is what the inputs leave, and the money spent is the fee and the recipient's postage
    let ins = 10_000 + coin.value;
    let outs = outputs.iter().map(|o| o.value.to_sat()).sum::<u64>();
    assert_eq!(ins - outs, plan.fee);
    assert_eq!(plan.total, plan.fee + 10_000);
    assert_eq!(plan.fee, fee_for(plan.vsize, 2.0));
    assert_eq!(plan.amount, 10_000);

    // more than the first holds: the next one by outpoint too, never the inscribed one
    let more = plan_rune_send(&RuneSendRequest {
      recipients: vec![RuneRecipient {
        to: to.clone(),
        amount: 1_500,
      }],
      ..request.clone()
    })
    .unwrap();
    assert_eq!(
      more
        .tx
        .input
        .iter()
        .map(|i| i.previous_output)
        .collect::<Vec<_>>(),
      [
        first.utxo.outpoint(),
        later.utxo.outpoint(),
        coin.outpoint()
      ]
    );
    assert_eq!(more.runic, 2);
    // the two outputs held both postages: the runes that stay keep the 20,000, and only the fee is money spent
    assert_eq!(more.tx.output[1].value.to_sat(), 10_000);
    assert_eq!(more.total, more.fee);
    let three = plan_rune_send(&RuneSendRequest {
      recipients: vec![RuneRecipient {
        to: to.clone(),
        amount: 1_500,
      }],
      runic: vec![
        RunicOutput {
          utxo: Utxo {
            value: 20_000,
            ..later.utxo.clone()
          },
          ..later.clone()
        },
        first.clone(),
      ],
      ..request.clone()
    })
    .unwrap();
    assert_eq!(three.tx.output[1].value.to_sat(), 20_000);
    assert_eq!(three.total, three.fee);

    // refused: more than the wallet can send (the inscribed output's runes said apart), nothing, a dust postage
    let error = plan_rune_send(&RuneSendRequest {
      recipients: vec![RuneRecipient {
        to: to.clone(),
        amount: 1_701,
      }],
      ..request.clone()
    })
    .unwrap_err()
    .to_string();
    assert!(
      error.contains("Not enough LITECOIN•GOODS: this wallet holds 17 LITECOIN•GOODS"),
      "{error}"
    );
    assert!(
      error.contains("500 LITECOIN•GOODS more in outputs that hold inscriptions too"),
      "{error}"
    );
    assert!(
      plan_rune_send(&RuneSendRequest {
        recipients: vec![RuneRecipient {
          to: to.clone(),
          amount: 0,
        }],
        ..request.clone()
      })
      .is_err()
    );
    assert!(
      plan_rune_send(&RuneSendRequest {
        postage: 100,
        ..request.clone()
      })
      .is_err()
    );
    // the inscribed output alone holds enough, and still isn't spent
    let only = plan_rune_send(&RuneSendRequest {
      runic: vec![inscribed],
      ..request.clone()
    })
    .unwrap_err()
    .to_string();
    assert!(
      only.contains("holds 0 LITECOIN•GOODS, and 500 LITECOIN•GOODS more"),
      "{only}"
    );
    // no coins for the fee
    assert!(matches!(
      plan_rune_send(&RuneSendRequest {
        funding: vec![first.utxo.clone()],
        ..request.clone()
      }),
      Err(Error::InsufficientFunds { .. })
    ));

    // what the wallet's keys sign is what was planned
    let signed = sign_send(&plan, &wallet).unwrap();
    let tx = bitcoin::consensus::encode::deserialize_hex::<Transaction>(&signed.hex).unwrap();
    assert_eq!(tx.compute_txid(), plan.txid);
    check_tx(&tx).unwrap();

    // on its way, the outputs holding runes are never money (the recipient's too, were it the wallet's); change is
    let ours = [&held_at, &to, &request.change_address]
      .into_iter()
      .cloned()
      .collect::<std::collections::HashSet<_>>();
    let settling = crate::settling::Settling::new(
      vec![crate::settling::Sent {
        tx: plan.tx.clone(),
        layout: crate::settling::Layout::Runes,
      }],
      Network::Regtest,
      &ours,
      &std::collections::HashMap::new(),
    );
    assert_eq!(
      settling
        .made()
        .iter()
        .map(|made| (made.vout, made.inscribed))
        .collect::<Vec<_>>(),
      [(1, true), (2, true), (3, false)]
    );
    assert!(settling.spends(&first.utxo.outpoint().to_string()));
  }

  /// Where ord's index puts the runes of a transaction (the fork's index/updater/rune_updater.rs, index_runes, for
  /// edicts of runes the inputs hold): each edict in turn, as much as is left; the rest to the pointer; all of it
  /// burned by a cenotaph. By output, then rune.
  fn allocated(
    tx: &Transaction,
    held: &[(RuneId, u128)],
  ) -> std::collections::BTreeMap<usize, std::collections::BTreeMap<RuneId, u128>> {
    let mut unallocated = std::collections::BTreeMap::<RuneId, u128>::new();
    for (id, amount) in held {
      *unallocated.entry(*id).or_default() += amount;
    }
    let mut out =
      std::collections::BTreeMap::<usize, std::collections::BTreeMap<RuneId, u128>>::new();
    let Some(Artifact::Runestone(stone)) = Runestone::decipher(tx) else {
      return out;
    };
    for edict in &stone.edicts {
      // a send never names the output count (ord's "split among them all"): check_tx refuses that
      assert!((edict.output as usize) < tx.output.len());
      let Some(balance) = unallocated.get_mut(&edict.id) else {
        continue;
      };
      let amount = match edict.amount {
        0 => *balance,
        amount => amount.min(*balance),
      };
      *balance -= amount;
      *out
        .entry(edict.output as usize)
        .or_default()
        .entry(edict.id)
        .or_default() += amount;
    }
    let pointer = stone.pointer.expect("a send says where the rest goes") as usize;
    for (id, balance) in unallocated.into_iter().filter(|(_, b)| *b > 0) {
      *out.entry(pointer).or_default().entry(id).or_default() += balance;
    }
    out
  }

  #[test]
  fn a_rune_send_to_several_as_ord_splits() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let held_at = wallet.receive(1).address;
    let id = rune_id("2675600:1").unwrap();
    let other_id = rune_id("2675601:7").unwrap();
    let others = (0..3)
      .map(|account| {
        Wallet::from_mnemonic_with(
          PHRASE,
          Network::Regtest,
          &crate::keys::WalletOptions {
            account: account + 1,
            ..Default::default()
          },
        )
        .unwrap()
        .receive(0)
        .address
      })
      .collect::<Vec<_>>();
    // two outputs with the rune, one with another rune on it too
    let first = runic(
      outpoint("11", 0),
      10_000,
      &held_at,
      &[("LITECOIN•GOODS", 1_000), ("OTHER•RUNE", 5)],
      false,
    );
    let second = runic(
      outpoint("33", 1),
      10_000,
      &held_at,
      &[("LITECOIN•GOODS", 700)],
      false,
    );
    let coin = Utxo {
      txid: outpoint("aa", 0).0,
      vout: 0,
      value: 1_000_000,
      address: wallet.receive(0).address,
    };
    let to = |amounts: &[u128]| {
      amounts
        .iter()
        .zip(others.iter().cycle())
        .map(|(&amount, to)| RuneRecipient {
          to: to.clone(),
          amount,
        })
        .collect::<Vec<_>>()
    };
    let request = RuneSendRequest {
      network: Network::Regtest,
      fee_rate: 2.0,
      id,
      rune: "LITECOIN•GOODS".into(),
      divisibility: 2,
      recipients: to(&[250, 900, 1]),
      runic: vec![second.clone(), first.clone()],
      funding: vec![coin.clone()],
      runes_address: held_at.clone(),
      change_address: wallet.change(1).address,
      postage: 10_000,
    };
    let plan = plan_rune_send(&request).unwrap();

    // in: both outputs by outpoint (1,151 is more than the first holds), then the coin
    assert_eq!(
      plan
        .tx
        .input
        .iter()
        .map(|i| i.previous_output)
        .collect::<Vec<_>>(),
      [
        first.utxo.outpoint(),
        second.utxo.outpoint(),
        coin.outpoint()
      ]
    );
    assert_eq!(plan.runic, 2);
    // out: the runestone, the runes that stay, the three recipients' in the order given, change
    let script = |address: &str| output_script(address, Network::Regtest, "test").unwrap();
    let outputs = &plan.tx.output;
    assert_eq!(
      outputs
        .iter()
        .map(|o| (o.script_pubkey.clone(), o.value.to_sat()))
        .take(5)
        .collect::<Vec<_>>(),
      [
        (send_runestone(id, &[250, 900, 1]), 0),
        (script(&held_at), 10_000),
        (script(&others[0]), 10_000),
        (script(&others[1]), 10_000),
        (script(&others[2]), 10_000),
      ]
    );
    assert_eq!(outputs.len(), 6);
    assert_eq!(
      plan.change.as_ref().map(|c| (c.vout, c.value)),
      Some((5, outputs[5].value.to_sat()))
    );
    assert_eq!(outputs[5].script_pubkey, script(&request.change_address));
    // a runestone, never a cenotaph: an edict for each, in turn, and the pointer at the wallet's own output
    assert_eq!(
      Runestone::decipher(&plan.tx),
      Some(Artifact::Runestone(Runestone {
        edicts: [(250, 2), (900, 3), (1, 4)]
          .into_iter()
          .map(|(amount, output)| Edict { id, amount, output })
          .collect(),
        pointer: Some(1),
        ..Runestone::default()
      }))
    );
    check_tx(&plan.tx).unwrap();
    // as ord's index reads it: each recipient gets exactly its amount, and the change of the rune (1,700 less
    // 1,151) and every other rune come back to the wallet's output; nothing is burned
    let mut expected = std::collections::BTreeMap::new();
    expected.insert(1, [(id, 549), (other_id, 5)].into_iter().collect());
    expected.insert(2, [(id, 250)].into_iter().collect());
    expected.insert(3, [(id, 900)].into_iter().collect());
    expected.insert(4, [(id, 1)].into_iter().collect());
    assert_eq!(
      allocated(&plan.tx, &[(id, 1_000), (other_id, 5), (id, 700)]),
      expected
    );
    // money: the fee and the two postages the coins add (the outputs spent held two of the four)
    let ins = 20_000 + coin.value;
    let outs = outputs.iter().map(|o| o.value.to_sat()).sum::<u64>();
    assert_eq!(ins - outs, plan.fee);
    assert_eq!(plan.fee, fee_for(plan.vsize, 2.0));
    assert_eq!((plan.amount, plan.total), (30_000, plan.fee + 20_000));
    assert_eq!(plan.to, others.join(", "));
    // the size it was paid for is the size it is, signed
    let signed = sign_send(&plan, &wallet).unwrap();
    let tx = bitcoin::consensus::encode::deserialize_hex::<Transaction>(&signed.hex).unwrap();
    assert_eq!(tx.compute_txid(), plan.txid);
    assert_eq!(tx.vsize(), plan.vsize);
    check_tx(&tx).unwrap();

    // all of it, to one recipient and two: nothing of the rune stays, and the wallet's output still has the other
    // rune; the same address twice gets two outputs
    let all = plan_rune_send(&RuneSendRequest {
      recipients: vec![
        RuneRecipient {
          to: others[0].clone(),
          amount: 1_000,
        },
        RuneRecipient {
          to: others[0].clone(),
          amount: 700,
        },
      ],
      ..request.clone()
    })
    .unwrap();
    let mut expected = std::collections::BTreeMap::new();
    expected.insert(1, [(other_id, 5)].into_iter().collect());
    expected.insert(2, [(id, 1_000)].into_iter().collect());
    expected.insert(3, [(id, 700)].into_iter().collect());
    assert_eq!(
      allocated(&all.tx, &[(id, 1_000), (other_id, 5), (id, 700)]),
      expected
    );
    check_tx(&all.tx).unwrap();

    // as many as fit 83 bytes: still a runestone; one more is refused before anything is built
    let mut fit = 0;
    for n in 2..40 {
      let amounts = vec![1u128; n];
      match plan_rune_send(&RuneSendRequest {
        recipients: to(&amounts),
        ..request.clone()
      }) {
        Ok(plan) => {
          assert!(matches!(
            Runestone::decipher(&plan.tx),
            Some(Artifact::Runestone(_))
          ));
          check_tx(&plan.tx).unwrap();
          assert_eq!(plan.tx.output.len(), n + 3);
          assert!(plan.tx.output[0].script_pubkey.len() <= MAX_RUNESTONE);
          fit = n;
        }
        Err(error) => {
          let error = error.to_string();
          assert!(
            error.contains("Too many recipients for one transaction"),
            "{error}"
          );
          assert!(error.contains("more than the 83 a node relays"), "{error}");
          break;
        }
      }
    }
    // with amounts of a byte each, the first edict takes 7 bytes (the block takes 4) and each after it 4 (0, 0, the
    // amount, the output), so 18 fit beside the pointer and the body's tag; larger amounts take more
    assert_eq!(fit, 18);

    // refused: nobody, a recipient with nothing, one whose address isn't one, more than the wallet holds together
    let refused = |recipients: Vec<RuneRecipient>, why: &str| {
      let error = plan_rune_send(&RuneSendRequest {
        recipients,
        ..request.clone()
      })
      .unwrap_err()
      .to_string();
      assert!(error.contains(why), "{error}");
    };
    refused(Vec::new(), "Name someone to send LITECOIN•GOODS to");
    refused(
      to(&[5, 0, 5]),
      "Recipient 2: send more than 0 LITECOIN•GOODS",
    );
    let mut bad = to(&[5, 5, 5]);
    bad[2].to = "ltc1qnotanaddress".into();
    refused(bad, "Recipient 3");
    refused(
      to(&[1_000, 700, 1]),
      "Not enough LITECOIN•GOODS: the 3 recipients get 17.01 LITECOIN•GOODS together, and this wallet holds 17 \
       LITECOIN•GOODS",
    );
    refused(to(&[u128::MAX, 1]), "more LITECOIN•GOODS than there can be");

    // on its way, every output the runestone names is never money (the recipients' too, were they the wallet's);
    // change is
    let ours = [&held_at, &others[0], &others[2], &request.change_address]
      .into_iter()
      .cloned()
      .collect::<std::collections::HashSet<_>>();
    let settling = crate::settling::Settling::new(
      vec![crate::settling::Sent {
        tx: plan.tx.clone(),
        layout: crate::settling::Layout::Runes,
      }],
      Network::Regtest,
      &ours,
      &std::collections::HashMap::new(),
    );
    assert_eq!(
      settling
        .made()
        .iter()
        .map(|made| (made.vout, made.inscribed))
        .collect::<Vec<_>>(),
      [(1, true), (2, true), (4, true), (5, false)]
    );
  }

  #[test]
  fn a_coin_splits_into_coins_of_the_wallets_own() {
    let wallet = Wallet::from_mnemonic(PHRASE, Network::Regtest).unwrap();
    let to = wallet.receive(0).address;
    let change = wallet.change(1).address;
    let coin = Utxo {
      txid: outpoint("aa", 0).0,
      vout: 0,
      value: 1_000_000,
      address: wallet.receive(0).address,
    };
    let script = |address: &str| output_script(address, Network::Regtest, "test").unwrap();

    // four even coins: the fee out of the coin, an equal part each, no change; what an even part leaves over (fewer
    // litoshis than coins) goes with the fee
    let even = plan_split(Network::Regtest, 2.0, &coin, &to, &change, &Split::Even(4)).unwrap();
    assert_eq!(
      even
        .tx
        .input
        .iter()
        .map(|i| i.previous_output)
        .collect::<Vec<_>>(),
      [coin.outpoint()]
    );
    assert_eq!(even.tx.output.len(), 4);
    let each = even.tx.output[0].value.to_sat();
    assert!(
      even
        .tx
        .output
        .iter()
        .all(|o| o.value.to_sat() == each && o.script_pubkey == script(&to))
    );
    let outs = even.tx.output.iter().map(|o| o.value.to_sat()).sum::<u64>();
    assert_eq!(coin.value - outs, even.fee);
    assert!(even.fee >= fee_for(even.vsize, 2.0) && even.fee - fee_for(even.vsize, 2.0) < 4);
    assert_eq!(
      (even.amount, even.total, even.change.as_ref()),
      (outs, even.fee, None)
    );
    // the size it was paid for is the size it is, signed
    let signed = sign_send(&even, &wallet).unwrap();
    let tx = bitcoin::consensus::encode::deserialize_hex::<Transaction>(&signed.hex).unwrap();
    assert_eq!((tx.compute_txid(), tx.vsize()), (even.txid, even.vsize));

    // amounts given: a coin each, in that order, and what is left back as change
    let given = plan_split(
      Network::Regtest,
      2.0,
      &coin,
      &to,
      &change,
      &Split::Amounts(vec![100_000, 250_000, 100_000]),
    )
    .unwrap();
    assert_eq!(
      given
        .tx
        .output
        .iter()
        .map(|o| (o.script_pubkey.clone(), o.value.to_sat()))
        .take(3)
        .collect::<Vec<_>>(),
      [
        (script(&to), 100_000),
        (script(&to), 250_000),
        (script(&to), 100_000)
      ]
    );
    assert_eq!(given.tx.output[3].script_pubkey, script(&change));
    let back = given.tx.output[3].value.to_sat();
    assert_eq!(
      given.change.as_ref().map(|c| (c.vout, c.value)),
      Some((3, back))
    );
    assert_eq!(coin.value - 450_000 - back, given.fee);
    assert_eq!(given.fee, fee_for(given.vsize, 2.0));
    assert_eq!((given.amount, given.total), (450_000, given.fee));
    // change that would be dust goes to the miner
    let whole = coin.value
      - fee_for(
        size_of(1, &[script(&to).as_script()], KEY_PATH_WITNESS).vsize,
        2.0,
      )
      - 100;
    let dusty = plan_split(
      Network::Regtest,
      2.0,
      &coin,
      &to,
      &change,
      &Split::Amounts(vec![whole]),
    )
    .unwrap();
    assert_eq!((dusty.tx.output.len(), dusty.change.as_ref()), (1, None));
    assert_eq!(dusty.fee, coin.value - whole);

    // refused: one coin or past the most, nothing, dust, a coin too small for its parts, more than it holds
    let refused = |split: Split, coin: &Utxo, why: &str| {
      let error = plan_split(Network::Regtest, 2.0, coin, &to, &change, &split)
        .unwrap_err()
        .to_string();
      assert!(error.contains(why), "{error}");
    };
    refused(Split::Even(1), &coin, "into 2 to 100 coins");
    refused(Split::Even(MOST_SPLIT + 1), &coin, "into 2 to 100 coins");
    refused(Split::Amounts(Vec::new()), &coin, "Give 1 to 100 amounts");
    refused(Split::Amounts(vec![100_000, 100]), &coin, "Amount 2");
    let small = Utxo {
      value: 2_000,
      ..coin.clone()
    };
    refused(Split::Even(4), &small, "too small to split into 4");
    assert!(matches!(
      plan_split(
        Network::Regtest,
        2.0,
        &coin,
        &to,
        &change,
        &Split::Amounts(vec![600_000, 400_000])
      ),
      Err(Error::InsufficientFunds { .. })
    ));
    refused(
      Split::Amounts(vec![u64::MAX, 1_000]),
      &coin,
      "more than there can ever be",
    );
    // the coins it makes are the wallet's money once it is on its way, never inscriptions
    let ours = [&to, &change]
      .into_iter()
      .cloned()
      .collect::<std::collections::HashSet<_>>();
    let settling = crate::settling::Settling::new(
      vec![crate::settling::Sent {
        tx: given.tx.clone(),
        layout: crate::settling::Layout::Coins,
      }],
      Network::Regtest,
      &ours,
      &std::collections::HashMap::new(),
    );
    assert_eq!(
      settling
        .made()
        .iter()
        .map(|made| (made.vout, made.inscribed))
        .collect::<Vec<_>>(),
      [(0, false), (1, false), (2, false), (3, false)]
    );
  }
}
