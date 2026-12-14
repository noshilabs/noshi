// Etching a rune, as ord's `wallet batch` etches one (the fork's src/wallet/batch/plan.rs, and the checks of
// src/subcommand/wallet/batch_command.rs), with ord's own `ordinals` crate for the rune, its commitment and the
// runestone, so what this wallet etches is what ord indexes.
//
//   commit   inputs: funding coins (largest first)        outputs: 0 the commit output, 1 change (unless dust),
//                                                                  then the tip (only with one)
//   reveal   inputs: each parent's output…, the commit      outputs: each parent back to its address…,
//                    output last, its sequence a relative           then the etching's inscription, with its postage,
//                    lock of 5 blocks (BIP68)                       the premined runes, with their postage (only
//                                                                     with a premine),
//                                                                  then the runestone (OP_RETURN OP_13 …)
//
// The commitment: ord etches a named rune only from a reveal that spends a taproot output, mined at least six blocks
// before (Runestone::COMMIT_CONFIRMATIONS, counting the reveal's own block), whose script holds the rune's commitment
// as a push (rune_updater.rs, tx_commits_to_rune). ord writes it as tag 13 of the first inscription's envelope, and so
// does this wallet. So the commit goes out first, and its reveal, signed at the same time, is held in the journal
// until the commit is five blocks deep (ord's check_maturity: confirmations + 1 >= 6), then sent (Ni::advance). The
// reveal's sequence says the same to every node: it can't be mined sooner. Until it is sent, the rune's name is
// nowhere on the chain, which is what the commitment is for: nobody can see the name and etch it first.
//
// The checks are ord's, made before paying for anything: the name is a rune's (A to Z, spacers between letters) and
// not a reserved one, long enough for the block the reveal can land in (Rune::minimum_at_height at the tip plus six),
// not etched already and not being etched by this wallet; a divisibility up to 38; a supply (the premine plus cap ×
// amount) above zero that fits; open mints whose heights start and end after that block; and a runestone within
// ord's 83 bytes. One difference: with no premine ord leaves the runestone's pointer out, and here it points at the
// inscription's output, so check_tx (runes.rs) sees where any runes would go, as it does for every runestone signed.
//
// Parents, as ord's batch file has them (`parents`): the etching's inscription is a child of inscriptions this wallet
// holds. Each is spent in the reveal and comes straight back, before the inscription's own output, so the runestone's
// pointer counts past them, as ord's does (the premine's output is wherever the outputs have reached). Only the
// commit input carries the relative lock and the commitment; ord looks for it in every input's tapscript.
//
// Giving one up, as ord does with a pending etching (`ord wallet pending`, then `resume`, which clears an etching
// whose commit was spent some other way): while the commit matures, its output can be swept back to the wallet by
// the recovery leaf (Ni::plan_abandon_etch), which spends it so the held reveal never can. Nothing of the rune went
// on the chain, so the name stays free. A parent the reveal spends is held for it: no other plan may move it while
// the commit matures (Ni::kept_for_etching).

use {
  crate::{
    envelope::parse_reveal,
    error::{Error, Result},
    journal::{self, COMMITTED, Entry},
    network::Network,
    ni::Ni,
    plan::OpState,
    runes::{format_amount, parse_amount},
    tx::tx_out,
  },
  bitcoin::{ScriptBuf, Sequence, Transaction},
  ordinals::{Artifact, Etching, Height, Rune, Runestone, SpacedRune, Terms},
  serde::Serialize,
  serde_json::Value,
};

/// ord's MAX_STANDARD_OP_RETURN_SIZE: the most a runestone's script may take.
pub const MAX_RUNESTONE: usize = 83;
/// The reveal's output that holds the etching's inscription, after one output per parent.
pub const INSCRIPTION_OUTPUT: u32 = 0;
/// The reveal's output that holds the premined runes, when there is a premine, after one output per parent.
pub const PREMINE_OUTPUT: u32 = 1;
/// How deep the commit must be before its reveal is sent: the reveal's block makes it Runestone::COMMIT_CONFIRMATIONS.
pub const MATURE: u32 = Runestone::COMMIT_CONFIRMATIONS as u32 - 1;

