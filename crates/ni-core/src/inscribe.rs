// Commit/reveal inscribing with parents and batches, in ord 0.29.1's own wallet layout (ni-wallet's planInscribe and
// signPlan, transaction for transaction):
//
//   commit   inputs: funding coins (largest first)        outputs: 0 the commit output, 1 change (unless dust),
//                                                                  then the tip (only with one)
//   reveal   inputs: each parent's output…, the commit     outputs: each parent back to its address with its value…,
//                    output last                                   then one output per entry of `outputs`
//
// The commit output is taproot with the unspendable NUMS internal key and two leaves:
//   [reveal leaf: <single-use reveal key> OP_CHECKSIG + envelopes,  recovery leaf: <user key> OP_CHECKSIG]
// so if the reveal key is lost or the commit is replaced, the user's own key can still sweep it (send.rs).
//
// All envelopes live in the commit input, so the new ids are <reveal txid>i0, i1, … in envelope order. An inscription
// lands on the commit input's first sat (the parents' total value, because parents come first) unless a pointer moves
// it; inscription j of an output goes j sats into that output. A parent only counts when it is spent in the reveal,
// which is why parents are inputs and come straight back as outputs.
//
// The protocol charges nothing, and neither does this wallet: an inscription costs its network fees and the postage
// that stays with it. `tip` adds one commit output, a gift the person chose, whatever the plan inscribes.
//
// A rune's etching rides on a reveal, as in ord's `wallet batch` (etch.rs, plan_inscribe_with): the first envelope
// carries the rune's commitment (tag 13), the reveal's outputs end with the premined runes' output and the runestone,
// and the commit input's sequence holds the reveal back until the commit is five blocks deep (BIP68), so it lands
// with the six confirmations ord asks of a commitment.

use {
  crate::{
    address::{dust_limit, output_script, taproot_address, taproot_script},
    envelope::{Envelope, key_script, parse_reveal, reveal_script},
    error::{Error, Result},
    keys::Wallet,
    network::{Network, check_fee_rate},
    tx::{
      CONTROL_BLOCK, DEFAULT_POSTAGE, KEY_PATH_WITNESS, Location, MAX_STANDARD_WEIGHT, Signed,
      Utxo, by_value_desc, check_sats, check_signed, fee_for, sign_key_path, sign_script_path,
      signed, size_of, tx_out, unsigned,
    },
  },
  bitcoin::{
    OutPoint, ScriptBuf, Sequence, Transaction, TxOut, Txid,
    key::{Keypair, XOnlyPublicKey},
    secp256k1::{Secp256k1, SecretKey},
    taproot::{LeafVersion, TaprootBuilder},
  },
  ni_protocol::is_inscription_id,
  serde::{Deserialize, Serialize},
  std::{collections::HashMap, fmt},
};

/// BIP341's NUMS point H: an internal key nobody can spend with, so the commit output has no key path.
const NUMS: &str = "50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0";

/// The output that holds a parent inscription, and the parent's sat in it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Parent {
  pub id: String,
  pub txid: Txid,
  pub vout: u32,
  pub value: u64,
  pub address: String,
  #[serde(default)]
  pub offset: u64,
}

impl Parent {
  pub fn at(id: &str, location: &Location) -> Self {
    Self {
      id: id.into(),
      txid: location.txid,
      vout: location.vout,
      value: location.value,
      address: location.address.clone(),
      offset: location.offset,
    }
  }

  fn outpoint(&self) -> OutPoint {
    OutPoint {
      txid: self.txid,
      vout: self.vout,
    }
  }
}

/// A new inscription: its envelope's fields. The planner sets the pointer.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NewInscription {
  pub content_type: Option<String>,
  pub content_encoding: Option<String>,
  pub metaprotocol: Option<String>,
  /// ids of plan parents this one is a child of
  pub parents: Vec<String>,
  pub delegate: Option<String>,
  /// CBOR
  pub metadata: Option<Vec<u8>>,
  /// tag-17 bytes
  pub properties: Option<Vec<u8>>,
  pub property_encoding: Option<String>,
  pub body: Vec<u8>,
}

/// One output of the reveal and what it holds: inscription j sits j sats into it.
#[derive(Clone, Debug, PartialEq)]
pub struct OutputSpec {
  pub address: String,
  /// postage; DEFAULT_POSTAGE when None
  pub value: Option<u64>,
  pub inscriptions: Vec<NewInscription>,
}

