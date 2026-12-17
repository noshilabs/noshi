// Signing a guestbook without a network (PROTOCOL.md, `sign`): a fake ord, indexer and esplora answer from memory. The
// plan for an anonymous entry and one signed as a name, and the refusals where a sign wouldn't count: not a site, the
// owner's rules, a registration that isn't the name's winning one or isn't this wallet's. Two signs in a row from one
// name, the second before the first is in a block. And the owner's rules, which only the site's holder can set.

use {
  async_trait::async_trait,
  ni_core::{
    Endpoints, Network,
    http::{Http, Request, Response},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions, Options},
    plan::{InputKind, OutputKind, PlanKind, TxRole},
    plans::{Rules, Sign},
    store::{Clock, MemStore},
  },
  ni_protocol::Signers,
  serde_json::{Value, json},
  std::sync::{Arc, Mutex},
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORD: &str = "http://ord.test";
const NI: &str = "http://ni.test";
/// bob.ltc's site, someone else's, with one version
const ROOT: &str = "1111111111111111111111111111111111111111111111111111111111111111i0";
const COMMIT: &str = "2222222222222222222222222222222222222222222222222222222222222222i0";
/// an inscription without versions
const EMPTY: &str = "3333333333333333333333333333333333333333333333333333333333333333i0";
/// alice.ltc's winning registration, and one that lost, both held by the wallet; dave.ltc's, held by the wallet
const ALICE: &str = "ddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddi0";
const ALICE_LOST: &str = "dadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadadai0";
const DAVE: &str = "dedededededededededededededededededededededededededededededededei0";
/// carol.ltc's registration, held by someone else
const CAROL: &str = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeei0";
/// the wallet's own site, with one version
const MY_ROOT: &str = "4444444444444444444444444444444444444444444444444444444444444444i0";
const ESPLORA: &str = "http://esplora.test/api";

