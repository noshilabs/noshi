// ord inscription envelopes: built byte for byte as ni-wallet builds them (micro-ordinals over btc-signer), and parsed
// back the way ord does, so a signed reveal is checked against its plan before anything is sent.
//
// Envelope (ord 0.29.1, src/inscriptions/inscription.rs):
//   OP_FALSE OP_IF "ord" (tag value)* OP_0 body-chunks OP_ENDIF       every push ≤ 520 bytes
// Tags in the order ni-wallet writes them: 1 content type, 9 content encoding, 7 metaprotocol, 3 parent (one per
// parent), 11 delegate, then 2 pointer, 5 metadata and 17 properties (both CBOR, the tag repeated for every 520-byte
// chunk), 19 property encoding. An etching's inscription also carries 13, the rune's commitment, between metadata and
// properties, where ord's batch puts it (etch.rs). Pushes are minimal data pushes, never OP_1…OP_16, so ord sees no pushnum.

use {
  crate::error::{Error, Result},
  bitcoin::{
    Script, ScriptBuf, Transaction, Txid, hashes::Hash, key::XOnlyPublicKey, script::Instruction,
  },
  ni_protocol::is_inscription_id,
};

const MAX_PUSH: usize = 520;

const CONTENT_TYPE: u8 = 1;
const POINTER: u8 = 2;
const PARENT: u8 = 3;
const METADATA: u8 = 5;
const METAPROTOCOL: u8 = 7;
const CONTENT_ENCODING: u8 = 9;
const DELEGATE: u8 = 11;
const RUNE: u8 = 13;
const PROPERTIES: u8 = 17;
const PROPERTY_ENCODING: u8 = 19;

const OP_0: u8 = 0x00;
const OP_PUSHDATA1: u8 = 0x4c;
const OP_PUSHDATA2: u8 = 0x4d;
const OP_PUSHDATA4: u8 = 0x4e;
const OP_1NEGATE: u8 = 0x4f;
const OP_IF: u8 = 0x63;
const OP_ENDIF: u8 = 0x68;
const OP_CHECKSIG: u8 = 0xac;

/// One inscription, as its envelope carries it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Envelope {
  pub content_type: Option<String>,
  pub content_encoding: Option<String>,
  pub metaprotocol: Option<String>,
  pub parents: Vec<String>,
  pub delegate: Option<String>,
  /// the sat it goes to, counted from the reveal's first input; None for the commit input's first sat
  pub pointer: Option<u64>,
  /// CBOR, as is
  pub metadata: Option<Vec<u8>>,
  /// an etching's commitment to its rune (ordinals' Rune::commitment), which the reveal must carry for ord to etch it
  pub rune: Option<Vec<u8>>,
  /// tag-17 bytes, as is
  pub properties: Option<Vec<u8>>,
  pub property_encoding: Option<String>,
  pub body: Vec<u8>,
}

/// Little-endian bytes with the trailing zero bytes stripped (0 → empty), as ord writes pointers and id indices.
fn le_trimmed(mut n: u64) -> Vec<u8> {
  let mut out = Vec::new();
  while n > 0 {
    out.push((n & 0xff) as u8);
    n >>= 8;
  }
  out
}

/// An inscription id as ord writes it in a tag: the txid's 32 bytes in internal order, then the index trimmed.
pub fn id_bytes(id: &str) -> Result<Vec<u8>> {
  if !is_inscription_id(id) {
    return Err(Error::invalid(format!("Invalid inscription id: {id}")));
  }
  let txid = id[..64]
    .parse::<Txid>()
    .map_err(|_| Error::invalid(format!("Invalid inscription id: {id}")))?;
  let index = id[65..]
    .parse::<u32>()
    .expect("checked by is_inscription_id");
  let mut out = txid.to_byte_array().to_vec();
  out.extend(le_trimmed(index.into()));
  Ok(out)
}

/// Reads an id as ord's InscriptionId::from_value does: 32 to 36 bytes, and a trailing zero byte only in the fixed
/// four-byte index form.
fn id_from_bytes(bytes: &[u8]) -> Option<String> {
  if !(32..=36).contains(&bytes.len()) {
    return None;
  }
  let tail = &bytes[32..];
  if !tail.is_empty() && tail.len() != 4 && tail.last() == Some(&0) {
    return None;
  }
  let index = tail.iter().rev().fold(0u64, |n, b| n * 256 + u64::from(*b));
  let txid = Txid::from_slice(&bytes[..32]).ok()?;
  Some(format!("{txid}i{index}"))
}