/// The journal entry's field naming the rune an etching etches.
pub const RUNE: &str = "rune";
/// The journal's mark on an etching whose reveal can't count any more (its rune etched by someone else first, or a
/// parent it spends moved away), so `wallet recover` may sweep its commit.
pub const ABANDONED: &str = "abandoned";

/// A rune to etch, as `noshi rune etch` and plan_rune_etch take it. Amounts are in the rune's own units ("12.5").
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EtchRequest {
  /// its name, with spacers (• or .) between letters where it wants them: NOSHI•PLAYGROUND•RUNE
  pub rune: String,
  /// one character shown after amounts (ord shows ¤ for a rune without one)
  pub symbol: Option<char>,
  /// decimals, 0 to 38
  pub divisibility: u8,
  /// what the etcher gets at once, at this wallet's inscription address
  pub premine: Option<String>,
  /// the open mint, if anyone may mint it
  pub terms: Option<EtchTerms>,
  /// takes part in future runestone upgrades (ord's turbo)
  pub turbo: bool,
  /// the inscription the etching rides on; its name as plain text when None
  pub file: Option<EtchFile>,
  /// inscriptions this wallet holds that the etching's inscription is a child of (ord's batch `parents`): each is
  /// spent in the reveal and comes straight back
  pub parents: Vec<String>,
}

/// An open mint: `cap` mints of `amount` each, between the heights or block offsets given (both ends left out: no
/// limit in time).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EtchTerms {
  pub amount: String,
  pub cap: u128,
  /// from block, to block (the end not included)
  pub height: (Option<u64>, Option<u64>),
  /// blocks after the etching: from, to (the end not included)
  pub offset: (Option<u64>, Option<u64>),
}

/// The etching's inscription.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct EtchFile {
  /// a file name, for its content type and the summary
  pub name: Option<String>,
  pub body: Vec<u8>,
  pub content_type: Option<String>,
}

/// An etching worked out and checked: the rune, its runestone and what it makes.
#[derive(Clone, Debug, PartialEq)]
pub struct Etched {
  pub spaced: SpacedRune,
  /// the runestone's etching, and where it points the runes
  pub etching: Etching,
  pub pointer: u32,
  /// the runestone's script (OP_RETURN OP_13 …)
  pub script: ScriptBuf,
  /// in the rune's smallest unit
  pub premine: u128,
  pub supply: u128,
  /// each mint's amount, in the smallest unit
  pub amount: Option<u128>,
  /// the first block the reveal can be in: the tip plus six, as ord's batch counts it
  pub reveal_height: u32,
}

impl Etched {
  /// The runestone the reveal carries: the etching, no edicts, no mint.
  pub fn runestone(&self) -> Runestone {
    Runestone {
      edicts: Vec::new(),
      etching: Some(self.etching),
      mint: None,
      pointer: Some(self.pointer),
    }
  }

  /// The commitment the reveal's first envelope carries (tag 13).
  pub fn commitment(&self) -> Vec<u8> {
    self.spaced.rune.commitment()
  }
}

/// The chain ordinals' rules are for: the playground is a regtest chain.
pub fn chain(network: Network) -> bitcoin::Network {
  match network {
    Network::Mainnet => bitcoin::Network::Bitcoin,
    Network::Testnet => bitcoin::Network::Testnet,
    Network::Regtest | Network::Playground => bitcoin::Network::Regtest,
  }
}

/// A rune's name as people write it, spacers and all, read as ord reads it.
pub fn spaced_rune(text: &str) -> Result<SpacedRune> {
  let text = text.trim();
  text.parse::<SpacedRune>().map_err(|err| {
    Error::invalid(format!(
      "\"{text}\" is not a rune's name ({err}): capital letters A to Z, with • or . between letters where you want \
       spacers, like NOSHI•PLAYGROUND•RUNE"
    ))
  })
}

