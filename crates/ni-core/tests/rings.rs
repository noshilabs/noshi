// Webrings without a network: a fake ord, indexer and esplora answer from memory. A site joins and leaves a ring with
// a version whose only change is its ring list (the commit alone, HEAD's files by their ids, its other rings kept);
// many rings open under one parent in one commit and reveal; and a ring's keeper adds the sites asking to join, many
// rings in one go, up to the 1,000 a ring lists.

use {
  async_trait::async_trait,
  ni_core::{
    Endpoints, Error, Network,
    http::{Http, Request, Response},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions, Options},
    plan::{InputKind, OutputKind, PlanKind, TxRole},
    plans::{Keeping, MOST_RING_MEMBERS, NewRing, Publish, RingChange},
    site::SiteFile,
    store::{Clock, MemStore},
  },
  ni_protocol::{encode_op, ring_op},
  serde_json::{Value, json},
  std::sync::{Arc, Mutex},
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORD: &str = "http://ord.test";
const NI: &str = "http://ni.test";
const ESPLORA: &str = "http://esplora.test/api";
/// the wallet's site, with one version that lists RING_A
const MY_ROOT: &str = "4444444444444444444444444444444444444444444444444444444444444444i0";
const COMMIT: &str = "2222222222222222222222222222222222222222222222222222222222222222i0";
/// a page another version inscribed, which HEAD reuses by its id
const ABOUT: &str = "5555555555555555555555555555555555555555555555555555555555555555i3";
/// someone else's site
const ROOT: &str = "1111111111111111111111111111111111111111111111111111111111111111i0";
/// two rings the wallet holds, a ring someone else holds, and an update of RING_A
const RING_A: &str = "a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1i0";
const RING_B: &str = "b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2b2i0";
const RING_C: &str = "c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3i0";
const UPDATE: &str = "a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9a9i0";
/// the directory the wallet holds: rings made under it are featured
const DIRECTORY: &str = "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1i0";
/// sites asking to join RING_A
const ASKING: &str = "6666666666666666666666666666666666666666666666666666666666666666i0";
const ASKING_TOO: &str = "7777777777777777777777777777777777777777777777777777777777777777i0";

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

/// ord, the indexer and esplora. `b_members` is RING_B's list on the mirror (RING_A's is two, one not listing back);
/// what is sent stays in the mempool until `mined`.
struct Fake {
  sent: Mutex<Vec<String>>,
  b_members: Mutex<usize>,
  mined: Mutex<bool>,
}