fn push(script: &mut Vec<u8>, data: &[u8]) {
  let len = data.len();
  if len < usize::from(OP_PUSHDATA1) {
    script.push(len as u8);
  } else if len <= 0xff {
    script.extend([OP_PUSHDATA1, len as u8]);
  } else if len <= 0xffff {
    script.push(OP_PUSHDATA2);
    script.extend((len as u16).to_le_bytes());
  } else {
    script.push(OP_PUSHDATA4);
    script.extend((len as u32).to_le_bytes());
  }
  script.extend_from_slice(data);
}

fn text<'a>(value: &'a Option<String>, what: &str) -> Result<Option<&'a [u8]>> {
  let Some(value) = value else {
    return Ok(None);
  };
  if value.is_empty() {
    return Err(Error::invalid(format!("{what} must be a non-empty string")));
  }
  if value.len() > MAX_PUSH {
    return Err(Error::invalid(format!(
      "{what} is longer than {MAX_PUSH} bytes"
    )));
  }
  Ok(Some(value.as_bytes()))
}

impl Envelope {
  /// The tags, checked as ni-wallet's toTags checks them, in its order.
  fn tags(&self) -> Result<Vec<(u8, Vec<u8>)>> {
    let mut tags = Vec::new();
    for (tag, value, what) in [
      (CONTENT_TYPE, &self.content_type, "Content type"),
      (CONTENT_ENCODING, &self.content_encoding, "Content encoding"),
      (METAPROTOCOL, &self.metaprotocol, "Metaprotocol"),
    ] {
      if let Some(bytes) = text(value, what)? {
        tags.push((tag, bytes.to_vec()));
      }
    }
    for (i, parent) in self.parents.iter().enumerate() {
      if self.parents[..i].contains(parent) {
        return Err(Error::invalid("A parent is listed twice"));
      }
      let bytes =
        id_bytes(parent).map_err(|_| Error::invalid(format!("Invalid parent id: {parent}")))?;
      tags.push((PARENT, bytes));
    }
    if let Some(delegate) = &self.delegate {
      let bytes = id_bytes(delegate)
        .map_err(|_| Error::invalid(format!("Invalid delegate id: {delegate}")))?;
      tags.push((DELEGATE, bytes));
    }
    if let Some(pointer) = self.pointer {
      // ord writes pointer 0 as an empty value
      tags.push((POINTER, le_trimmed(pointer)));
    }
    for chunk in self.metadata.iter().flat_map(|m| m.chunks(MAX_PUSH)) {
      tags.push((METADATA, chunk.to_vec()));
    }
    if let Some(rune) = &self.rune {
      // at most 16 bytes (a u128, its trailing zeros dropped); ord writes it as one push, as here
      if rune.is_empty() || rune.len() > 16 {
        return Err(Error::invalid("A rune's commitment is 1 to 16 bytes"));
      }
      tags.push((RUNE, rune.clone()));
    }
    let properties = self.properties.as_ref().filter(|p| !p.is_empty());
    for chunk in properties.iter().flat_map(|p| p.chunks(MAX_PUSH)) {
      tags.push((PROPERTIES, chunk.to_vec()));
    }
    if self.property_encoding.is_some() {
      if properties.is_none() {
        return Err(Error::invalid("propertyEncoding needs properties"));
      }
      if let Some(bytes) = text(&self.property_encoding, "Property encoding")? {
        tags.push((PROPERTY_ENCODING, bytes.to_vec()));
      }
    }
    Ok(tags)
  }
}

/// The reveal tapscript: `<x-only key> OP_CHECKSIG`, then one envelope per inscription. An inscription without a
/// body still gets the body tag, so ord reads an empty body rather than none.
pub fn reveal_script(key: &XOnlyPublicKey, inscriptions: &[Envelope]) -> Result<ScriptBuf> {
  if inscriptions.is_empty() {
    return Err(Error::invalid("A reveal needs at least one inscription"));
  }
  let mut script = Vec::new();
  push(&mut script, &key.serialize());
  script.push(OP_CHECKSIG);
  for inscription in inscriptions {
    let tags = inscription.tags()?;
    script.extend([OP_0, OP_IF]);
    push(&mut script, b"ord");
    for (tag, value) in tags {
      push(&mut script, &[tag]);
      push(&mut script, &value);
    }
    script.push(OP_0);
    for chunk in inscription.body.chunks(MAX_PUSH) {
      push(&mut script, chunk);
    }
    script.push(OP_ENDIF);
  }
  Ok(ScriptBuf::from_bytes(script))
}