/// An amount that may be nothing ("0" or none), in the smallest unit.
fn amount_or_none(text: Option<&str>, divisibility: u8, rune: &str) -> Result<u128> {
  match text.map(str::trim) {
    None | Some("") => Ok(0),
    Some(text) if text.bytes().all(|b| b == b'0' || b == b'.') && text.contains('0') => Ok(0),
    Some(text) => parse_amount(text, divisibility, rune),
  }
}

/// The relative lock on the reveal's commit input: it can be mined once the commit is five blocks deep, as ord's.
pub fn reveal_sequence() -> Sequence {
  Sequence::from_height(Runestone::COMMIT_CONFIRMATIONS - 1)
}

/// Works out an etching and checks it as ord's batch does, at `tip` on `network`.
pub fn etching(request: &EtchRequest, network: Network, tip: u32) -> Result<Etched> {
  let spaced = spaced_rune(&request.rune)?;
  let name = spaced.to_string();
  if spaced.rune.is_reserved() {
    return Err(Error::invalid(format!(
      "{name} is a reserved rune: those are given to etchings without a name, never chosen"
    )));
  }
  if request.divisibility > Etching::MAX_DIVISIBILITY {
    return Err(Error::invalid(format!(
      "A rune has 0 to {} decimals, not {}",
      Etching::MAX_DIVISIBILITY,
      request.divisibility
    )));
  }
  if let Some(symbol) = request.symbol
    && symbol.is_control()
  {
    return Err(Error::invalid("A rune's symbol is a character you can see"));
  }
  let divisibility = request.divisibility;
  let premine = amount_or_none(request.premine.as_deref(), divisibility, &name)?;
  let reveal_height = tip + u32::from(Runestone::COMMIT_CONFIRMATIONS);
  let first = Rune::first_rune_height(chain(network));
  if reveal_height < first {
    return Err(Error::invalid(format!(
      "Runes start at block {first} on {network}; the reveal would land at {reveal_height} at the earliest"
    )));
  }

  let (terms, amount, mintable) = match &request.terms {
    None => (None, None, 0),
    Some(terms) => {
      let amount = parse_amount(&terms.amount, divisibility, &name)?;
      if terms.cap == 0 {
        return Err(Error::invalid(
          "An open mint needs a cap of at least one mint",
        ));
      }
      let mintable = terms.cap.checked_mul(amount).ok_or_else(|| {
        Error::invalid("The cap times the amount per mint is more than a rune can have")
      })?;
      let later = |what: &str, height: Option<u64>| -> Result<()> {
        match height {
          Some(height) if height <= u64::from(reveal_height) => Err(Error::invalid(format!(
            "The mint's {what} height must be after block {reveal_height}, where the etching can land at the \
             earliest, not {height}"
          ))),
          _ => Ok(()),
        }
      };
      later("start", terms.height.0)?;
      later("end", terms.height.1)?;
      for (what, (start, end)) in [("height", terms.height), ("offset", terms.offset)] {
        if let (Some(start), Some(end)) = (start, end)
          && end <= start
        {
          return Err(Error::invalid(format!(
            "The mint's {what} ends at {end}, which isn't after its start, {start}"
          )));
        }
      }
      (
        Some(Terms {
          amount: Some(amount),
          cap: Some(terms.cap),
          height: terms.height,
          offset: terms.offset,
        }),
        Some(amount),
        mintable,
      )
    }
  };
  let supply = premine
    .checked_add(mintable)
    .ok_or_else(|| Error::invalid("The premine and the mints are more than a rune can have"))?;
  if supply == 0 {
    return Err(Error::invalid(
      "A rune needs a supply: a premine, an open mint (--amount and --cap), or both",
    ));
  }
  let minimum = Rune::minimum_at_height(chain(network), Height(reveal_height));
  if spaced.rune < minimum {
    return Err(Error::invalid(format!(
      "{name} is too short for block {reveal_height}: names are unlocked over time, and the shortest one open then \
       is like {minimum} ({} letters); pick a longer name",
      minimum.to_string().len()
    )));
  }

  let mut etched = Etched {
    spaced,
    etching: Etching {
      divisibility: (divisibility > 0).then_some(divisibility),
      premine: (premine > 0).then_some(premine),
      rune: Some(spaced.rune),
      spacers: (spaced.spacers > 0).then_some(spaced.spacers),
      symbol: request.symbol,
      terms,
      turbo: request.turbo,
    },
    // past the parents' outputs, which come first and go straight back
    pointer: u32::try_from(request.parents.len()).unwrap_or(u32::MAX)
      + if premine > 0 {
        PREMINE_OUTPUT
      } else {
        INSCRIPTION_OUTPUT
      },
    script: ScriptBuf::new(),
    premine,
    supply,
    amount,
    reveal_height,
  };
  let script = etched.runestone().encipher();
  if script.len() > MAX_RUNESTONE {
    return Err(Error::invalid(format!(
      "The runestone would be {} bytes, more than the {MAX_RUNESTONE} a node relays: a shorter name, symbol or \
       fewer terms",
      script.len()
    )));
  }
  etched.script = script;
  Ok(etched)
}