fn wallet(account: u32) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    Network::Regtest,
    &WalletOptions {
      account,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

/// ord, the indexer and esplora; `rules` is what the guestbook endpoint says the owner's rules are (null: it lists
/// none). What is sent waits in the mempool.
struct Fake {
  rules: Mutex<Value>,
  sent: Mutex<Vec<String>>,
}

impl Fake {
  fn new(rules: Value) -> Arc<Self> {
    Arc::new(Self {
      rules: Mutex::new(rules),
      sent: Mutex::new(Vec::new()),
    })
  }
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    let (mine, theirs) = (wallet(18).receive(0).address, wallet(19).receive(0).address);
    let held = |id: &str, address: &str| {
      let txid = &id[..64];
      ok(
        json!({ "id": id, "address": address, "satpoint": format!("{txid}:0:0"), "value": 10_000,
        "height": 90, "number": 7 }),
      )
    };
    let name = |name: &str| Response {
      status: 200,
      headers: vec![("content-type".into(), "text/plain;charset=utf-8".into())],
      body: name.as_bytes().to_vec(),
    };
    let url = request.url.as_str();
    if let Some(rest) = url.strip_prefix(ESPLORA) {
      let mut sent = self.sent.lock().unwrap();
      return Ok(match rest {
        "/tx" => {
          let hex = String::from_utf8(request.body.unwrap()).unwrap();
          let tx =
            bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&hex).unwrap();
          let txid = tx.compute_txid().to_string();
          sent.push(txid.clone());
          Response {
            status: 200,
            headers: vec![],
            body: txid.into_bytes(),
          }
        }
        tx if sent.iter().any(|id| tx == format!("/tx/{id}")) => {
          ok(json!({"txid":tx.trim_start_matches("/tx/"),"status":{"confirmed":false}}))
        }
        status
          if sent
            .iter()
            .any(|txid| status == format!("/tx/{txid}/status")) =>
        {
          ok(json!({ "confirmed": false }))
        }
        _ => Response {
          status: 404,
          headers: vec![],
          body: b"not found".to_vec(),
        },
      });
    }
    let path = url
      .strip_prefix(ORD)
      .or_else(|| url.strip_prefix(NI))
      .unwrap_or(url);
    Ok(match path {
      p if p == format!("/outputs/{mine}?type=cardinal")
        || p == format!("/outputs/{mine}?type=any") =>
      {
        ok(json!([{
        "address": mine, "confirmations": 3, "indexed": true, "inscriptions": [], "runes": {},
        "outpoint": format!("{}:0", "aa".repeat(32)), "spent": false, "value": 100_000_000 }]))
      }
      // the wallet's other addresses: nothing there
      p if p.starts_with("/outputs/") => ok(json!([])),
      p if p.starts_with("/output/") => {
        let outpoint = p[8..].replace("%3A", ":");
        ok(
          json!({ "address": mine, "confirmations": 3, "indexed": true, "inscriptions": [], "runes": {},
          "outpoint": outpoint, "spent": false, "value": 100_000_000 }),
        )
      }
      "/blockheight" => ok(json!(100)),
      p if p == format!("/inscription/{ALICE}") => held(ALICE, &mine),
      p if p == format!("/inscription/{ALICE_LOST}") => held(ALICE_LOST, &mine),
      p if p == format!("/inscription/{DAVE}") => held(DAVE, &mine),
      p if p == format!("/inscription/{CAROL}") => held(CAROL, &theirs),
      p if p == format!("/inscription/{ROOT}") => held(ROOT, &theirs),
      p if p == format!("/inscription/{EMPTY}") => held(EMPTY, &theirs),
      p if p == format!("/inscription/{MY_ROOT}") => held(MY_ROOT, &mine),
      p if p == format!("/content/{ALICE}") || p == format!("/content/{ALICE_LOST}") => {
        name("alice.ltc")
      }
      p if p == format!("/content/{DAVE}") => name("dave.ltc"),
      p if p == format!("/content/{CAROL}") => name("carol.ltc"),
      p if p == format!("/content/{COMMIT}") => {
        ok(json!({ "p": "ni", "op": "commit", "tree": { "index.html": "i1" } }))
      }
      p if p == format!("/r/children/{ROOT}/inscriptions/0") => {
        ok(json!({ "children": [{ "id": COMMIT, "height": 95 }], "more": false }))
      }
      p if p == format!("/r/children/{EMPTY}/inscriptions/0") => {
        ok(json!({ "children": [], "more": false }))
      }
      p if p == format!("/r/children/{MY_ROOT}/inscriptions/0") => {
        ok(json!({ "children": [{ "id": COMMIT, "height": 95 }], "more": false }))
      }
      "/ni/api/name/maya.ltc" => ok(json!({ "name": "maya.ltc",
        "registration": { "id": format!("{}i0", "fe".repeat(32)) }, "set": { "id": COMMIT, "site": MY_ROOT } })),
      "/ni/api/name/bob.ltc" => ok(json!({ "name": "bob.ltc",
        "registration": { "id": format!("{}i0", "ff".repeat(32)) }, "set": { "id": COMMIT, "site": ROOT } })),
      "/ni/api/name/alice.ltc" => {
        ok(json!({ "name": "alice.ltc", "registration": { "id": ALICE } }))
      }
      "/ni/api/name/carol.ltc" => {
        ok(json!({ "name": "carol.ltc", "registration": { "id": CAROL } }))
      }
      p if p == format!("/ni/api/guestbook/{ROOT}?limit=1")
        || p == format!("/ni/api/guestbook/{MY_ROOT}?limit=1") =>
      {
        match self.rules.lock().unwrap().clone() {
          Value::Null => Response {
            status: 404,
            headers: vec![],
            body: b"not found".to_vec(),
          },
          rules => ok(
            json!({ "site": &p[18..p.len() - 8], "name": null, "rules": rules, "entries": [], "count": 3,
            "hidden": 1, "more": false }),
          ),
        }
      }
      _ => Response {
        status: 404,
        headers: vec![],
        body: b"not found".to_vec(),
      },
    })
  }
}

struct Frozen;

#[async_trait]
impl Clock for Frozen {
  fn now_ms(&self) -> u64 {
    1_793_439_667_123
  }

  async fn sleep(&self, _: u64) {}
}

fn ni(fake: &Arc<Fake>) -> Ni {
  let ni = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      indexer: Some(NI.into()),
      esplora: Some(ESPLORA.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: Arc::new(MemStore::new()),
    http: fake.clone(),
    clock: Arc::new(Frozen),
  })
  .unwrap();
  ni.unlock_with(wallet(18)).unwrap();
  ni
}

fn sign(site: &str, message: &str, from: Option<&str>) -> Sign {
  Sign {
    site: site.into(),
    message: message.into(),
    from: from.map(String::from),
    registration: None,
  }
}

