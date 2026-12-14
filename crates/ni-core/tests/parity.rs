// ni-core against ni-wallet, the JavaScript reference: tests/parity/fixtures.json holds what ni-wallet planned on fixed
// inputs (tests/parity/generate.mjs), and every plan here must come out byte for byte the same: the unsigned
// transactions, txids, ids, fees, sizes, locations, pointers and the commit trees. Then each plan is signed, which
// checks the signed transactions against the plan (txids, sizes, fees, every envelope as ord reads it).

use {
  bitcoin::{Txid, consensus::encode::serialize_hex, secp256k1::SecretKey},
  ni_core::{
    flows::{
      Context, SiteRoot, about_metadata, child_op, create_ring, create_site, publish,
      publish_version, register_name, sign_guestbook,
    },
    inscribe::{
      InscribePlan, InscribeRequest, NewInscription, OutputSpec, Parent, Tip, plan_inscribe,
      sign_inscribe,
    },
    keys::{Wallet, WalletOptions},
    network::Network,
    send::{
      Amount, CommitOutput, SendPlan, plan_recovery, plan_send, plan_transfer, sign_recovery,
      sign_send,
    },
    site::{SiteFile, Version, plan_version, sha256_hex},
    tx::{Location, Utxo},
  },
  ni_protocol::{encode_op, name_op, parse_op, ring_op, set_op, sign_op},
  serde_json::Value,
  std::collections::{BTreeMap, HashMap},
};

const FIXTURES: &str = include_str!("parity/fixtures.json");

fn fixtures() -> Value {
  serde_json::from_str(FIXTURES).unwrap()
}

fn s(v: &Value) -> String {
  v.as_str()
    .unwrap_or_else(|| panic!("not a string: {v}"))
    .into()
}

fn opt(v: &Value) -> Option<String> {
  v.as_str().map(String::from)
}

fn txid(v: &Value) -> Txid {
  s(v).parse().unwrap()
}

fn utxo(v: &Value) -> Utxo {
  Utxo {
    txid: txid(&v["txid"]),
    vout: v["vout"].as_u64().unwrap() as u32,
    value: v["value"].as_u64().unwrap(),
    address: s(&v["address"]),
  }
}

fn utxos(v: &Value) -> Vec<Utxo> {
  v.as_array().unwrap().iter().map(utxo).collect()
}

fn parent(v: &Value) -> Parent {
  Parent {
    id: s(&v["id"]),
    txid: txid(&v["txid"]),
    vout: v["vout"].as_u64().unwrap() as u32,
    value: v["value"].as_u64().unwrap(),
    address: s(&v["address"]),
    offset: v["offset"].as_u64().unwrap_or(0),
  }
}

fn key(v: &Value) -> SecretKey {
  s(v).parse().unwrap()
}

fn bytes(v: &Value) -> Vec<u8> {
  hex::decode(s(v)).unwrap()
}