/// The recovery leaf: `<x-only key> OP_CHECKSIG`.
pub fn key_script(key: &XOnlyPublicKey) -> ScriptBuf {
  let mut script = Vec::new();
  push(&mut script, &key.serialize());
  script.push(OP_CHECKSIG);
  ScriptBuf::from_bytes(script)
}

// --- parsing (after ord's src/inscriptions/envelope.rs) ---

/// An envelope as ord reads it, with its id and the flags that would curse it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct ParsedEnvelope {
  pub id: String,
  pub input: usize,
  pub content_type: Option<Vec<u8>>,
  pub content_encoding: Option<Vec<u8>>,
  pub metaprotocol: Option<Vec<u8>>,
  pub parents: Vec<String>,
  pub delegate: Option<String>,
  pub pointer: Option<u64>,
  pub metadata: Option<Vec<u8>>,
  pub rune: Option<Vec<u8>>,
  pub properties: Option<Vec<u8>>,
  pub property_encoding: Option<Vec<u8>>,
  pub body: Option<Vec<u8>>,
  pub pushnum: bool,
  pub stutter: bool,
  pub duplicate_field: bool,
  pub incomplete_field: bool,
  pub unrecognized_even_field: bool,
}

enum Item<'a> {
  Push(&'a [u8]),
  Op(u8),
}

struct Raw {
  payload: Vec<Vec<u8>>,
  pushnum: bool,
  stutter: bool,
}

fn items(script: &Script) -> Option<Vec<Item<'_>>> {
  script
    .instructions()
    .map(|instruction| {
      Some(match instruction.ok()? {
        Instruction::PushBytes(bytes) => Item::Push(bytes.as_bytes()),
        Instruction::Op(op) => Item::Op(op.to_u8()),
      })
    })
    .collect()
}

fn raw_envelopes(script: &Script) -> Option<Vec<Raw>> {
  let items = items(script)?;
  let empty = |i: usize| matches!(items.get(i), Some(Item::Push(p)) if p.is_empty());
  let mut envelopes = Vec::new();
  let mut stuttered = false;
  let mut i = 0;
  while i < items.len() {
    if !empty(i) {
      i += 1;
      continue;
    }
    // OP_IF, then "ord", else maybe a stutter (another OP_FALSE right after)
    if !matches!(items.get(i + 1), Some(Item::Op(OP_IF))) {
      stuttered = empty(i + 1);
      i += 1;
      continue;
    }
    if !matches!(items.get(i + 2), Some(Item::Push(b"ord"))) {
      stuttered = empty(i + 2);
      i += 2;
      continue;
    }
    let mut payload = Vec::new();
    let mut pushnum = false;
    let mut done = false;
    let mut j = i + 3;
    while j < items.len() {
      match items[j] {
        // ord leaves its stutter flag alone after a complete envelope
        Item::Op(OP_ENDIF) => {
          envelopes.push(Raw {
            payload: std::mem::take(&mut payload),
            pushnum,
            stutter: stuttered,
          });
          done = true;
          break;
        }
        Item::Push(bytes) => payload.push(bytes.to_vec()),
        Item::Op(OP_1NEGATE) => {
          pushnum = true;
          payload.push(vec![0x81]);
        }
        Item::Op(op @ 0x51..=0x60) => {
          pushnum = true;
          payload.push(vec![op - 0x50]);
        }
        Item::Op(_) => break,
      }
      j += 1;
    }
    if !done {
      stuttered = false;
    }
    i = j + 1;
  }
  Some(envelopes)
}