/// A tip: one output for a whole operation, a gift the person chose. Never per inscription.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tip {
  pub address: String,
  /// litoshis: at least the address's dust limit
  pub amount: u64,
}

impl Tip {
  /// The script it pays; refused under the address's dust limit, which no node would relay.
  pub(crate) fn script(&self, network: Network) -> Result<ScriptBuf> {
    let script = output_script(&self.address, network, "Tip address")?;
    crate::tx::check_money(self.amount, "A tip")?;
    let dust = dust_limit(&script);
    if self.amount < dust {
      return Err(Error::invalid(format!(
        "A tip is at least {dust} litoshis (the smallest output the network relays), not {}",
        self.amount
      )));
    }
    Ok(script)
  }
}

/// Everything planInscribe takes.
#[derive(Clone)]
pub struct InscribeRequest {
  pub network: Network,
  /// litoshis per vbyte, MIN_FEE_RATE to MAX_FEE_RATE
  pub fee_rate: f64,
  /// coins the caller has checked carry no inscriptions or runes (unconfirmed outputs of an earlier plan are fine)
  pub funding: Vec<Utxo>,
  pub change_address: String,
  pub parents: Vec<Parent>,
  pub outputs: Vec<OutputSpec>,
  /// x-only key of the recovery leaf (Wallet::recovery_pubkey)
  pub recovery_pubkey: XOnlyPublicKey,
  pub tip: Option<Tip>,
  /// the single-use key of the reveal leaf: fresh for every plan (reveal_key()), never stored
  pub reveal_key: SecretKey,
}

/// What an etching adds to a reveal (etch.rs): nothing for any other inscription.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RevealExtras {
  /// the rune's commitment, in the first inscription's envelope (tag 13)
  pub rune: Option<Vec<u8>>,
  /// outputs after the inscriptions' own, in order: the premined runes' output, then the runestone (value 0)
  pub outputs: Vec<TxOut>,
  /// the commit input's sequence: a relative lock in blocks for an etching; ord's ENABLE_RBF_NO_LOCKTIME otherwise
  pub sequence: Option<Sequence>,
}

/// A fresh single-use reveal key.
pub fn reveal_key() -> SecretKey {
  SecretKey::new(&mut bitcoin::secp256k1::rand::thread_rng())
}

/// A leaf of the commit output's tree, hex: what a sweep through it needs.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Leaf {
  pub script: String,
  pub control_block: String,
}

/// The commit output's taproot tree, hex, as ni-wallet's plan.commit.tree and the journal keep it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitTree {
  pub internal_key: String,
  pub merkle_root: String,
  pub reveal: Leaf,
  pub recovery: Leaf,
}

#[derive(Clone, Debug)]
pub struct Commit {
  pub tx: Transaction,
  pub txid: Txid,
  pub fee: u64,
  pub vsize: usize,
  /// the commit output's address
  pub address: String,
  pub vout: u32,
  pub value: u64,
  pub inputs: Vec<Utxo>,
  pub change: Option<Utxo>,
  pub tree: CommitTree,
}

#[derive(Clone, Debug)]
pub struct Reveal {
  pub tx: Transaction,
  pub txid: Txid,
  pub fee: u64,
  pub vsize: usize,
}

/// A new inscription as planned: its id, envelope (with the pointer set) and where it lands.
#[derive(Clone, Debug)]
pub struct Planned {
  pub id: String,
  pub envelope: Envelope,
  /// the reveal output it goes to, among `outputs` (not counting the parents' outputs before them)
  pub output: usize,
  /// its sat within that output
  pub offset: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TipOutput {
  pub address: String,
  pub value: u64,
  pub vout: u32,
}

/// A commit and a reveal, unsigned, with their ids known.
#[derive(Clone)]
pub struct InscribePlan {
  pub network: Network,
  pub fee_rate: f64,
  pub commit: Commit,
  pub reveal: Reveal,
  pub ids: Vec<String>,
  /// where each new inscription will be, by id
  pub locations: HashMap<String, Location>,
  /// where each parent goes back to, in the parents' order
  pub parent_locations: Vec<(String, Location)>,
  pub inscriptions: Vec<Planned>,
  /// network fees of both transactions
  pub fees: u64,
  /// what stays in the outputs that hold the new inscriptions
  pub postage: u64,
  pub tip: Option<TipOutput>,
  /// fees + postage + the tip
  pub total: u64,
  pub(crate) reveal_key: SecretKey,
  pub(crate) parents: Vec<(Parent, ScriptBuf)>,
  pub(crate) reveal_script: ScriptBuf,
}

impl fmt::Debug for InscribePlan {
  fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
    f.debug_struct("InscribePlan")
      .field("commit", &self.commit.txid)
      .field("reveal", &self.reveal.txid)
      .field("ids", &self.ids)
      .field("total", &self.total)
      .finish_non_exhaustive()
  }
}