#[tokio::test]
async fn a_guestbook_signed_as_a_name_or_anonymously_and_where_it_would_not_count() {
  let fake = Fake::new(json!({ "id": null, "signers": "anyone", "hide": [] }));
  let ni = ni(&fake);
  let options = Options::default();
  let refused = async |request: Sign| {
    ni.plan_guestbook_sign(&request, &options)
      .await
      .unwrap_err()
      .to_string()
  };

  // anonymous, for the site bob.ltc points at: the sign alone in its output, no parent
  let plan = ni
    .plan_guestbook_sign(
      &sign(" Bob.LTC ", "Love the stars!\nCome back", None),
      &options,
    )
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::GuestbookSign);
  let json = serde_json::to_value(&plan).unwrap();
  assert_eq!(json["kind"], "guestbook.sign");
  assert_eq!(json["inscriptions"][0]["op"], "sign");
  assert_eq!(
    json["inscriptions"][0]["body"],
    json!({ "p": "ni", "op": "sign", "site": ROOT, "message": "Love the stars!\nCome back" })
  );
  assert_eq!(plan.inscriptions[0].parent, None);
  assert_eq!(plan.txs[1].role, TxRole::Reveal);
  assert_eq!(
    (plan.txs[1].inputs.len(), plan.txs[1].outputs.len()),
    (1, 1)
  );
  assert_eq!(
    plan.summary[..5],
    [
      "Sign bob.ltc's guestbook",
      "  from      anonymous (no name)",
      "  message   \"Love the stars!\\nCome back\"",
      &format!("  site      {ROOT}"),
      "  rules     anyone may sign; 3 entries so far",
    ]
  );
  assert_eq!(plan.fees.postage, 10_000);
  // the sign goes to the inscription address, apart from the coins; the change to the first change address, which
  // no spend used yet
  let me = wallet(18);
  assert_eq!(plan.txs[1].outputs[0].address, me.receive(1).address);
  let change = &plan.txs[0].outputs[1];
  assert_eq!(change.kind, OutputKind::Change);
  assert_eq!(change.address, me.change(0).address);
  assert_eq!(
    json["inscriptions"][0]["rawBytes"],
    json["inscriptions"][0]["bytes"]
  );
  assert_eq!(json.get("pickedByHand"), None);

  // as alice.ltc, which the wallet holds: a child of its registration, which goes back first
  let plan = ni
    .plan_guestbook_sign(&sign(ROOT, "hi", Some("Alice.LTC")), &options)
    .await
    .unwrap();
  assert_eq!(plan.inscriptions[0].parent.as_deref(), Some(ALICE));
  assert_eq!(
    plan.inscriptions[0].body.as_ref().unwrap()["name"],
    "alice.ltc"
  );
  let reveal = &plan.txs[1];
  assert_eq!(
    (reveal.inputs[0].kind, reveal.inputs.len()),
    (InputKind::Parent, 2)
  );
  assert_eq!(plan.summary[0], format!("Sign {ROOT}'s guestbook"));

  // nothing to sign: no site, no version, no inscription
  assert_eq!(
    refused(sign("carol.ltc", "hi", None)).await,
    "carol.ltc doesn't point at a site yet"
  );
  assert!(
    refused(sign(EMPTY, "hi", None))
      .await
      .contains("is not a site with a version in a block")
  );
  assert!(
    refused(sign("zed.ltc", "hi", None))
      .await
      .contains("zed.ltc is not registered")
  );
  // a message that isn't plain text never reaches the chain
  assert!(
    refused(sign(ROOT, "\u{1b}[2J", None))
      .await
      .contains("plain text")
  );
  // a name the wallet can't prove: someone else's, another name's registration, a registration that lost
  assert!(
    refused(sign(ROOT, "hi", Some("carol.ltc")))
      .await
      .contains("which this wallet can't sign for")
  );
  let as_alice = |registration: &str| Sign {
    registration: Some(registration.into()),
    ..sign(ROOT, "hi", Some("alice.ltc"))
  };
  assert_eq!(
    refused(as_alice(DAVE)).await,
    format!("{DAVE} is not alice.ltc's registration")
  );
  assert!(
    refused(as_alice(ALICE_LOST))
      .await
      .starts_with(&format!("alice.ltc is {ALICE}'s by the indexer"))
  );

  // the owner's rules: names only, a name hidden, closed
  *fake.rules.lock().unwrap() = json!({ "id": COMMIT, "signers": "names", "hide": [] });
  assert!(
    refused(sign(ROOT, "hi", None))
      .await
      .contains("takes entries from names only")
  );
  ni.plan_guestbook_sign(&sign(ROOT, "hi", Some("alice.ltc")), &options)
    .await
    .unwrap();
  *fake.rules.lock().unwrap() = json!({ "id": COMMIT, "signers": "anyone", "hide": ["alice.ltc"] });
  assert!(
    refused(sign(ROOT, "hi", Some("alice.ltc")))
      .await
      .contains("hides every entry from alice.ltc")
  );
  ni.plan_guestbook_sign(&sign(ROOT, "hi", None), &options)
    .await
    .unwrap();
  *fake.rules.lock().unwrap() = json!({ "id": COMMIT, "signers": "nobody", "hide": [] });
  assert!(refused(sign(ROOT, "hi", None)).await.contains("is closed"));
  // a mirror that lists no guestbooks can't say: the plan goes ahead and says so
  *fake.rules.lock().unwrap() = Value::Null;
  let plan = ni
    .plan_guestbook_sign(&sign(ROOT, "hi", None), &options)
    .await
    .unwrap();
  assert!(
    plan.summary.contains(&format!(
      "  rules     unknown: the indexer at {NI} doesn't list guestbooks"
    )),
    "{:?}",
    plan.summary
  );
}