/// The etching a reveal makes, read back with ord's decipher: its rune, spaced. None when it etches nothing.
pub fn etched_by(reveal: &Transaction) -> Option<SpacedRune> {
  match Runestone::decipher(reveal)? {
    Artifact::Runestone(Runestone {
      etching: Some(Etching {
        rune: Some(rune),
        spacers,
        ..
      }),
      ..
    }) => Some(SpacedRune::new(rune, spacers.unwrap_or_default())),
    _ => None,
  }
}

/// Whether a reveal holds exactly the runestone that was planned: ord's own check before it signs.
pub fn check_runestone(reveal: &Transaction, etched: &Etched) -> Result<()> {
  if Runestone::decipher(reveal) != Some(Artifact::Runestone(etched.runestone())) {
    return Err(Error::bug(
      "the reveal's runestone isn't the one planned: nothing is signed",
    ));
  }
  Ok(())
}

/// Whether a journal entry is an etching whose commit is maturing: its reveal is held for advance, and nothing sweeps
/// or sends it before.
pub fn is_maturing(entry: &Entry) -> bool {
  entry.kind == "etch"
    && entry.state == COMMITTED
    && entry.extra.get(ABANDONED).and_then(Value::as_bool) != Some(true)
}

/// The runestone's output: an OP_RETURN that keeps nothing.
pub fn runestone_output(etched: &Etched) -> bitcoin::TxOut {
  tx_out(&etched.script, 0)
}

/// The coins an etching's held reveal spends besides its commit output: its parents' (`<txid>:<vout>`).
pub fn parent_coins(entry: &Entry) -> Vec<String> {
  let Some(reveal) = entry
    .hex
    .reveal
    .as_deref()
    .and_then(|hex| bitcoin::consensus::encode::deserialize_hex::<Transaction>(hex).ok())
  else {
    return Vec::new();
  };
  let commit = entry
    .commit
    .as_ref()
    .map(|commit| format!("{}:{}", commit.txid, commit.vout));
  reveal
    .input
    .iter()
    .map(|input| input.previous_output.to_string())
    .filter(|outpoint| Some(outpoint) != commit.as_ref())
    .collect()
}

/// When an open mint is open, in words: its heights and its offsets after the etching, or always.
pub fn mint_window(
  height: (Option<u64>, Option<u64>),
  offset: (Option<u64>, Option<u64>),
) -> String {
  let mut when = Vec::new();
  match height {
    (Some(start), Some(end)) => when.push(format!("from block {start} to {end}")),
    (Some(start), None) => when.push(format!("from block {start}")),
    (None, Some(end)) => when.push(format!("until block {end}")),
    (None, None) => {}
  }
  match offset {
    (Some(start), Some(end)) => when.push(format!("{start} to {end} blocks after the etching")),
    (Some(start), None) => when.push(format!("{start} blocks after the etching on")),
    (None, Some(end)) => when.push(format!("until {end} blocks after the etching")),
    (None, None) => {}
  }
  if when.is_empty() {
    "once it is etched, with no end".into()
  } else {
    when.join(" and ")
  }
}