impl InscribePlan {
  /// The reveal key, for tests that check a plan against ni-wallet's; nothing else should need it.
  pub fn reveal_key(&self) -> &SecretKey {
    &self.reveal_key
  }

  /// What the plan doesn't spend of `coins`, plus its change: funding for the next plan in the same block.
  pub fn funding_after(&self, coins: &[Utxo]) -> Vec<Utxo> {
    let mut rest = coins
      .iter()
      .filter(|coin| !self.commit.inputs.contains(coin))
      .cloned()
      .collect::<Vec<_>>();
    rest.extend(self.commit.change.clone());
    rest
  }

  /// Where a parent goes back to in the reveal.
  pub fn parent_location(&self, id: &str) -> Option<&Location> {
    self
      .parent_locations
      .iter()
      .find(|(parent, _)| parent == id)
      .map(|(_, location)| location)
  }

  fn commit_prevouts(&self) -> Result<Vec<TxOut>> {
    self
      .commit
      .inputs
      .iter()
      .map(|coin| {
        let script = taproot_script(&coin.address, self.network, "Funding input")?;
        Ok(tx_out(&script, coin.value))
      })
      .collect()
  }

  fn reveal_prevouts(&self) -> Vec<TxOut> {
    let mut prevouts = self
      .parents
      .iter()
      .map(|(parent, script)| tx_out(script, parent.value))
      .collect::<Vec<_>>();
    prevouts.push(self.commit.tx.output[0].clone());
    prevouts
  }
}

struct Selection {
  vsize: usize,
  fee: u64,
  change: u64,
}

/// planInscribe: a commit and a reveal that inscribe `outputs`' inscriptions, as children of `parents` where asked.
pub fn plan_inscribe(request: InscribeRequest) -> Result<InscribePlan> {
  plan_inscribe_with(request, RevealExtras::default())
}