#[tokio::test]
async fn two_signs_in_a_row_from_one_name() {
  let fake = Fake::new(json!({ "id": null, "signers": "anyone", "hide": [] }));
  let ni = ni(&fake);
  let options = Options::default();
  let me = wallet(18);
  let before = ni.balance().await.unwrap();
  assert_eq!((before.spendable, before.settling), (100_000_000, 0));

  let first = ni
    .plan_guestbook_sign(&sign(ROOT, "first", Some("alice.ltc")), &options)
    .await
    .unwrap();
  ni.confirm(&first).await.unwrap();
  // its change is spendable at once, and the balance dropped by what the sign cost
  let balance = ni.balance().await.unwrap();
  let change = &first.txs[0].outputs[1];
  assert_eq!(balance.settling, change.value);
  assert_eq!(balance.spendable, 100_000_000 - first.fees.total);
  let coins = ni.coins().await.unwrap();
  assert!(
    coins
      .iter()
      .all(|c| c.outpoint != first.txs[0].inputs[0].outpoint)
  );
  assert!(
    coins
      .iter()
      .any(|c| c.settling && c.address == change.address && c.spendable)
  );

  // the second, before the first is in a block: it spends the first's change, and the registration where the first
  // put it back, not what ord still lists (which the node would refuse as a conflict)
  let second = ni
    .plan_guestbook_sign(&sign(ROOT, "second", Some("alice.ltc")), &options)
    .await
    .unwrap();
  let first_reveal = &first.txs[1].txid;
  assert_eq!(
    second.txs[0].inputs[0].outpoint,
    format!("{}:1", first.txs[0].txid)
  );
  assert_eq!(
    second.txs[1].inputs[0].outpoint,
    format!("{first_reveal}:0")
  );
  assert_eq!(change.address, me.change(0).address);
  assert_eq!(second.txs[0].outputs[1].address, me.change(1).address);
  ni.confirm(&second).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 4);
}

#[tokio::test]
async fn the_owners_rules() {
  let fake = Fake::new(json!({ "id": null, "signers": "names", "hide": ["spam.ltc"] }));
  let ni = ni(&fake);
  let options = Options::default();
  let rules = |site: &str, signers, hide: Option<Vec<&str>>| Rules {
    site: site.into(),
    signers,
    hide: hide.map(|hide| hide.into_iter().map(String::from).collect()),
  };

  // the holder's site, by its name: a guestbook child of the root; what isn't given is kept as the mirror has it
  let sign = format!("{}i0", "ab".repeat(32));
  let plan = ni
    .plan_guestbook_rules(
      &rules(
        "maya.ltc",
        None,
        Some(vec![&sign, " Spam.LTC ", "spam.ltc"]),
      ),
      &options,
    )
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::GuestbookRules);
  assert_eq!(plan.inscriptions[0].parent.as_deref(), Some(MY_ROOT));
  assert_eq!(
    plan.inscriptions[0].body,
    Some(json!({ "p": "ni", "op": "guestbook", "hide": [sign, "spam.ltc"], "signers": "names" }))
  );
  let reveal = &plan.txs[1];
  assert_eq!(
    (reveal.inputs[0].kind, reveal.inputs[0].outpoint.as_str()),
    (InputKind::Parent, format!("{}:0", &MY_ROOT[..64]).as_str())
  );
  assert_eq!(
    plan.summary[..4],
    [
      "Set the rules of maya.ltc's guestbook",
      "  signers   names only",
      &format!("  hides     2 entries and names: {sign}, spam.ltc"),
      &format!("  site      {MY_ROOT}"),
    ]
  );
  // open again, the hide list kept
  let plan = ni
    .plan_guestbook_rules(&rules(MY_ROOT, Some(Signers::Anyone), None), &options)
    .await
    .unwrap();
  assert_eq!(
    plan.inscriptions[0].body,
    Some(json!({ "p": "ni", "op": "guestbook", "hide": ["spam.ltc"] }))
  );
  // someone else's site, or something that isn't a site, or a hide that is neither a sign nor a name: refused
  let refused = async |request: Rules| {
    ni.plan_guestbook_rules(&request, &options)
      .await
      .unwrap_err()
      .to_string()
  };
  assert!(
    refused(rules("bob.ltc", Some(Signers::Nobody), None))
      .await
      .contains("which this wallet can't sign for")
  );
  assert!(
    refused(rules(MY_ROOT, None, Some(vec!["not a name"])))
      .await
      .contains("neither a sign's id nor a name")
  );
}