fn wallet(network: Network, account: u32) -> Wallet {
  let f = fixtures();
  Wallet::from_mnemonic_with(
    &s(&f["phrase"]),
    network,
    &WalletOptions {
      account,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

fn regtest() -> Wallet {
  wallet(
    Network::Regtest,
    fixtures()["account"].as_u64().unwrap() as u32,
  )
}

fn network(v: &Value) -> Network {
  s(v).parse().unwrap()
}

fn location(v: &Value) -> Location {
  Location {
    txid: txid(&v["txid"]),
    vout: v["vout"].as_u64().unwrap() as u32,
    offset: v["offset"].as_u64().unwrap(),
    value: v["value"].as_u64().unwrap(),
    address: s(&v["address"]),
  }
}

fn tip(v: &Value) -> Option<Tip> {
  v.as_object().map(|tip| Tip {
    address: s(&tip["address"]),
    amount: tip["amount"].as_u64().unwrap(),
  })
}

fn coin_json(coin: &Utxo) -> Value {
  serde_json::json!({ "txid": coin.txid.to_string(), "vout": coin.vout, "value": coin.value, "address": coin.address })
}

/// Everything ni-wallet's plan says, against ours.
fn check_inscribe(name: &str, plan: &InscribePlan, want: &Value) {
  let commit = &want["commit"];
  assert_eq!(
    serialize_hex(&plan.commit.tx),
    s(&commit["hex"]),
    "{name}: commit transaction"
  );
  assert_eq!(
    plan.commit.txid.to_string(),
    s(&commit["txid"]),
    "{name}: commit txid"
  );
  assert_eq!(
    plan.commit.fee,
    commit["fee"].as_u64().unwrap(),
    "{name}: commit fee"
  );
  assert_eq!(
    plan.commit.vsize as u64,
    commit["vsize"].as_u64().unwrap(),
    "{name}: commit vsize"
  );
  assert_eq!(
    plan.commit.address,
    s(&commit["address"]),
    "{name}: commit address"
  );
  assert_eq!(
    plan.commit.value,
    commit["value"].as_u64().unwrap(),
    "{name}: commit value"
  );
  assert_eq!(
    Value::Array(plan.commit.inputs.iter().map(coin_json).collect()),
    commit["inputs"],
    "{name}: commit inputs"
  );
  assert_eq!(
    plan.commit.change.as_ref().map_or(Value::Null, coin_json),
    commit["change"],
    "{name}: change"
  );
  assert_eq!(
    serde_json::to_value(&plan.commit.tree).unwrap(),
    commit["tree"],
    "{name}: tree"
  );
  let reveal = &want["reveal"];
  assert_eq!(
    serialize_hex(&plan.reveal.tx),
    s(&reveal["hex"]),
    "{name}: reveal transaction"
  );
  assert_eq!(
    plan.reveal.txid.to_string(),
    s(&reveal["txid"]),
    "{name}: reveal txid"
  );
  assert_eq!(
    plan.reveal.fee,
    reveal["fee"].as_u64().unwrap(),
    "{name}: reveal fee"
  );
  assert_eq!(
    plan.reveal.vsize as u64,
    reveal["vsize"].as_u64().unwrap(),
    "{name}: reveal vsize"
  );
  assert_eq!(
    serde_json::to_value(&plan.ids).unwrap(),
    want["ids"],
    "{name}: ids"
  );
  for (id, location) in want["locations"].as_object().unwrap() {
    assert_eq!(
      plan.locations[id],
      self::location(location),
      "{name}: location of {id}"
    );
  }
  assert_eq!(
    plan.locations.len(),
    want["locations"].as_object().unwrap().len()
  );
  let parents = want["parentLocations"].as_object().unwrap();
  assert_eq!(
    plan.parent_locations.len(),
    parents.len(),
    "{name}: parents"
  );
  for (id, location) in parents {
    assert_eq!(
      plan.parent_location(id),
      Some(&self::location(location)),
      "{name}: {id} back"
    );
  }
  let pointers = plan
    .inscriptions
    .iter()
    .map(|i| i.envelope.pointer)
    .collect::<Vec<_>>();
  let want_pointers = want["pointers"]
    .as_array()
    .unwrap()
    .iter()
    .map(Value::as_u64)
    .collect::<Vec<_>>();
  assert_eq!(pointers, want_pointers, "{name}: pointers");
  assert_eq!(plan.fees, want["fees"].as_u64().unwrap(), "{name}: fees");
  assert_eq!(
    plan.postage,
    want["postage"].as_u64().unwrap(),
    "{name}: postage"
  );
  assert_eq!(plan.total, want["total"].as_u64().unwrap(), "{name}: total");
  assert_eq!(
    plan
      .tip
      .as_ref()
      .map_or(Value::Null, |tip| serde_json::to_value(tip).unwrap()),
    want["tip"],
    "{name}: tip"
  );
}

fn check_send(name: &str, plan: &SendPlan, want: &Value) {
  assert_eq!(
    serialize_hex(&plan.tx),
    s(&want["hex"]),
    "{name}: transaction"
  );
  assert_eq!(plan.txid.to_string(), s(&want["txid"]), "{name}: txid");
  assert_eq!(
    plan.vsize as u64,
    want["vsize"].as_u64().unwrap(),
    "{name}: vsize"
  );
  assert_eq!(plan.fee, want["fee"].as_u64().unwrap(), "{name}: fee");
  assert_eq!(
    Value::Array(plan.inputs.iter().map(coin_json).collect()),
    want["inputs"],
    "{name}: inputs"
  );
  assert_eq!(
    plan.amount,
    want["amount"].as_u64().unwrap(),
    "{name}: amount"
  );
  assert_eq!(
    plan.change.as_ref().map_or(Value::Null, coin_json),
    want["change"],
    "{name}: change"
  );
  // ni-wallet's planRecovery has no total (a sweep's cost is its fee)
  if let Some(total) = want["total"].as_u64() {
    assert_eq!(plan.total, total, "{name}: total");
  }
}

fn inscription(v: &Value) -> NewInscription {
  NewInscription {
    content_type: opt(&v["contentType"]),
    content_encoding: opt(&v["contentEncoding"]),
    metaprotocol: opt(&v["metaprotocol"]),
    parents: v["parents"].as_array().unwrap().iter().map(s).collect(),
    delegate: opt(&v["delegate"]),
    metadata: v["metadata"].as_str().map(|m| hex::decode(m).unwrap()),
    body: bytes(&v["body"]),
    ..NewInscription::default()
  }
}

fn request(v: &Value, reveal_key: SecretKey) -> InscribeRequest {
  InscribeRequest {
    network: network(&v["network"]),
    fee_rate: v["feeRate"].as_f64().unwrap(),
    funding: utxos(&v["funding"]),
    change_address: s(&v["changeAddress"]),
    parents: v["parents"]
      .as_array()
      .unwrap()
      .iter()
      .map(parent)
      .collect(),
    outputs: v["outputs"]
      .as_array()
      .unwrap()
      .iter()
      .map(|o| OutputSpec {
        address: s(&o["address"]),
        value: o["value"].as_u64(),
        inscriptions: o["inscriptions"]
          .as_array()
          .unwrap()
          .iter()
          .map(inscription)
          .collect(),
      })
      .collect(),
    recovery_pubkey: s(&v["recoveryPubkey"]).parse().unwrap(),
    tip: tip(&v["tip"]),
    reveal_key,
  }
}

fn case(name: &str) -> Value {
  fixtures()["cases"]
    .as_array()
    .unwrap()
    .iter()
    .find(|c| c["name"] == name)
    .unwrap_or_else(|| panic!("no case {name}"))
    .clone()
}

fn files(v: &Value) -> BTreeMap<String, SiteFile> {
  v.as_object()
    .unwrap()
    .iter()
    .map(|(path, f)| {
      (
        path.clone(),
        SiteFile {
          body: bytes(&f["body"]),
          content_type: opt(&f["contentType"]),
        },
      )
    })
    .collect()
}

fn check_version(name: &str, version: &ni_core::site::VersionPlan, want: &Value) {
  for field in ["reused", "added", "changed", "removed"] {
    let got = match field {
      "reused" => &version.reused,
      "added" => &version.added,
      "changed" => &version.changed,
      _ => &version.removed,
    };
    assert_eq!(
      serde_json::to_value(got).unwrap(),
      want[field],
      "{name}: {field}"
    );
  }
  assert_eq!(
    version.bytes as u64,
    want["bytes"].as_u64().unwrap(),
    "{name}: bytes"
  );
}

#[test]
fn keys_on_every_network_and_account() {
  let f = fixtures();
  for set in f["keys"].as_array().unwrap() {
    let wallet = wallet(
      network(&set["network"]),
      set["account"].as_u64().unwrap() as u32,
    );
    for (i, address) in [0, 1, 7]
      .into_iter()
      .zip(set["receive"].as_array().unwrap())
    {
      assert_eq!(wallet.receive(i).address, s(address), "{set}");
    }
    for (i, address) in [0, 1].into_iter().zip(set["change"].as_array().unwrap()) {
      assert_eq!(wallet.change(i).address, s(address), "{set}");
    }
    assert_eq!(
      wallet.recovery_pubkey().to_string(),
      s(&set["recoveryPubkey"])
    );
    // the account's public key, as both keystores keep it for planning while locked
    assert_eq!(wallet.xpub(), s(&set["xpub"]), "{set}");
  }
}

#[test]
fn inscriptions() {
  let f = fixtures();
  for c in f["cases"]
    .as_array()
    .unwrap()
    .iter()
    .filter(|c| c["kind"] == "inscribe")
  {
    let name = s(&c["name"]);
    let plan = plan_inscribe(request(&c["request"], key(&c["plan"]["revealKey"]))).unwrap();
    check_inscribe(&name, &plan, &c["plan"]);
    let signer = if c["request"]["network"] == "mainnet" {
      wallet(Network::Mainnet, f["account"].as_u64().unwrap() as u32)
    } else {
      regtest()
    };
    // the batch's parents are made up, but at the wallet's addresses: it signs them too
    sign_inscribe(&plan, &signer).unwrap_or_else(|err| panic!("{name}: {err}"));
  }
}

#[test]
fn a_site_its_versions_and_a_restore() {
  let w = regtest();
  let context = Context::new(&w, 1.0);

  let c = case("site-v1");
  let funding = utxos(&c["funding"]);
  let about = about_metadata(
    c["about"]["title"].as_str(),
    c["about"]["description"].as_str(),
    c["about"]["type"].as_str(),
  )
  .unwrap();
  assert!(about.is_some());
  let root = create_site(
    &context,
    &bytes(&c["router"]),
    about,
    funding.clone(),
    key(&c["plans"][0]["revealKey"]),
  )
  .unwrap();
  check_inscribe("site root", &root, &c["plans"][0]);
  let root_id = root.ids[0].clone();
  assert_eq!(root_id, s(&c["rootId"]));
  let version = plan_version(
    &files(&c["files"]),
    None,
    &HashMap::new(),
    &HashMap::new(),
    opt(&c["message"]),
    Some(c["rings"].as_array().unwrap().iter().map(s).collect()),
  )
  .unwrap();
  check_version("v1", &version, &c["version"]);
  let parent = Parent::at(&root_id, &root.locations[&root_id]);
  let v1 = publish_version(
    &context,
    &parent,
    &version,
    root.funding_after(&funding),
    key(&c["plans"][1]["revealKey"]),
  )
  .unwrap();
  check_inscribe("v1", &v1, &c["plans"][1]);
  assert_eq!(v1.ids[0], s(&c["commitId"]));
  sign_inscribe(&root, &w).unwrap();
  sign_inscribe(&v1, &w).unwrap();

  for name in ["site-v2", "site-restore"] {
    let c = case(name);
    let head = Version {
      id: s(&c["head"]["id"]),
      height: 0,
      number: None,
      op: parse_op(s(&c["head"]["op"]).as_bytes(), "application/json").unwrap(),
    };
    let contents = c["contents"].as_object().unwrap();
    let files = files(&c["files"]);
    // HEAD's files that the new tree still has, hashed from their content (ni-wallet's hashHead)
    let head_hashes = head
      .files()
      .into_iter()
      .filter(|(path, _)| files.contains_key(path))
      .map(|(path, id)| (path, sha256_hex(&bytes(&contents[&id]))))
      .collect::<HashMap<_, _>>();
    let known = c["known"]
      .as_object()
      .unwrap()
      .iter()
      .map(|(hash, id)| (hash.clone(), s(id)))
      .collect::<HashMap<_, _>>();
    let version = plan_version(
      &files,
      Some(&head),
      &head_hashes,
      &known,
      opt(&c["message"]),
      None,
    )
    .unwrap();
    check_version(name, &version, &c["version"]);
    let plan = publish_version(
      &context,
      &parent_of(&c["root"]),
      &version,
      utxos(&c["funding"]),
      key(&c["plan"]["revealKey"]),
    )
    .unwrap();
    check_inscribe(name, &plan, &c["plan"]);
    assert_eq!(plan.ids[0], s(&c["commitId"]));
    sign_inscribe(&plan, &w).unwrap();
  }
}

fn parent_of(v: &Value) -> Parent {
  parent(v)
}

#[test]
fn one_coin_for_a_site_and_the_name_pointed_at_it() {
  let w = regtest();
  let context = Context::new(&w, 1.0);
  let c = case("site-point");
  let version = plan_version(
    &files(&c["files"]),
    None,
    &HashMap::new(),
    &HashMap::new(),
    opt(&c["message"]),
    None,
  )
  .unwrap();
  let records = c["records"]
    .as_array()
    .unwrap()
    .iter()
    .map(|pair| (s(&pair[0]), s(&pair[1])))
    .collect();
  let registration = parent(&c["parent"]);
  let mut keys = c["plans"]
    .as_array()
    .unwrap()
    .iter()
    .map(|plan| key(&plan["revealKey"]));
  let router = bytes(&c["router"]);
  let plans = publish(
    &context,
    SiteRoot::New(&router, None),
    &version,
    Some((&registration, Some(records))),
    utxos(&c["funding"]),
    || keys.next().unwrap(),
  )
  .unwrap()
  .plans();
  assert_eq!(plans.len(), 3);
  let wanted = c["plans"].as_array().unwrap();
  for (i, plan) in plans.iter().enumerate() {
    check_inscribe(["site root", "version 1", "set"][i], plan, &wanted[i]);
    sign_inscribe(plan, &w).unwrap();
  }
  assert_eq!(plans[0].ids[0], s(&c["rootId"]));
  assert_eq!(plans[1].ids[0], s(&c["commitId"]));
  assert_eq!(plans[2].ids[0], s(&c["setId"]));
  // the set points at the new root, with the name's records in JavaScript's order
  let set = &plans[2].inscriptions[0].envelope;
  assert_eq!(String::from_utf8(set.body.clone()).unwrap(), s(&c["op"]));
  // one coin in; each commit after the first spends only the change of the one before
  assert_eq!(plans[0].commit.inputs, utxos(&c["funding"]));
  for pair in plans.windows(2) {
    assert_eq!(pair[1].commit.inputs.len(), 1);
    assert_eq!(
      Some(&pair[1].commit.inputs[0]),
      pair[0].commit.change.as_ref()
    );
  }
}

#[test]
fn names_and_rings() {
  let w = regtest();
  for name in ["name-claim", "name-claim-tip"] {
    let c = case(name);
    let mut context = Context::new(&w, 1.0);
    context.tip = tip(&c["tip"]);
    let op = name_op(&s(&c["input"])).unwrap();
    let plan = register_name(
      &context,
      &op,
      utxos(&c["funding"]),
      key(&c["plan"]["revealKey"]),
    )
    .unwrap();
    check_inscribe(name, &plan, &c["plan"]);
    assert_eq!(plan.ids[0], s(&c["registrationId"]));
    sign_inscribe(&plan, &w).unwrap();
  }

  let context = Context::new(&w, 1.0);
  let c = case("name-set");
  // the records in the order the JavaScript source wrote them; the op puts "2" first, as JavaScript does
  let written = ["ltc", "2", "avatar", "btc"];
  let by_key = c["records"]
    .as_array()
    .unwrap()
    .iter()
    .map(|pair| (s(&pair[0]), s(&pair[1])))
    .collect::<HashMap<_, _>>();
  let records = written
    .iter()
    .map(|k| (k.to_string(), by_key[*k].clone()))
    .collect();
  let op = set_op(&s(&c["site"]), Some(records)).unwrap();
  assert_eq!(
    String::from_utf8(encode_op(&op).unwrap()).unwrap(),
    s(&c["op"])
  );
  let plan = child_op(
    &context,
    &parent(&c["parent"]),
    &op,
    utxos(&c["funding"]),
    key(&c["plan"]["revealKey"]),
  )
  .unwrap();
  check_inscribe("name-set", &plan, &c["plan"]);
  sign_inscribe(&plan, &w).unwrap();

  let c = case("ring-create");
  let members = c["members"].as_array().unwrap().iter().map(s).collect();
  let op = ring_op(&s(&c["title"]), members).unwrap();
  let plan = create_ring(
    &context,
    &op,
    utxos(&c["funding"]),
    key(&c["plan"]["revealKey"]),
  )
  .unwrap();
  check_inscribe("ring-create", &plan, &c["plan"]);

  let c = case("ring-update");
  let members = c["members"].as_array().unwrap().iter().map(s).collect();
  let op = ring_op(&s(&c["title"]), members).unwrap();
  let plan = child_op(
    &context,
    &parent(&c["parent"]),
    &op,
    utxos(&c["funding"]),
    key(&c["plan"]["revealKey"]),
  )
  .unwrap();
  check_inscribe("ring-update", &plan, &c["plan"]);
  sign_inscribe(&plan, &w).unwrap();
}

#[test]
fn guestbook_signs() {
  let w = regtest();
  let context = Context::new(&w, 1.0);
  // anonymous, alone in its output; then as a name (written as typed, normalized by the op), a child of its
  // registration, which goes back first
  for name in ["guestbook-sign", "guestbook-sign-name"] {
    let c = case(name);
    let from = opt(&c["from"]);
    let op = sign_op(&s(&c["site"]), from.as_deref(), &s(&c["message"])).unwrap();
    assert_eq!(
      String::from_utf8(encode_op(&op).unwrap()).unwrap(),
      s(&c["op"]),
      "{name}: op"
    );
    let signer = c.get("parent").map(parent);
    let plan = sign_guestbook(
      &context,
      signer.as_ref(),
      &op,
      utxos(&c["funding"]),
      key(&c["plan"]["revealKey"]),
    )
    .unwrap();
    check_inscribe(name, &plan, &c["plan"]);
    sign_inscribe(&plan, &w).unwrap();
  }
}

#[test]
fn payments_transfers_and_sweeps() {
  let f = fixtures();
  let w = regtest();
  for c in f["cases"]
    .as_array()
    .unwrap()
    .iter()
    .filter(|c| c["kind"] == "send")
  {
    let amount = match c["amount"].as_u64() {
      Some(lit) => Amount::Lit(lit),
      None => Amount::All,
    };
    let plan = plan_send(
      network(&c["network"]),
      c["feeRate"].as_f64().unwrap(),
      &utxos(&c["funding"]),
      &s(&c["changeAddress"]),
      &s(&c["to"]),
      amount,
    )
    .unwrap();
    check_send(&s(&c["name"]), &plan, &c["plan"]);
    sign_send(&plan, &w).unwrap();
  }

  let c = case("transfer");
  let plan = plan_transfer(
    Network::Regtest,
    c["feeRate"].as_f64().unwrap(),
    &utxo(&c["inscription"]),
    &utxos(&c["funding"]),
    &s(&c["changeAddress"]),
    &s(&c["to"]),
  )
  .unwrap();
  check_send("transfer", &plan, &c["plan"]);
  sign_send(&plan, &w).unwrap();

  let c = case("recovery");
  let commits = serde_json::from_value::<Vec<CommitOutput>>(c["commits"].clone()).unwrap();
  let plan = plan_recovery(
    Network::Regtest,
    c["feeRate"].as_f64().unwrap(),
    &commits,
    &s(&c["to"]),
  )
  .unwrap();
  check_send("recovery", &plan, &c["plan"]);
  sign_recovery(&plan, &w).unwrap();
  // another wallet's recovery key can't sweep them
  assert!(sign_recovery(&plan, &wallet(Network::Regtest, 0)).is_err());
}

#[test]
fn not_enough_money() {
  let w = regtest();
  let c = case("insufficient-inscribe");
  let error = plan_inscribe(InscribeRequest {
    network: Network::Regtest,
    fee_rate: 1.0,
    funding: utxos(&c["request"]["funding"]),
    change_address: w.change(0).address,
    parents: Vec::new(),
    outputs: vec![OutputSpec {
      address: w.receive(0).address,
      value: None,
      inscriptions: vec![NewInscription {
        content_type: Some("text/plain;charset=utf-8".into()),
        body: b"x".to_vec(),
        ..NewInscription::default()
      }],
    }],
    recovery_pubkey: w.recovery_pubkey(),
    tip: None,
    reveal_key: ni_core::inscribe::reveal_key(),
  })
  .unwrap_err();
  let ni_core::Error::InsufficientFunds { needed, available } = error else {
    panic!("{error}")
  };
  assert_eq!(
    (needed, available),
    (
      c["needed"].as_u64().unwrap(),
      c["available"].as_u64().unwrap()
    )
  );

  let c = case("insufficient-send");
  let error = plan_send(
    Network::Regtest,
    1.0,
    &utxos(&case("insufficient-inscribe")["request"]["funding"]),
    &w.change(0).address,
    &w.receive(1).address,
    Amount::Lit(9_000),
  )
  .unwrap_err();
  let ni_core::Error::InsufficientFunds { needed, available } = error else {
    panic!("{error}")
  };
  assert_eq!(
    (needed, available),
    (
      c["needed"].as_u64().unwrap(),
      c["available"].as_u64().unwrap()
    )
  );
}