/// plan_inscribe with what an etching adds to the reveal (RevealExtras): its outputs count as postage, kept in
/// outputs that hold what the reveal makes.
pub fn plan_inscribe_with(request: InscribeRequest, extras: RevealExtras) -> Result<InscribePlan> {
  let network = request.network;
  let fee_rate = check_fee_rate(request.fee_rate)?;
  let secp = Secp256k1::new();

  // parents
  let mut parents: Vec<(Parent, ScriptBuf)> = Vec::new();
  for (i, parent) in request.parents.iter().enumerate() {
    let what = format!("Parent {i}");
    if !is_inscription_id(&parent.id) {
      return Err(Error::invalid(format!("{what}: invalid inscription id")));
    }
    if parents.iter().any(|(p, _)| p.id == parent.id) {
      return Err(Error::invalid(format!(
        "{what}: {} is listed twice",
        parent.id
      )));
    }
    check_sats(parent.value, &format!("{what} value"), 1)?;
    let script = taproot_script(&parent.address, network, &what)?;
    // the parent goes back with the same value, so a dust parent would make the reveal unrelayable
    check_sats(parent.value, &format!("{what} value"), dust_limit(&script))?;
    if parent.offset >= parent.value {
      return Err(Error::invalid(format!("{what}: invalid offset")));
    }
    // two parents in one output would need one input, not two; keep the layout simple and say so
    if let Some((other, _)) = parents
      .iter()
      .find(|(p, _)| p.outpoint() == parent.outpoint())
    {
      return Err(Error::invalid(format!(
        "{what}: {} already holds {}",
        parent.outpoint(),
        other.id
      )));
    }
    parents.push((parent.clone(), script));
  }
  let parent_sum = parents.iter().map(|(p, _)| p.value).sum::<u64>();

  // outputs and envelopes
  if request.outputs.is_empty() {
    return Err(Error::invalid("outputs must list at least one output"));
  }
  let mut planned: Vec<(Envelope, usize, u64)> = Vec::new();
  let mut outputs: Vec<(String, u64, ScriptBuf)> = Vec::new();
  // the absolute offset of the current output's first sat among the reveal's outputs
  let mut before = parent_sum;
  for (k, output) in request.outputs.iter().enumerate() {
    let what = format!("Output {k}");
    let value = output.value.unwrap_or(DEFAULT_POSTAGE);
    let script = output_script(&output.address, network, &what)?;
    check_sats(value, &format!("{what} value"), dust_limit(&script))?;
    if output.inscriptions.is_empty() {
      return Err(Error::invalid(format!("{what}: no inscriptions")));
    }
    if output.inscriptions.len() as u64 > value {
      return Err(Error::invalid(format!(
        "{what}: {value} litoshis can't hold {} inscriptions",
        output.inscriptions.len()
      )));
    }
    for (j, inscription) in output.inscriptions.iter().enumerate() {
      let at = format!("{what} inscription {j}");
      for parent in &inscription.parents {
        if !parents.iter().any(|(p, _)| p.id == *parent) {
          return Err(Error::invalid(format!(
            "{at}: parent {parent} is not one of the plan's parents (it must be spent)"
          )));
        }
      }
      if let Some(delegate) = &inscription.delegate
        && !is_inscription_id(delegate)
      {
        return Err(Error::invalid(format!("{at}: invalid delegate id")));
      }
      let offset = before + j as u64;
      let envelope = Envelope {
        content_type: inscription.content_type.clone(),
        content_encoding: inscription.content_encoding.clone(),
        metaprotocol: inscription.metaprotocol.clone(),
        parents: inscription.parents.clone(),
        delegate: inscription.delegate.clone(),
        // the default is the commit input's first sat; ord would put an unpointed inscription there anyway
        pointer: (offset != parent_sum).then_some(offset),
        metadata: inscription.metadata.clone(),
        rune: extras.rune.clone().filter(|_| planned.is_empty()),
        properties: inscription.properties.clone().filter(|p| !p.is_empty()),
        property_encoding: inscription.property_encoding.clone(),
        body: inscription.body.clone(),
      };
      planned.push((envelope, k, j as u64));
    }
    before += value;
    outputs.push((output.address.clone(), value, script));
  }
  // an etching's outputs: the premined runes' (a postage of their own) and the runestone (nothing)
  for (i, output) in extras.outputs.iter().enumerate() {
    let what = format!("Extra output {i}");
    let value = output.value.to_sat();
    if output.script_pubkey.is_op_return() {
      if value != 0 {
        return Err(Error::invalid(format!(
          "{what}: an OP_RETURN keeps nothing"
        )));
      }
    } else {
      check_sats(
        value,
        &format!("{what} value"),
        dust_limit(&output.script_pubkey),
      )?;
    }
    before += value;
  }
  let postage = before - parent_sum;

  // the tip: one output for the whole plan
  let tip = match &request.tip {
    None => None,
    Some(tip) => Some((tip.clone(), tip.script(network)?)),
  };
  let tip_value = tip.as_ref().map_or(0, |(tip, _)| tip.amount);

  // the commit output: NUMS internal key, reveal leaf and recovery leaf
  let reveal_keypair = Keypair::from_secret_key(&secp, &request.reveal_key);
  let envelopes = planned
    .iter()
    .map(|(e, _, _)| e.clone())
    .collect::<Vec<_>>();
  let script = reveal_script(&reveal_keypair.x_only_public_key().0, &envelopes)?;
  let recovery_script = key_script(&request.recovery_pubkey);
  let nums = NUMS.parse::<XOnlyPublicKey>().expect("NUMS is a key");
  let tree = TaprootBuilder::new()
    .add_leaf(1, script.clone())
    .and_then(|builder| builder.add_leaf(1, recovery_script.clone()))
    .map_err(|err| Error::bug(format!("taproot tree: {err}")))?
    .finalize(&secp, nums)
    .map_err(|_| Error::bug("taproot tree construction failed"))?;
  let control_block = |leaf: &ScriptBuf| {
    tree
      .control_block(&(leaf.clone(), LeafVersion::TapScript))
      .map(|cb| cb.serialize())
      .filter(|cb| cb.len() == CONTROL_BLOCK)
      .ok_or_else(|| Error::bug("taproot tree construction failed"))
  };
  let reveal_control_block = control_block(&script)?;
  let recovery_control_block = control_block(&recovery_script)?;
  let commit_script = ScriptBuf::new_p2tr_tweaked(tree.output_key());
  let commit_address = taproot_address(tree.output_key(), network);

  // the reveal's size and fee, from its final shape
  let reveal_scripts = parents
    .iter()
    .map(|(_, s)| s.as_script())
    .chain(outputs.iter().map(|(_, _, s)| s.as_script()))
    .chain(extras.outputs.iter().map(|o| o.script_pubkey.as_script()))
    .collect::<Vec<_>>();
  let reveal_witness = parents.len() * KEY_PATH_WITNESS
    + 1
    + (1 + 64)
    + crate::address::var_int_len(script.len())
    + script.len()
    + (1 + CONTROL_BLOCK);
  let reveal_size = size_of(parents.len() + 1, &reveal_scripts, reveal_witness);
  if reveal_size.weight > MAX_STANDARD_WEIGHT {
    return Err(Error::invalid(format!(
      "The reveal would weigh {} WU, over the standard {MAX_STANDARD_WEIGHT} WU",
      reveal_size.weight
    )));
  }
  let reveal_fee = fee_for(reveal_size.vsize, fee_rate);
  let commit_value = postage + reveal_fee;

  // funding: largest first, until the commit output and the commit fee are covered
  let change_script = output_script(&request.change_address, network, "Change address")?;
  let mut coins = Vec::new();
  for (i, coin) in request.funding.iter().enumerate() {
    let what = format!("Funding UTXO {i}");
    check_sats(coin.value, &format!("{what} value"), 1)?;
    let outpoint = coin.outpoint();
    if let Some((parent, _)) = parents.iter().find(|(p, _)| p.outpoint() == outpoint) {
      return Err(Error::invalid(format!(
        "{what}: {outpoint} holds parent {}; it can't pay fees",
        parent.id
      )));
    }
    if coins.iter().any(|c: &Utxo| c.outpoint() == outpoint) {
      return Err(Error::invalid(format!(
        "{what}: {outpoint} is listed twice"
      )));
    }
    taproot_script(&coin.address, network, &what)?;
    coins.push(coin.clone());
  }
  coins.sort_by(by_value_desc);
  let commit_size = |n: usize, with_change: bool| {
    let mut scripts = vec![commit_script.as_script()];
    if with_change {
      scripts.push(change_script.as_script());
    }
    if let Some((_, script)) = &tip {
      scripts.push(script.as_script());
    }
    size_of(n, &scripts, n * KEY_PATH_WITNESS)
  };
  let mut picked: Vec<Utxo> = Vec::new();
  let mut sum = 0u64;
  let mut selection = None;
  for coin in &coins {
    picked.push(coin.clone());
    sum += coin.value;
    let bare = commit_size(picked.len(), false);
    if sum < commit_value + tip_value + fee_for(bare.vsize, fee_rate) {
      continue;
    }
    let with_change = commit_size(picked.len(), true);
    let change = sum as i128
      - i128::from(commit_value)
      - i128::from(tip_value)
      - i128::from(fee_for(with_change.vsize, fee_rate));
    // change below dust would not relay; it goes to the miner instead
    selection = Some(if change >= i128::from(dust_limit(&change_script)) {
      Selection {
        vsize: with_change.vsize,
        fee: fee_for(with_change.vsize, fee_rate),
        change: change as u64,
      }
    } else {
      Selection {
        vsize: bare.vsize,
        fee: sum - commit_value - tip_value,
        change: 0,
      }
    });
    break;
  }
  let Some(selection) = selection else {
    let n = coins.len().max(1);
    return Err(Error::InsufficientFunds {
      needed: commit_value + tip_value + fee_for(commit_size(n, false).vsize, fee_rate),
      available: sum,
    });
  };

  // the unsigned transactions
  let mut commit_outputs = vec![tx_out(&commit_script, commit_value)];
  if selection.change > 0 {
    commit_outputs.push(tx_out(&change_script, selection.change));
  }
  if let Some((tip, script)) = &tip {
    commit_outputs.push(tx_out(script, tip.amount));
  }
  let commit_tx = unsigned(
    &picked.iter().map(Utxo::outpoint).collect::<Vec<_>>(),
    commit_outputs,
  );
  let commit_txid = commit_tx.compute_txid();

  let mut reveal_inputs = parents
    .iter()
    .map(|(p, _)| p.outpoint())
    .collect::<Vec<_>>();
  reveal_inputs.push(OutPoint {
    txid: commit_txid,
    vout: 0,
  });
  let reveal_outputs = parents
    .iter()
    .map(|(p, s)| tx_out(s, p.value))
    .chain(outputs.iter().map(|(_, value, s)| tx_out(s, *value)))
    .chain(extras.outputs.iter().cloned())
    .collect();
  let mut reveal_tx = unsigned(&reveal_inputs, reveal_outputs);
  if let Some(sequence) = extras.sequence {
    // the commit input's: the parents' are spent by key and need no lock
    reveal_tx.input[parents.len()].sequence = sequence;
  }
  let reveal_txid = reveal_tx.compute_txid();

  let k = parents.len();
  let ids = (0..planned.len())
    .map(|n| format!("{reveal_txid}i{n}"))
    .collect::<Vec<_>>();
  let mut locations = HashMap::new();
  let inscriptions = planned
    .into_iter()
    .zip(&ids)
    .map(|((envelope, output, offset), id)| {
      let (address, value, _) = &outputs[output];
      locations.insert(
        id.clone(),
        Location {
          txid: reveal_txid,
          vout: (k + output) as u32,
          offset,
          value: *value,
          address: address.clone(),
        },
      );
      Planned {
        id: id.clone(),
        envelope,
        output,
        offset,
      }
    })
    .collect();
  let parent_locations = parents
    .iter()
    .enumerate()
    .map(|(i, (p, _))| {
      (
        p.id.clone(),
        Location {
          txid: reveal_txid,
          vout: i as u32,
          offset: p.offset,
          value: p.value,
          address: p.address.clone(),
        },
      )
    })
    .collect();
  let fees = selection.fee + reveal_fee;
  let change = (selection.change > 0).then(|| Utxo {
    txid: commit_txid,
    vout: 1,
    value: selection.change,
    address: request.change_address.clone(),
  });
  Ok(InscribePlan {
    network,
    fee_rate,
    commit: Commit {
      tx: commit_tx,
      txid: commit_txid,
      fee: selection.fee,
      vsize: selection.vsize,
      address: commit_address,
      vout: 0,
      value: commit_value,
      inputs: picked,
      change,
      // everything a later sweep through the recovery leaf needs
      tree: CommitTree {
        internal_key: nums.to_string(),
        merkle_root: tree.merkle_root().expect("two leaves").to_string(),
        reveal: Leaf {
          script: script.to_hex_string(),
          control_block: hex::encode(&reveal_control_block),
        },
        recovery: Leaf {
          script: recovery_script.to_hex_string(),
          control_block: hex::encode(&recovery_control_block),
        },
      },
    },
    reveal: Reveal {
      tx: reveal_tx,
      txid: reveal_txid,
      fee: reveal_fee,
      vsize: reveal_size.vsize,
    },
    ids,
    locations,
    parent_locations,
    inscriptions,
    fees,
    postage,
    tip: tip.map(|(tip, _)| TipOutput {
      address: tip.address,
      value: tip.amount,
      vout: if selection.change > 0 { 2 } else { 1 },
    }),
    total: fees + postage + tip_value,
    reveal_key: request.reveal_key,
    parents,
    reveal_script: script,
  })
}