/// An etching of this wallet's, as its journal keeps it: the rune, what its reveal inscribes and says, and where it
/// stands. What `noshi rune pending` lists (ord's `wallet pending`) and the terminal app's Runes screen shows.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EtchingRecord {
  /// its operation's id (the commit's txid): what `noshi activity resume` and `abandon` take
  pub id: String,
  pub rune: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub symbol: Option<char>,
  pub divisibility: u8,
  /// in the rune's own units; "0" without one
  pub premine: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub mint: Option<MintTerms>,
  pub turbo: bool,
  /// the inscription it rides on: its content type and size
  pub content_type: String,
  pub bytes: usize,
  pub parents: Vec<String>,
  pub commit: String,
  pub reveal: String,
  pub state: OpState,
  /// its commit is maturing and its reveal held: it can still be given up
  pub waiting: bool,
  /// how deep its commit is while it waits (0: in the mempool)
  #[serde(skip_serializing_if = "Option::is_none")]
  pub depth: Option<u32>,
  /// the block at which its commit is deep enough: the reveal goes out then, to be mined in the next
  #[serde(skip_serializing_if = "Option::is_none")]
  pub mature_at: Option<u32>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub error: Option<String>,
  pub created_at: String,
}

/// An etching's open mint, as its runestone says it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MintTerms {
  /// what each mint gets, in the rune's own units
  pub amount: String,
  pub cap: u128,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub start_height: Option<u64>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub end_height: Option<u64>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub start_offset: Option<u64>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub end_offset: Option<u64>,
}

impl MintTerms {
  /// When it is open, in words (mint_window).
  pub fn window(&self) -> String {
    mint_window(
      (self.start_height, self.end_height),
      (self.start_offset, self.end_offset),
    )
  }
}

/// What an etching's signed reveal says: the runestone's etching and the inscription's first envelope.
fn read_reveal(entry: &Entry) -> Option<(SpacedRune, Etching, String, usize, Vec<String>)> {
  let reveal =
    bitcoin::consensus::encode::deserialize_hex::<Transaction>(entry.hex.reveal.as_deref()?)
      .ok()?;
  let Artifact::Runestone(Runestone {
    etching: Some(etching),
    ..
  }) = Runestone::decipher(&reveal)?
  else {
    return None;
  };
  let spaced = SpacedRune::new(etching.rune?, etching.spacers.unwrap_or_default());
  let envelope = parse_reveal(&reveal).into_iter().next()?;
  let content_type = envelope
    .content_type
    .as_deref()
    .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
    .unwrap_or_default();
  let bytes = envelope.body.as_ref().map_or(0, Vec::len);
  Some((spaced, etching, content_type, bytes, envelope.parents))
}