impl Fake {
  fn new() -> Arc<Self> {
    Arc::new(Self {
      sent: Mutex::new(Vec::new()),
      b_members: Mutex::new(0),
      mined: Mutex::new(false),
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

fn missing() -> Response {
  Response {
    status: 404,
    headers: vec![],
    body: b"not found".to_vec(),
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
          match *self.mined.lock().unwrap() {
            true => ok(json!({ "confirmed": true, "block_height": 101 })),
            false => ok(json!({ "confirmed": false })),
          }
        }
        "/blocks/tip/height" => Response {
          status: 200,
          headers: vec![],
          body: b"101".to_vec(),
        },
        _ => missing(),
      });
    }
    let path = url
      .strip_prefix(ORD)
      .or_else(|| url.strip_prefix(NI))
      .unwrap_or(url);
    let ring = |id: &str, title: &str, sites: Value, asking: Value| {
      ok(
        json!({ "id": id, "number": 9, "height": 80, "owner": mine, "title": title, "updated": 80,
        "members": [], "sites": sites, "asking": asking }),
      )
    };
    Ok(match path {
      p if p == format!("/outputs/{mine}?type=cardinal")
        || p == format!("/outputs/{mine}?type=any") =>
      {
        ok(json!([{
        "address": mine, "confirmations": 3, "indexed": true, "inscriptions": [], "runes": {},
        "outpoint": format!("{}:0", "aa".repeat(32)), "spent": false, "value": 100_000_000 }]))
      }
      p if p.starts_with("/outputs/") => ok(json!([])),
      p if p.starts_with("/output/") => {
        let outpoint = p[8..].replace("%3A", ":");
        ok(
          json!({ "address": mine, "confirmations": 3, "indexed": true, "inscriptions": [], "runes": {},
          "outpoint": outpoint, "spent": false, "value": 100_000_000 }),
        )
      }
      "/blockheight" => ok(json!(100)),
      p if p == format!("/inscription/{MY_ROOT}") => held(MY_ROOT, &mine),
      p if p == format!("/inscription/{ROOT}") => held(ROOT, &theirs),
      p if p == format!("/inscription/{RING_A}") => held(RING_A, &mine),
      p if p == format!("/inscription/{RING_B}") => held(RING_B, &mine),
      p if p == format!("/inscription/{RING_C}") => held(RING_C, &theirs),
      p if p == format!("/inscription/{DIRECTORY}") => held(DIRECTORY, &mine),
      p if p == format!("/content/{COMMIT}") => ok(json!({ "p": "ni", "op": "commit",
        "tree": { "index.html": "i1", "about.html": ABOUT }, "message": "first", "rings": [RING_A] })),
      p if p == format!("/content/{RING_A}") => {
        ok(json!({ "p": "ni", "op": "ring", "title": "Area51", "members": [] }))
      }
      p if p == format!("/content/{RING_B}") => {
        ok(json!({ "p": "ni", "op": "ring", "title": "Athens", "members": [] }))
      }
      p if p == format!("/content/{RING_C}") || p == format!("/content/{UPDATE}") => {
        ok(json!({ "p": "ni", "op": "ring", "title": "Tokyo", "members": [] }))
      }
      // HEAD's files: index.html (its i1) and about.html
      p if p == format!("/content/{}i1", &COMMIT[..64]) => Response {
        status: 200,
        headers: vec![("content-type".into(), "text/html;charset=utf-8".into())],
        body: b"<h1>hi</h1>".to_vec(),
      },
      p if p == format!("/content/{ABOUT}") => Response {
        status: 200,
        headers: vec![("content-type".into(), "text/html;charset=utf-8".into())],
        body: b"about".to_vec(),
      },
      p if p == format!("/content/{DIRECTORY}") => Response {
        status: 200,
        headers: vec![("content-type".into(), "text/html;charset=utf-8".into())],
        body: b"<title>The neighborhoods</title>".to_vec(),
      },
      p if p == format!("/r/children/{MY_ROOT}/inscriptions/0")
        || p == format!("/r/children/{ROOT}/inscriptions/0") =>
      {
        ok(json!({ "children": [{ "id": COMMIT, "height": 95 }], "more": false }))
      }
      // RING_A: maya.ltc listing it back, gone.ltc not; two sites asking, one with a name
      p if p == format!("/ni/api/ring/{RING_A}") => ring(
        RING_A,
        "Area51",
        json!([{ "member": "maya.ltc", "site": MY_ROOT, "listed": true },
          { "member": "gone.ltc", "site": null, "listed": false }]),
        json!([{ "site": ASKING, "name": "new.ltc", "title": "New", "since": 96 },
          { "site": ASKING_TOO, "name": null, "title": null, "since": 97 }]),
      ),
      // RING_B: as many members as the test says, and three sites asking
      p if p == format!("/ni/api/ring/{RING_B}") => {
        let n = *self.b_members.lock().unwrap();
        let sites = (0..n)
          .map(|i| json!({ "member": format!("site{i}.ltc"), "site": null, "listed": true }))
          .collect::<Vec<_>>();
        ring(
          RING_B,
          "Athens",
          json!(sites),
          json!([{ "site": ASKING, "name": "new.ltc", "since": 96 },
            { "site": ASKING_TOO, "name": "two.ltc", "since": 97 },
            { "site": ROOT, "name": "three.ltc", "since": 98 }]),
        )
      }
      p if p == format!("/ni/api/ring/{RING_C}") => ring(RING_C, "Tokyo", json!([]), json!([])),
      _ => missing(),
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

fn change(join: &[&str], leave: &[&str]) -> RingChange {
  RingChange {
    root: MY_ROOT.into(),
    join: join.iter().map(|r| r.to_string()).collect(),
    leave: leave.iter().map(|r| r.to_string()).collect(),
    ..RingChange::default()
  }
}

/// A join is a version of the site with the same files and one more ring: only the commit is inscribed, a child of
/// the root, HEAD's tree by full ids, the other rings kept. A leave takes one out. Refused where it would mean nothing.
#[tokio::test]
async fn a_site_joins_and_leaves_a_ring_with_only_a_commit() {
  let fake = Fake::new();
  let ni = ni(&fake);
  let options = Options::default();

  let plan = ni
    .plan_site_rings(&change(&[RING_B], &[]), &options)
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::SitePublish);
  assert_eq!(plan.inscriptions.len(), 1);
  let commit = &plan.inscriptions[0];
  assert_eq!(
    (commit.op.as_deref(), commit.parent.as_deref()),
    (Some("commit"), Some(MY_ROOT))
  );
  let head_txid = &COMMIT[..64];
  assert_eq!(
    commit.body.as_ref().unwrap(),
    &json!({ "p": "ni", "op": "commit",
      "tree": { "about.html": ABOUT, "index.html": format!("{head_txid}i1") },
      "parent": COMMIT, "message": "Joined Athens", "rings": [RING_A, RING_B] })
  );
  // the root is spent and comes straight back; the commit is the reveal's only new inscription
  let reveal = &plan.txs[1];
  assert_eq!(reveal.role, TxRole::Reveal);
  assert!(reveal.inputs.iter().any(|i| i.kind == InputKind::Parent));
  assert_eq!(reveal.outputs[0].kind, OutputKind::Postage);
  assert_eq!(plan.reused.len(), 2);
  assert_eq!(
    plan.summary[..4],
    [
      format!("Join the webring Athens with {MY_ROOT}"),
      format!("  requests  {RING_B} (Athens)"),
      format!("  keeps     {RING_A}"),
      format!(
        "  files     2 as HEAD has them ({COMMIT}): only the version's commit is inscribed, {} B",
        commit.bytes
      ),
    ]
  );
  // the commit names HEAD's files, the rings and its parent by id: a few hundred bytes, whatever the files weigh
  assert!(commit.bytes < 600, "{}", commit.bytes);

  // leaving the one ring it lists: a version that lists none
  let left = ni
    .plan_site_rings(&change(&[], &[RING_A]), &options)
    .await
    .unwrap();
  let body = left.inscriptions[0].body.as_ref().unwrap();
  assert_eq!(body.get("rings"), None);
  assert_eq!(body["message"], "Left Area51");
  assert_eq!(
    left.summary[0],
    format!("Leave the webring Area51 with {MY_ROOT}")
  );

  // what would change nothing, or isn't a ring, or isn't the wallet's to change
  let refused = async |change: RingChange| {
    ni.plan_site_rings(&change, &options)
      .await
      .unwrap_err()
      .to_string()
  };
  assert!(refused(change(&[RING_A], &[])).await.contains("lists"));
  assert!(
    refused(change(&[], &[RING_B]))
      .await
      .contains("doesn't list")
  );
  assert!(
    refused(change(&[COMMIT], &[]))
      .await
      .contains("not a webring")
  );
  assert!(refused(change(&[UPDATE], &[])).await.contains("update"));
  assert!(refused(change(&[], &[])).await.contains("Which webring"));
  let theirs = RingChange {
    root: ROOT.into(),
    ..change(&[RING_B], &[])
  };
  assert!(refused(theirs).await.contains("can't sign for"));

  // sent: a commit and a reveal
  ni.confirm(&plan).await.unwrap();
  assert_eq!(fake.sent.lock().unwrap().len(), 2);
}

/// A folder published again with no file changed: other rings are a version (the commit alone), the same rings are
/// nothing to publish, and without rings the version keeps HEAD's where asked (`site publish` without --ring).
#[tokio::test]
async fn a_publish_that_changes_only_its_rings() {
  let fake = Fake::new();
  let ni = ni(&fake);
  let options = Options::default();
  let publish = |rings: Option<Vec<String>>, keep_rings: bool| Publish {
    files: [
      (
        "index.html".to_string(),
        SiteFile {
          body: b"<h1>hi</h1>".to_vec(),
          content_type: None,
        },
      ),
      (
        "about.html".to_string(),
        SiteFile {
          body: b"about".to_vec(),
          content_type: None,
        },
      ),
    ]
    .into(),
    root: Some(MY_ROOT.into()),
    rings,
    keep_rings,
    ..Publish::default()
  };
  let joined = ni
    .plan_site_publish(
      &publish(Some(vec![RING_A.into(), RING_B.into()]), false),
      &options,
    )
    .await
    .unwrap();
  assert_eq!(joined.inscriptions.len(), 1);
  assert_eq!(
    joined.inscriptions[0].body.as_ref().unwrap()["rings"],
    json!([RING_A, RING_B])
  );
  assert!(joined.summary.contains(&format!("  requests  {RING_B}")));
  // the same files and HEAD's rings: nothing, whether given or kept
  for request in [
    publish(Some(vec![RING_A.into()]), false),
    publish(None, true),
  ] {
    let err = ni.plan_site_publish(&request, &options).await.unwrap_err();
    assert!(matches!(err, Error::NothingToPublish), "{err}");
  }
  // no rings, none kept: the version leaves the one HEAD lists
  let left = ni
    .plan_site_publish(&publish(None, false), &options)
    .await
    .unwrap();
  assert_eq!(
    left.inscriptions[0].body.as_ref().unwrap().get("rings"),
    None
  );
  assert!(left.summary.contains(&format!("  leaves    {RING_A}")));
}

/// Thirty rings open under the directory in one commit and one reveal: each its own output, each a child of the
/// directory, which is spent once and comes back first. Each body is the launch kit's ring.json, byte for byte.
#[tokio::test]
async fn many_rings_open_under_one_parent_in_one_reveal() {
  let fake = Fake::new();
  let mut ni = ni(&fake);
  ni.set_directory(Some(DIRECTORY.into()));
  let options = Options::default();
  let titles = ["Area51", "Athens", "Heartland"];
  let rings = titles
    .iter()
    .map(|title| NewRing {
      title: title.to_string(),
      members: Vec::new(),
    })
    .collect::<Vec<_>>();
  let plan = ni
    .plan_rings_create(&rings, Some(DIRECTORY), &options)
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RingCreate);
  assert_eq!(plan.txs.len(), 2, "one commit, one reveal");
  let reveal = &plan.txs[1];
  let reveal_txid = reveal.txid.clone();
  assert_eq!(
    reveal
      .inputs
      .iter()
      .filter(|i| i.kind == InputKind::Parent)
      .count(),
    1
  );
  // the directory back first, then a ring an output
  assert_eq!(reveal.outputs.len(), 4);
  assert!(reveal.outputs.iter().all(|o| o.kind == OutputKind::Postage));
  for (k, (inscription, title)) in plan.inscriptions.iter().zip(titles).enumerate() {
    assert_eq!(inscription.id, format!("{reveal_txid}i{k}"));
    assert_eq!(inscription.parent.as_deref(), Some(DIRECTORY));
    assert_eq!(inscription.op.as_deref(), Some("ring"));
    assert_eq!(
      inscription.body.as_ref().unwrap(),
      &json!({ "p": "ni", "op": "ring", "title": title, "members": [] })
    );
  }
  assert_eq!(
    plan.summary[..5],
    [
      "Create 3 webrings in one go, an output each".to_string(),
      format!("  child of  {DIRECTORY} (the directory: featured on start pages)"),
      "  i0       Area51".into(),
      "  i1       Athens".into(),
      "  i2       Heartland".into(),
    ]
  );
  // the bytes the launch kit wrote for each ring are what is inscribed
  let kit =
    std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/launch-kit/rings");
  if let Ok(area51) = std::fs::read(kit.join("area51/ring.json")) {
    assert_eq!(
      area51,
      encode_op(&ring_op("Area51", Vec::new()).unwrap()).unwrap()
    );
    assert_eq!(plan.inscriptions[0].bytes, area51.len());
  }

  // one ring alone, with no members: the plan it always was
  let one = ni
    .plan_ring_create("Area51", &[], Some(DIRECTORY), &options)
    .await
    .unwrap();
  assert_eq!(one.summary[0], "Create the webring \"Area51\"");
  assert_eq!(
    one.summary[2],
    "  members   open to any site that lists this neighborhood"
  );
  // a ring under a ring would be its update
  let under = ni
    .plan_rings_create(&rings, Some(RING_A), &options)
    .await
    .unwrap_err();
  assert!(under.to_string().contains("update"), "{under}");
  ni.confirm(&plan).await.unwrap();
}

/// The keeper reads the mirror's sites asking to join and lists them after the ring's members, by a name when the
/// mirror knows one, else by root; many rings in one reveal, each update a child of its own ring.
#[tokio::test]
async fn a_keeper_adds_the_sites_asking_many_rings_at_once() {
  let fake = Fake::new();
  let ni = ni(&fake);
  let options = Options::default();

  let selected = ni
    .ring_keeping_selected(RING_A, &[ASKING.into()])
    .await
    .unwrap();
  assert_eq!(selected.adds, [ASKING]);
  assert_eq!(selected.members, ["maya.ltc", "gone.ltc"]);
  assert!(
    ni.ring_keeping_selected(RING_A, &[ASKING.into(), UPDATE.into()])
      .await
      .is_err()
  );
  let a = ni.ring_keeping(RING_A).await.unwrap();
  assert_eq!(
    a,
    Keeping {
      ring: RING_A.into(),
      title: "Area51".into(),
      owner: Some(wallet(18).receive(0).address),
      members: vec!["maya.ltc".into(), "gone.ltc".into()],
      adds: vec!["new.ltc".into(), ASKING_TOO.into()],
      left_out: Vec::new(),
      not_back: vec!["gone.ltc".into()],
    }
  );
  *fake.b_members.lock().unwrap() = 1;
  let b = ni.ring_keeping(RING_B).await.unwrap();
  assert_eq!(b.adds, ["new.ltc", "two.ltc", "three.ltc"]);

  let plan = ni
    .plan_ring_keep(&[a.clone(), b.clone()], &options)
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::RingUpdate);
  assert_eq!(plan.txs.len(), 2, "both rings in one commit and reveal");
  let reveal = &plan.txs[1];
  assert_eq!(
    reveal
      .inputs
      .iter()
      .filter(|i| i.kind == InputKind::Parent)
      .count(),
    2
  );
  assert_eq!(
    plan
      .inscriptions
      .iter()
      .map(|i| (i.parent.clone().unwrap(), i.body.clone().unwrap()))
      .collect::<Vec<_>>(),
    [
      (
        RING_A.to_string(),
        json!({ "p": "ni", "op": "ring", "title": "Area51",
          "members": ["maya.ltc", "gone.ltc", "new.ltc", ASKING_TOO] })
      ),
      (
        RING_B.to_string(),
        json!({ "p": "ni", "op": "ring", "title": "Athens",
          "members": ["site0.ltc", "new.ltc", "two.ltc", "three.ltc"] })
      ),
    ]
  );
  assert_eq!(
    plan.summary[0],
    "Keep 2 webrings in one go: add the sites asking to join"
  );
  assert_eq!(
    plan.summary[1],
    format!("  {RING_A}  Area51: adds new.ltc, {ASKING_TOO} (2 → 4 members)")
  );

  // a full ring takes what fits, and says where the rest go
  *fake.b_members.lock().unwrap() = MOST_RING_MEMBERS - 1;
  let full = ni.ring_keeping(RING_B).await.unwrap();
  assert_eq!(full.adds, ["new.ltc"]);
  assert_eq!(full.left_out, ["two.ltc", "three.ltc"]);
  assert_eq!(full.suburb(), "Athens Porch");
  let plan = ni
    .plan_ring_keep(std::slice::from_ref(&full), &options)
    .await
    .unwrap();
  assert_eq!(plan.inscriptions.len(), 1);
  assert_eq!(
    plan.inscriptions[0].body.as_ref().unwrap()["members"]
      .as_array()
      .unwrap()
      .len(),
    MOST_RING_MEMBERS
  );
  assert!(
    plan
      .summary
      .iter()
      .any(|line| line.contains("2 more asking wait for a suburb ring (\"Athens Porch\")")),
    "{:?}",
    plan.summary
  );
  *fake.b_members.lock().unwrap() = MOST_RING_MEMBERS;
  let over = ni.ring_keeping(RING_B).await.unwrap();
  assert!(over.adds.is_empty());
  let err = ni
    .plan_ring_keep(&[over], &options)
    .await
    .unwrap_err()
    .to_string();
  assert!(
    err.contains("full") && err.contains("Athens Porch"),
    "{err}"
  );

  // nobody asking is no plan; a ring held elsewhere can't be updated
  let quiet = ni.ring_keeping(RING_C).await.unwrap();
  assert!(
    ni.plan_ring_keep(std::slice::from_ref(&quiet), &options)
      .await
      .unwrap_err()
      .to_string()
      .contains("No site is asking")
  );
  let theirs = Keeping {
    adds: vec!["new.ltc".into()],
    ..quiet
  };
  assert!(
    ni.plan_ring_keep(&[theirs], &options)
      .await
      .unwrap_err()
      .to_string()
      .contains("can't sign for")
  );
  // a ring's update is not a ring to keep
  assert!(ni.ring_keeping(UPDATE).await.is_err());

  // sent, a keep waits for its block: the mirror would still show the old list, and a second keep would restate it
  let plan = ni
    .plan_ring_keep(std::slice::from_ref(&a), &options)
    .await
    .unwrap();
  ni.confirm(&plan).await.unwrap();
  assert!(ni.ring_change_on_its_way().await.unwrap());
  let waiting = ni
    .plan_ring_keep(std::slice::from_ref(&a), &options)
    .await
    .unwrap_err()
    .to_string();
  assert!(waiting.contains("isn't in a block yet"), "{waiting}");
  // in a block: the journal is moved on from what the chain says, and the next keep goes ahead
  *fake.mined.lock().unwrap() = true;
  assert!(!ni.ring_change_on_its_way().await.unwrap());
  assert!(
    ni.plan_ring_keep(std::slice::from_ref(&a), &options)
      .await
      .is_ok()
  );
}

/// The caps ni-core uses are the protocol's (ni-protocol's MAX_MEMBERS).
#[test]
fn a_ring_lists_at_most_a_thousand() {
  let members = |n: usize| (0..n).map(|i| format!("s{i}.ltc")).collect::<Vec<_>>();
  assert!(ring_op("Full", members(MOST_RING_MEMBERS)).is_ok());
  assert!(ring_op("Over", members(MOST_RING_MEMBERS + 1)).is_err());
}