fn parse_envelope(raw: Raw, id: String, input: usize) -> ParsedEnvelope {
  let payload = raw.payload;
  let body_at = payload
    .iter()
    .enumerate()
    .position(|(i, p)| i % 2 == 0 && p.is_empty());
  let fields_end = body_at.unwrap_or(payload.len());
  let mut fields: Vec<(Vec<u8>, Vec<Vec<u8>>)> = Vec::new();
  let mut incomplete_field = false;
  let mut i = 0;
  while i < fields_end {
    if i + 1 >= fields_end {
      incomplete_field = true;
      break;
    }
    match fields.iter_mut().find(|(tag, _)| *tag == payload[i]) {
      Some((_, values)) => values.push(payload[i + 1].clone()),
      None => fields.push((payload[i].clone(), vec![payload[i + 1].clone()])),
    }
    i += 2;
  }
  let duplicate_field = fields.iter().any(|(_, values)| values.len() > 1);
  // Tag::take: chunked tags join every value; the others take the first and leave the rest behind
  let mut take = |tag: u8, chunked: bool| -> Option<Vec<u8>> {
    let at = fields.iter().position(|(t, _)| *t == [tag])?;
    if chunked {
      return Some(fields.remove(at).1.concat());
    }
    let value = fields[at].1.remove(0);
    if fields[at].1.is_empty() {
      fields.remove(at);
    }
    Some(value)
  };
  let content_encoding = take(CONTENT_ENCODING, false);
  let content_type = take(CONTENT_TYPE, false);
  let delegate = take(DELEGATE, false);
  let metadata = take(METADATA, true);
  let metaprotocol = take(METAPROTOCOL, false);
  let mut parents = Vec::new();
  while let Some(parent) = take(PARENT, false) {
    parents.push(parent);
  }
  let pointer = take(POINTER, false);
  let properties = take(PROPERTIES, true);
  let property_encoding = take(PROPERTY_ENCODING, false);
  let rune = take(RUNE, false);
  let unrecognized_even_field = fields
    .iter()
    .any(|(tag, _)| tag.first().is_some_and(|t| t % 2 == 0));
  ParsedEnvelope {
    id,
    input,
    content_type,
    content_encoding,
    metaprotocol,
    // ord's parents() and delegate() drop values that aren't valid ids
    parents: parents.iter().filter_map(|p| id_from_bytes(p)).collect(),
    delegate: delegate.as_deref().and_then(id_from_bytes),
    pointer: pointer.and_then(|p| {
      if p.iter().skip(8).any(|b| *b != 0) {
        return None;
      }
      Some(
        p.iter()
          .take(8)
          .rev()
          .fold(0u64, |n, b| (n << 8) | u64::from(*b)),
      )
    }),
    metadata,
    rune,
    properties,
    property_encoding,
    body: body_at.map(|at| payload[at + 1..].concat()),
    pushnum: raw.pushnum,
    stutter: raw.stutter,
    duplicate_field,
    incomplete_field,
    unrecognized_even_field,
  }
}

/// Every inscription envelope in a transaction, in ord's order (input by input), each with the id ord gives it.
pub fn parse_reveal(tx: &Transaction) -> Vec<ParsedEnvelope> {
  let txid = tx.compute_txid();
  let mut out = Vec::new();
  for (input, txin) in tx.input.iter().enumerate() {
    let Some(leaf) = txin.witness.taproot_leaf_script() else {
      continue;
    };
    let script = leaf.script;
    // ord skips an input whose script doesn't parse
    let Some(envelopes) = raw_envelopes(script) else {
      continue;
    };
    for raw in envelopes {
      let id = format!("{txid}i{}", out.len());
      out.push(parse_envelope(raw, id, input));
    }
  }
  out
}

#[cfg(test)]
mod tests {
  use {super::*, bitcoin::secp256k1::Secp256k1};

  #[test]
  fn ids_as_ord_writes_them() {
    let id = format!("{}i0", "ab".repeat(32));
    let bytes = id_bytes(&id).unwrap();
    assert_eq!(bytes.len(), 32);
    // internal order: the reverse of the hex shown
    assert_eq!(bytes[0], 0xab);
    assert_eq!(id_from_bytes(&bytes).unwrap(), id);
    let id = format!("{}i256", "01".repeat(32));
    let bytes = id_bytes(&id).unwrap();
    assert_eq!(&bytes[32..], [0, 1]);
    assert_eq!(id_from_bytes(&bytes).unwrap(), id);
    assert_eq!(id_from_bytes(&[[1; 32].as_slice(), &[5, 0]].concat()), None);
    assert!(id_from_bytes(&[[1; 32].as_slice(), &[5, 0, 0, 0]].concat()).is_some());
  }