/// Both transactions of a plan, signed.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SignedInscribe {
  pub commit: Signed,
  pub reveal: Signed,
}

/// signPlan: signs the funding and parent inputs with the wallet's keys (key path) and the reveal's commit input by
/// script path with the plan's reveal key. Then checks both transactions' txids, sizes and fees, and re-parses the
/// reveal to check every envelope against the plan; any difference stops it before anything is sent.
pub fn sign_inscribe(plan: &InscribePlan, wallet: &Wallet) -> Result<SignedInscribe> {
  let commit_prevouts = plan.commit_prevouts()?;
  let mut commit = plan.commit.tx.clone();
  for (i, coin) in plan.commit.inputs.iter().enumerate() {
    sign_key_path(
      &mut commit,
      i,
      &commit_prevouts,
      wallet,
      &coin.address,
      &format!("Funding input {i}"),
    )?;
  }
  check_signed(
    &commit,
    &commit_prevouts,
    plan.commit.txid,
    plan.commit.vsize,
    plan.commit.fee,
    "commit",
  )?;

  let reveal_prevouts = plan.reveal_prevouts();
  let mut reveal = plan.reveal.tx.clone();
  for (i, (parent, _)) in plan.parents.iter().enumerate() {
    sign_key_path(
      &mut reveal,
      i,
      &reveal_prevouts,
      wallet,
      &parent.address,
      &format!("Parent input {i}"),
    )?;
  }
  let k = plan.parents.len();
  let keypair = Keypair::from_secret_key(wallet.secp(), &plan.reveal_key);
  let control_block = hex::decode(&plan.commit.tree.reveal.control_block).expect("hex we wrote");
  sign_script_path(
    &mut reveal,
    k,
    &reveal_prevouts,
    wallet,
    &keypair,
    &plan.reveal_script,
    &control_block,
  )?;
  check_signed(
    &reveal,
    &reveal_prevouts,
    plan.reveal.txid,
    plan.reveal.vsize,
    plan.reveal.fee,
    "reveal",
  )?;
  check_reveal(plan, &reveal)?;
  Ok(SignedInscribe {
    commit: signed(&commit),
    reveal: signed(&reveal),
  })
}