impl Ni {
  /// Every etching of this wallet's on its network, the newest first, from the journal: what each reveal etches and
  /// inscribes, and for one still waiting, how deep its commit is and when its reveal goes (asked of the chain).
  pub async fn etchings(&self) -> Result<Vec<EtchingRecord>> {
    let network = self.network().as_str();
    let mut out = Vec::new();
    for entry in journal::entries(self.store())?.into_iter().rev() {
      if entry.network != network || entry.kind != "etch" {
        continue;
      }
      let (Some(commit), Some(reveal)) = (&entry.commit, &entry.reveal) else {
        continue;
      };
      let Some((spaced, etching, content_type, bytes, parents)) = read_reveal(&entry) else {
        continue;
      };
      let id = entry.operation().unwrap_or(&entry.id).to_string();
      let operation = self.operation(&id)?;
      let divisibility = etching.divisibility.unwrap_or_default();
      let waiting = is_maturing(&entry);
      let (mut depth, mut mature_at) = (None, None);
      if waiting
        && let Some(status) = self
          .chain()
          .commit_status(&commit.txid.to_string(), commit.vout)
          .await?
      {
        depth = Some(
          status
            .height
            .map_or(0, |height| (status.tip + 1).saturating_sub(height)),
        );
        mature_at = status.height.map(|height| height + MATURE - 1);
      }
      out.push(EtchingRecord {
        id,
        rune: spaced.to_string(),
        symbol: etching.symbol,
        divisibility,
        premine: format_amount(etching.premine.unwrap_or_default(), divisibility),
        mint: etching.terms.map(|terms| MintTerms {
          amount: format_amount(terms.amount.unwrap_or_default(), divisibility),
          cap: terms.cap.unwrap_or_default(),
          start_height: terms.height.0,
          end_height: terms.height.1,
          start_offset: terms.offset.0,
          end_offset: terms.offset.1,
        }),
        turbo: etching.turbo,
        content_type,
        bytes,
        parents,
        commit: commit.txid.to_string(),
        reveal: reveal.txid.clone(),
        state: operation.as_ref().map_or(OpState::Committed, |o| o.state),
        waiting,
        depth,
        mature_at,
        error: operation.as_ref().and_then(|o| o.error.clone()),
        created_at: operation.map_or_else(|| entry.created.clone(), |o| o.created_at),
      });
    }
    Ok(out)
  }
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::{runes::check_tx, tx::unsigned},
    bitcoin::{OutPoint, opcodes, script::Builder},
  };

  fn request(rune: &str) -> EtchRequest {
    EtchRequest {
      rune: rune.into(),
      symbol: Some('⧉'),
      divisibility: 2,
      premine: Some("1000".into()),
      terms: Some(EtchTerms {
        amount: "10".into(),
        cap: 500,
        ..EtchTerms::default()
      }),
      turbo: true,
      file: None,
      parents: Vec::new(),
    }
  }

  fn coin() -> bitcoin::TxOut {
    let script = Builder::new()
      .push_opcode(opcodes::all::OP_PUSHNUM_1)
      .push_slice([7; 32])
      .into_script();
    tx_out(&script, 10_000)
  }

  #[test]
  fn an_etching_ord_reads_back() {
    let etched = etching(
      &request("NOSHI•PLAYGROUND•RUNE"),
      Network::Playground,
      115_000,
    )
    .unwrap();
    assert_eq!(etched.spaced.to_string(), "NOSHI•PLAYGROUND•RUNE");
    assert_eq!((etched.premine, etched.amount), (100_000, Some(1_000)));
    assert_eq!(etched.supply, 100_000 + 500 * 1_000);
    assert_eq!(etched.reveal_height, 115_006);
    // the commitment is the rune's number, little-endian, without its trailing zeros (ord's Rune::commitment)
    let n = etched.spaced.rune.n();
    let mut bytes = n.to_le_bytes().to_vec();
    while bytes.last() == Some(&0) {
      bytes.pop();
    }
    assert_eq!(etched.commitment(), bytes);
    // the reveal: the inscription, the premine, the runestone; deciphered by ord's code as what was planned
    let reveal = unsigned(
      &[OutPoint::null()],
      vec![coin(), coin(), runestone_output(&etched)],
    );
    check_runestone(&reveal, &etched).unwrap();
    check_tx(&reveal).unwrap();
    assert_eq!(etched_by(&reveal), Some(etched.spaced));
    let Some(Artifact::Runestone(read)) = Runestone::decipher(&reveal) else {
      panic!("a runestone")
    };
    let read_etching = read.etching.unwrap();
    assert_eq!(read_etching.symbol, Some('⧉'));
    assert_eq!(read_etching.divisibility, Some(2));
    assert_eq!(read_etching.premine, Some(100_000));
    assert!(read_etching.turbo);
    assert_eq!(read_etching.terms.unwrap().cap, Some(500));
    assert_eq!(read.pointer, Some(PREMINE_OUTPUT));
    assert!(etched.script.len() <= MAX_RUNESTONE);
    // without a premine, the pointer is the inscription's output: still nothing burned
    let mut none = request("NOSHI•PLAYGROUND•RUNE");
    none.premine = None;
    let etched = etching(&none, Network::Playground, 115_000).unwrap();
    assert_eq!(etched.pointer, INSCRIPTION_OUTPUT);
    let reveal = unsigned(&[OutPoint::null()], vec![coin(), runestone_output(&etched)]);
    check_tx(&reveal).unwrap();
    // with a parent, its output comes first and goes straight back: the pointer counts past it, as ord's does
    let mut child = request("NOSHI•PLAYGROUND•RUNE");
    child.parents = vec![format!("{}i0", "ab".repeat(32))];
    assert_eq!(
      etching(&child, Network::Playground, 115_000)
        .unwrap()
        .pointer,
      1 + PREMINE_OUTPUT
    );
    child.premine = None;
    let etched = etching(&child, Network::Playground, 115_000).unwrap();
    assert_eq!(etched.pointer, 1 + INSCRIPTION_OUTPUT);
    let reveal = unsigned(
      &[OutPoint::null(), OutPoint::null()],
      vec![coin(), coin(), runestone_output(&etched)],
    );
    check_tx(&reveal).unwrap();
    // a reveal of something else etches nothing
    assert_eq!(
      etched_by(&unsigned(&[OutPoint::null()], vec![coin()])),
      None
    );
    assert_eq!(reveal_sequence(), Sequence(5));
  }

  #[test]
  fn ords_checks_before_paying() {
    let refused = |request: EtchRequest, tip: u32, why: &str| {
      let error = etching(&request, Network::Playground, tip)
        .unwrap_err()
        .to_string();
      assert!(error.contains(why), "{error}");
    };
    refused(request("noshi"), 115_000, "is not a rune's name");
    refused(request("•NOSHI"), 115_000, "leading spacer");
    refused(request("NO••SHI"), 115_000, "is not a rune's name");
    // short names unlock over time: on the playground's regtest chain, at its height, five letters are too few
    refused(request("NOSHI"), 115_000, "is too short for block 115006");
    let reserved = Rune::reserved(1, 0).to_string();
    refused(request(&reserved), 115_000, "is a reserved rune");
    let mut many = request("NOSHI•PLAYGROUND•RUNE");
    many.divisibility = 39;
    refused(many, 115_000, "0 to 38 decimals");
    let mut nothing = request("NOSHI•PLAYGROUND•RUNE");
    nothing.premine = Some("0".into());
    nothing.terms = None;
    refused(nothing, 115_000, "needs a supply");
    let mut capless = request("NOSHI•PLAYGROUND•RUNE");
    capless.terms.as_mut().unwrap().cap = 0;
    refused(capless, 115_000, "a cap of at least one");
    let mut early = request("NOSHI•PLAYGROUND•RUNE");
    early.terms.as_mut().unwrap().height = (Some(115_006), None);
    refused(early, 115_000, "start height must be after block 115006");
    let mut backwards = request("NOSHI•PLAYGROUND•RUNE");
    backwards.terms.as_mut().unwrap().offset = (Some(10), Some(10));
    refused(backwards, 115_000, "offset ends at 10");
    let mut fine = request("NOSHI•PLAYGROUND•RUNE");
    fine.terms.as_mut().unwrap().height = (Some(115_007), Some(116_000));
    etching(&fine, Network::Playground, 115_000).unwrap();
    let mut decimals = request("NOSHI•PLAYGROUND•RUNE");
    decimals.premine = Some("1.234".into());
    refused(decimals, 115_000, "has 2 decimals");
    // mainnet's runes start at 2,675,600
    let error = etching(
      &request("NOSHI•PLAYGROUND•RUNE"),
      Network::Mainnet,
      2_000_000,
    )
    .unwrap_err()
    .to_string();
    assert!(error.contains("Runes start at block 2675600"), "{error}");
    // a runestone past 83 bytes: every term at its largest
    let mut huge = request("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    huge.divisibility = 38;
    huge.premine = Some("1".into());
    huge.terms = Some(EtchTerms {
      amount: "1".into(),
      cap: u128::MAX / 10u128.pow(38) / 2,
      height: (Some(u64::MAX - 1), Some(u64::MAX)),
      offset: (Some(u64::MAX - 1), Some(u64::MAX)),
    });
    refused(huge, 115_000, "more than the 83 a node relays");
  }
}