  #[test]
  fn build_and_parse_back() {
    let secp = Secp256k1::new();
    let key = bitcoin::key::Keypair::from_seckey_slice(&secp, &[7; 32])
      .unwrap()
      .x_only_public_key()
      .0;
    let parent = format!("{}i1", "cd".repeat(32));
    let inscriptions = [
      Envelope {
        content_type: Some("application/json".into()),
        parents: vec![parent.clone()],
        body: br#"{"p":"ni","op":"commit"}"#.to_vec(),
        ..Envelope::default()
      },
      Envelope {
        content_type: Some("text/html;charset=utf-8".into()),
        content_encoding: Some("br".into()),
        pointer: Some(10_001),
        metadata: Some(vec![0xa1; 600]),
        body: vec![b'x'; 1300],
        ..Envelope::default()
      },
    ];
    let script = reveal_script(&key, &inscriptions).unwrap();
    // <key> OP_CHECKSIG OP_0 OP_IF "ord" 01 "application/json" 03 <parent> OP_0 <body> OP_ENDIF …
    assert_eq!(
      &script.as_bytes()[..34],
      [&[32], &key.serialize()[..], &[OP_CHECKSIG]].concat()
    );
    assert_eq!(
      &script.as_bytes()[34..40],
      [OP_0, OP_IF, 3, b'o', b'r', b'd']
    );
    let mut witness = bitcoin::Witness::new();
    witness.push([0u8; 64]);
    witness.push(script.as_bytes());
    witness.push([0xc0; 33]);
    let tx = Transaction {
      version: bitcoin::transaction::Version::TWO,
      lock_time: bitcoin::absolute::LockTime::ZERO,
      input: vec![bitcoin::TxIn {
        witness,
        ..bitcoin::TxIn::default()
      }],
      output: vec![],
    };
    let found = parse_reveal(&tx);
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].parents, std::slice::from_ref(&parent));
    assert_eq!(
      found[0].content_type.as_deref(),
      Some(&b"application/json"[..])
    );
    assert_eq!(found[0].pointer, None);
    assert_eq!(found[1].pointer, Some(10_001));
    assert_eq!(found[1].metadata.as_deref(), Some(&[0xa1; 600][..]));
    assert_eq!(found[1].body.as_deref(), Some(&[b'x'; 1300][..]));
    assert_eq!(found[1].id, format!("{}i1", tx.compute_txid()));
    for envelope in &found {
      assert!(!envelope.pushnum && !envelope.stutter);
      assert!(!envelope.incomplete_field && !envelope.unrecognized_even_field);
    }
    // as in ord, metadata over 520 bytes repeats its tag, which counts as a duplicate field (vindicated past the
    // jubilee, like a second parent)
    assert!(!found[0].duplicate_field);
    assert!(found[1].duplicate_field);
    let bad = |e: Envelope| reveal_script(&key, &[e]).is_err();
    assert!(bad(Envelope {
      content_type: Some(String::new()),
      ..Envelope::default()
    }));
    assert!(bad(Envelope {
      parents: vec![parent.clone(), parent.clone()],
      ..Envelope::default()
    }));
    assert!(bad(Envelope {
      property_encoding: Some("br".into()),
      ..Envelope::default()
    }));
    assert!(bad(Envelope {
      rune: Some(vec![1; 17]),
      ..Envelope::default()
    }));
  }

  #[test]
  fn an_etchings_commitment_where_ord_puts_it() {
    let envelope = Envelope {
      content_type: Some("text/plain".into()),
      metadata: Some(vec![0xa0]),
      rune: Some(vec![0x2a, 0x01]),
      properties: Some(vec![0xa0]),
      body: b"rune".to_vec(),
      ..Envelope::default()
    };
    let order = envelope
      .tags()
      .unwrap()
      .into_iter()
      .map(|(tag, _)| tag)
      .collect::<Vec<_>>();
    assert_eq!(order, [CONTENT_TYPE, METADATA, RUNE, PROPERTIES]);
    // read back from a reveal, as check_reveal reads it
    let secp = Secp256k1::new();
    let key = bitcoin::key::Keypair::from_seckey_slice(&secp, &[7; 32])
      .unwrap()
      .x_only_public_key()
      .0;
    let script = reveal_script(&key, &[envelope]).unwrap();
    let mut witness = bitcoin::Witness::new();
    witness.push([0u8; 64]);
    witness.push(script.as_bytes());
    witness.push([0xc0; 33]);
    let tx = Transaction {
      version: bitcoin::transaction::Version::TWO,
      lock_time: bitcoin::absolute::LockTime::ZERO,
      input: vec![bitcoin::TxIn {
        witness,
        ..bitcoin::TxIn::default()
      }],
      output: vec![],
    };
    let found = parse_reveal(&tx);
    assert_eq!(found[0].rune.as_deref(), Some(&[0x2a, 0x01][..]));
    assert!(!found[0].unrecognized_even_field);
  }
}