// What ord will read from the signed reveal, compared field by field with what the plan meant to write
fn check_reveal(plan: &InscribePlan, reveal: &Transaction) -> Result<()> {
  let mut problems = Vec::new();
  let found = parse_reveal(reveal);
  let k = plan.parents.len();
  if found.len() != plan.inscriptions.len() {
    problems.push(format!(
      "found {} envelopes, planned {}",
      found.len(),
      plan.inscriptions.len()
    ));
  }
  let bytes = |s: &Option<String>| s.as_ref().map(|s| s.as_bytes().to_vec());
  for (n, (want, got)) in plan.inscriptions.iter().zip(&found).enumerate() {
    let at = format!("inscription {n}");
    let e = &want.envelope;
    if got.id != want.id {
      problems.push(format!("{at}: id {} ≠ {}", got.id, want.id));
    }
    if got.input != k {
      problems.push(format!(
        "{at}: in input {}, not the commit input {k}",
        got.input
      ));
    }
    for (field, got, want) in [
      ("contentType", &got.content_type, bytes(&e.content_type)),
      (
        "contentEncoding",
        &got.content_encoding,
        bytes(&e.content_encoding),
      ),
      ("metaprotocol", &got.metaprotocol, bytes(&e.metaprotocol)),
      (
        "propertyEncoding",
        &got.property_encoding,
        bytes(&e.property_encoding),
      ),
      ("metadata", &got.metadata, e.metadata.clone()),
      ("rune", &got.rune, e.rune.clone()),
      ("properties", &got.properties, e.properties.clone()),
      ("body", &got.body, Some(e.body.clone())),
    ] {
      if *got != want {
        problems.push(format!("{at}: {field} differs"));
      }
    }
    if got.delegate != e.delegate {
      problems.push(format!("{at}: delegate differs"));
    }
    if got.pointer != e.pointer {
      problems.push(format!("{at}: pointer {:?} ≠ {:?}", got.pointer, e.pointer));
    }
    if got.parents != e.parents {
      problems.push(format!("{at}: parents differ"));
    }
    for (flag, set) in [
      ("pushnum", got.pushnum),
      ("stutter", got.stutter),
      ("incompleteField", got.incomplete_field),
      ("unrecognizedEvenField", got.unrecognized_even_field),
    ] {
      if set {
        problems.push(format!("{at}: {flag}"));
      }
    }
  }
  if !problems.is_empty() {
    return Err(Error::bug(format!(
      "the signed reveal doesn't match the plan: {}",
      problems.join("; ")
    )));
  }
  Ok(())
}
