// Browsing without a network (browse.rs): a fake ord and mirror answer from memory, with a switch that takes them
// out of reach. Go to's places resolved (a site and its versions, a file, a pin by number and by commit, names free,
// pending and without a site, a webring and its links, an inscription by number, an owner); files fetched once and
// kept; the last answers when the mirror is out of reach; each site served from its own origin, with recursion, the
// mirror's API and links to other sites; the mirror's lists; bookmarks and history per network.

use {
  async_trait::async_trait,
  ni_core::{
    Endpoints, Network,
    browse::{BookmarkUpdate, TargetKind, origin_host},
    http::{Http, Request, Response},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions},
    store::{Clock, MemStore, Store},
  },
  serde_json::{Value, json},
  std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicUsize, Ordering},
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ORD: &str = "http://ord.test";
const NI: &str = "http://ni.test";
const PLAYGROUND: &str = "http://play.test";
/// maya.ltc's site: two versions; v2 adds about.html
const ROOT: &str = "1111111111111111111111111111111111111111111111111111111111111111i0";
const V1: &str = "2222222222222222222222222222222222222222222222222222222222222222i0";
const V2: &str = "3333333333333333333333333333333333333333333333333333333333333333i0";
const INDEX1: &str = "2222222222222222222222222222222222222222222222222222222222222222i1";
const INDEX2: &str = "3333333333333333333333333333333333333333333333333333333333333333i1";
const ABOUT: &str = "3333333333333333333333333333333333333333333333333333333333333333i2";
const CSS: &str = "2222222222222222222222222222222222222222222222222222222222222222i2";
const MAYA: &str = "4444444444444444444444444444444444444444444444444444444444444444i0";
const RING: &str = "5555555555555555555555555555555555555555555555555555555555555555i0";
const BOB: &str = "6666666666666666666666666666666666666666666666666666666666666666i0";
const CAROL: &str = "7777777777777777777777777777777777777777777777777777777777777777i0";
/// a page inscribed on its own, #5
const DIRECTORY: &str = "d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1i0";
const OTHER_DIRECTORY: &str = "d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2i0";
const LONE: &str = "8888888888888888888888888888888888888888888888888888888888888888i0";
/// Bitcoin's inscription #0: the mirror has it only through its --proxy (ord's own page isn't proxied)
const SATOSHI: &str = "6fb976ab49dcec017f1e201e84395983204ae1a7c2abf7ced0a85d692e442799i0";
const SATOSHI_HOLDER: &str = "bc1pd96xzyue7yvjf24cmu07xasezg3jpm5tyfem4txad5ke2jas4m7qkhe7dy";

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

#[derive(Default)]
struct Fake {
  empty_ring: bool,
  down: AtomicBool,
  contents: AtomicUsize,
  asked: Mutex<Vec<String>>,
  /// what the playground's API says its directory is
  playground_directory: Mutex<Option<String>>,
}

fn ok(body: Value) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), "application/json".into())],
    body: serde_json::to_vec(&body).unwrap(),
  }
}

fn content(content_type: &str, body: &str) -> Response {
  Response {
    status: 200,
    headers: vec![("content-type".into(), content_type.into())],
    body: body.as_bytes().to_vec(),
  }
}

fn missing() -> Response {
  Response {
    status: 404,
    headers: vec![],
    body: br#"{"error":"not found"}"#.to_vec(),
  }
}

fn version(id: &str, number: u64, height: u32, message: &str, tree: Value) -> Value {
  json!({ "id": id, "number": number, "height": height, "message": message, "parent": null, "rings": [RING],
    "tree": tree })
}

#[async_trait]
impl Http for Fake {
  async fn send(&self, request: Request) -> ni_core::Result<Response> {
    if self.down.load(Ordering::Relaxed) {
      return Err(ni_core::Error::Unreachable {
        url: request.url.clone(),
        reason: "no connection".into(),
      });
    }
    let mine = wallet(18).receive(0).address;
    let theirs = wallet(19).receive(0).address;
    let url = request.url.as_str();
    let path = url
      .strip_prefix(ORD)
      .or_else(|| url.strip_prefix(NI))
      .unwrap_or(url)
      .to_string();
    self.asked.lock().unwrap().push(path.clone());
    let held = |id: &str, address: &str, content_type: &str, parents: Value| {
      ok(
        json!({ "id": id, "address": address, "satpoint": format!("{}:0:0", &id[..64]), "value": 10_000,
        "height": 100, "number": 5, "content_type": content_type, "parents": parents }),
      )
    };
    let tree1 = json!({ "index.html": INDEX1, "style.css": CSS });
    let tree2 = json!({ "index.html": INDEX2, "about.html": ABOUT, "style.css": CSS });
    let versions = json!([
      { "id": V1, "number": 1, "height": 100, "message": "first" },
      { "id": V2, "number": 2, "height": 110, "message": "about page" }]);
    if path.starts_with("/content/") {
      self.contents.fetch_add(1, Ordering::Relaxed);
    }
    Ok(match path.as_str() {
      "/blockheight" => content("text/plain", "120"),
      "/ni/api/status" => ok(json!({ "chain": "regtest", "height": 118 })),
      p if p.starts_with("/r/blockinfo/") => {
        let height = p["/r/blockinfo/".len()..].parse::<u64>().unwrap();
        ok(
          json!({ "hash": format!("{height:064x}"), "height": height, "timestamp": 1_793_000_000 + height * 150,
          "transaction_count": 1, "min_fee_rate": 0, "max_fee_rate": 0, "average_fee_rate": 0,
          "feerate_percentiles": [0, 0, 0, 0, 0], "total_fee": 0, "subsidy": 0 }),
        )
      }
      "/r/blockheight" => content("application/json", "120"),
      // names
      "/ni/api/name/maya.ltc" => ok(json!({ "name": "maya.ltc",
        "registration": { "id": MAYA, "owner": mine, "height": 90 }, "set": { "id": "x", "site": ROOT } })),
      "/ni/api/name/bob.ltc" => ok(json!({ "name": "bob.ltc",
        "registration": { "id": BOB, "owner": theirs, "height": 117 } })),
      "/ni/api/name/carol.ltc" => ok(json!({ "name": "carol.ltc",
        "registration": { "id": CAROL, "owner": theirs, "height": 50 } })),
      // maya's site
      p if p == format!("/ni/api/site/{ROOT}") => {
        ok(json!({ "root": ROOT, "owner": mine, "versions": versions,
        "version": version(V2, 2, 110, "about page", tree2) }))
      }
      p if p == format!("/ni/api/site/{ROOT}?v=1") => ok(json!({ "root": ROOT, "owner": mine,
        "versions": versions, "version": version(V1, 1, 100, "first", tree1) })),
      p if p == format!("/ni/api/site/{ROOT}?v=2") => ok(json!({ "root": ROOT, "owner": mine,
        "versions": versions, "version": version(V2, 2, 110, "about page", tree2) })),
      p if p == format!("/ni/api/site/{ROOT}/rings") => ok(json!({ "site": ROOT, "rings": [
        { "id": RING, "title": "Area 51", "members": 2, "member": true, "prev": "maya.ltc", "next": "maya.ltc" }] })),
      p if p == format!("/inscription/{V1}") => held(V1, &mine, "application/json", json!([ROOT])),
      p if p == format!("/content/{V1}") => content(
        "application/json",
        &json!({ "p": "ni", "op": "commit", "tree": { "index.html": "i1", "style.css": "i2" } })
          .to_string(),
      ),
      p if p == format!("/content/{INDEX1}") => content(
        "text/html;charset=utf-8",
        "<title>Maya's Corner</title><p>version one",
      ),
      p if p == format!("/content/{INDEX2}") => content(
        "text/html;charset=utf-8",
        "<html><title>Maya&#39;s Corner</title><a href=\"/ni/bob.ltc/\">Bob</a> <a href=about.html>me</a>",
      ),
      p if p == format!("/content/{ABOUT}") => content("text/html", "<title>About Maya</title>"),
      p if p == format!("/content/{CSS}") => content("text/css", "body { color: navy }"),
      "/ni/api/rings?limit=1000" if self.empty_ring => ok(
        json!({ "rings": [{ "id": RING, "number": 9, "height": 80, "title": "Open Source",
        "members": 0, "updated": 80 }], "more": false }),
      ),
      p if self.empty_ring && p == format!("/ni/api/ring/{RING}") => ok(
        json!({ "id": RING, "number": 9, "height": 80, "title": "Open Source", "updated": 80,
        "owner": theirs, "members": [], "asking": [], "sites": [] }),
      ),
      // a ring (by its id or its number: the sites in it, one asking to join, its own list), its links' members, and an
      // inscription by number
      p if p == format!("/ni/api/ring/{RING}") || p == "/ni/api/ring/9" => ok(
        json!({ "id": RING, "number": 9, "height": 80, "title": "Area 51", "updated": 80,
        "owner": theirs, "update": null,
        "members": [{ "site": ROOT, "name": "maya.ltc", "title": "Maya's Corner" }],
        "asking": [{ "site": LONE, "name": null, "title": "A lone page", "since": 104 }],
        "sites": [{ "member": "maya.ltc", "site": ROOT, "listed": true },
                  { "member": "zork.ltc", "site": null, "listed": false }] }),
      ),
      "/ni/api/rings?limit=1000" => ok(
        json!({ "rings": [{ "id": RING, "number": 9, "height": 80, "title": "Area 51",
        "members": 2, "updated": 80 }], "more": false }),
      ),
      // the playground's settings: its faucet, and its directory when the seed made one
      p if p == format!("{PLAYGROUND}/playground") => {
        let mut settings = json!({ "network": "regtest", "height": 120,
          "faucet": { "address": mine, "amount": 5_000_000, "cooldown": 3600 } });
        if let Some(directory) = self.playground_directory.lock().unwrap().clone() {
          settings["directory"] = directory.into();
        }
        ok(settings)
      }
      // two directories: one whose children hold the ring, one with other children only
      p if p == format!("/r/children/{DIRECTORY}/inscriptions/0") => {
        ok(json!({ "children": [{ "id": RING, "height": 80 }], "more": false }))
      }
      p if p == format!("/r/children/{OTHER_DIRECTORY}/inscriptions/0") => {
        ok(json!({ "children": [{ "id": LONE, "height": 104 }], "more": false }))
      }
      "/inscription/5" => ok(json!({ "id": LONE, "number": 5 })),
      p if p == format!("/inscription/{LONE}") => held(LONE, &theirs, "text/html", json!([])),
      p if p == format!("/r/inscription/{SATOSHI}") => ok(json!({
        "charms": [], "content_type": "image/png", "content_length": 793, "delegate": null, "fee": 322,
        "height": 767430, "id": SATOSHI, "number": 0,
        "output": "717d25914a1191c30f4c1d709e3ec0e1fab79cc7bf92cd12a93bed68db63416a:0", "sat": 1252201400444387u64,
        "satpoint": "717d25914a1191c30f4c1d709e3ec0e1fab79cc7bf92cd12a93bed68db63416a:0:0",
        "timestamp": 1671049920, "value": 606, "address": SATOSHI_HOLDER
      })),
      p if p == format!("/content/{LONE}") => {
        content("text/html", "<title>A lone page</title>hello")
      }
      p if p == format!("/ni/api/owner/{mine}") => ok(json!({ "address": mine,
        "names": [{ "name": "maya.ltc", "id": MAYA }], "sites": [ROOT], "rings": [], "indexed": true })),
      p if p == format!("/ni/api/owner/{theirs}") => ok(json!({ "address": theirs,
        "names": [{ "name": "carol.ltc", "id": CAROL }], "sites": [], "rings": [RING], "indexed": true })),
      // the lists
      "/ni/api/new?limit=40" => ok(json!({ "items": [
        { "kind": "version", "id": V2, "height": 110, "time": 1_793_016_500, "site": ROOT, "version": 2,
          "message": "about page", "names": ["maya.ltc"], "title": "Maya's Corner" },
        { "kind": "ring", "id": RING, "height": 80, "time": 1_793_012_000, "ring": RING, "update": false,
          "title": "Area 51", "members": 2 },
        { "kind": "site", "id": V1, "height": 100, "time": 1_793_015_000, "site": ROOT, "version": 1,
          "message": "first", "names": ["maya.ltc"], "title": "Maya's Corner" }], "more": false })),
      "/ni/api/random?not=maya.ltc" => missing(),
      p if p.starts_with("/ni/api/random") => ok(
        json!({ "site": ROOT, "name": "maya.ltc", "names": ["maya.ltc"],
        "version": 2, "height": 110 }),
      ),
      "/ni/api/search?q=maya&limit=20" => ok(
        json!({ "q": "maya", "names": [{ "name": "maya.ltc", "site": ROOT }],
        "sites": [{ "site": ROOT, "names": ["maya.ltc"], "title": "Maya's Corner", "version": 2 }],
        "rings": [] }),
      ),
      p if p.starts_with("/ni/api/search?q=area") => {
        ok(json!({ "q": "area", "names": [], "sites": [],
        "rings": [{ "id": RING, "number": 9, "title": "Area 51", "members": 2 }] }))
      }
      p if p.starts_with("/ni/api/search?q=zed") || p.starts_with("/ni/api/search?q=ze&") => ok(
        json!({ "names": [{ "name": "zed.lits", "site": ROOT }, { "name": "zen.ltc", "site": null }],
          "sites": [], "rings": [] }),
      ),
      p if p.starts_with("/ni/api/guestbook/maya.ltc") => {
        ok(json!({ "site": ROOT, "name": "maya.ltc",
        "rules": { "id": null, "signers": "anyone", "hide": [] }, "count": 2, "hidden": 0, "more": false,
        "entries": [
          { "id": "e2", "height": 112, "time": 1_793_016_800, "name": null, "message": "Hi from nowhere" },
          { "id": "e1", "height": 111, "time": 1_793_016_650, "name": "carol.ltc", "message": "Love it" }] }))
      }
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

fn ni(fake: &Arc<Fake>, store: &Arc<MemStore>, network: Network) -> Ni {
  let ni = Ni::new(NiOptions {
    network,
    endpoints: Endpoints {
      ord: Some(ORD.into()),
      indexer: Some(NI.into()),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    },
    rpc_auth: None,
    store: store.clone(),
    http: fake.clone(),
    clock: Arc::new(Frozen),
  })
  .unwrap();
  if network == Network::Regtest {
    ni.unlock_with(wallet(18)).unwrap();
  }
  ni
}

/// A name with no site has no page to load.
async fn bob_url(ni: &Ni) -> Option<String> {
  ni.resolve("bob.ltc").await.unwrap().url
}

#[tokio::test]
async fn places_resolved_through_the_mirror() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(&fake, &store, Network::Regtest);

  // a name's site, newest version: its page, title, versions, webrings and holder
  let t = ni.resolve(" Maya.LTC ").await.unwrap();
  let json = serde_json::to_value(&t).unwrap();
  assert_eq!(t.kind, TargetKind::Site);
  assert_eq!(t.location, "maya.ltc");
  assert_eq!(t.title.as_deref(), Some("Maya's Corner"));
  assert_eq!(
    json["ids"],
    json!({ "registration": MAYA, "root": ROOT, "commit": V2, "file": INDEX2 })
  );
  assert_eq!(
    json["version"],
    json!({ "number": 2, "of": 2, "height": 110, "message": "about page",
    "at": "2026-10-26T12:08:20.000Z" })
  );
  assert_eq!(
    json["history"][0],
    json!({ "number": 1, "commit": V1, "height": 100, "message": "first",
    "at": "2026-10-26T11:43:20.000Z" })
  );
  assert_eq!(json["rings"], json!([RING]));
  assert_eq!(
    json["owner"],
    json!({ "address": wallet(18).receive(0).address, "name": "maya.ltc" })
  );
  assert_eq!((t.yours, t.height, t.behind), (true, 118, 2));
  assert_eq!(
    t.url.as_deref(),
    Some("nisite://maya-ltc/"),
    "the page, in its own origin"
  );
  assert!(json.get("pinned").is_none() && json.get("missing").is_none());

  // a file, another page, a page that isn't there, a version by number and by its commit
  let css = ni.resolve("maya.ltc/style.css").await.unwrap();
  assert_eq!(
    (css.kind, css.ids.file.as_deref()),
    (TargetKind::File, Some(CSS))
  );
  assert_eq!(css.title.as_deref(), Some("Maya's Corner"));
  let about = ni.resolve("ni://maya.ltc/about.html").await.unwrap();
  assert_eq!(
    (about.kind, about.title.as_deref()),
    (TargetKind::Site, Some("About Maya"))
  );
  let gone = ni.resolve("maya.ltc/nope.html").await.unwrap();
  assert_eq!((gone.missing, gone.ids.file), (Some(true), None));
  let v1 = ni.resolve("maya.ltc@1/").await.unwrap();
  assert_eq!(
    (v1.location.as_str(), v1.pinned, v1.ids.file.as_deref()),
    ("maya.ltc@1/", Some(true), Some(INDEX1))
  );
  assert_eq!(v1.version.as_ref().map(|v| (v.number, v.of)), Some((1, 2)));
  let by_block = ni.resolve("maya.ltc@h105/about.html").await.unwrap();
  assert_eq!(
    (by_block.missing, by_block.version.map(|v| v.number)),
    (Some(true), Some(1))
  );
  assert_eq!(v1.url.as_deref(), Some("nisite://maya-ltc/@1/"));
  let by_commit = ni.resolve(V1).await.unwrap();
  assert_eq!(
    (by_commit.location.as_str(), by_commit.pinned),
    (V1, Some(true))
  );
  assert_eq!(by_commit.ids.file.as_deref(), Some(INDEX1));
  assert_eq!(
    by_commit.url,
    Some(format!("nisite://{}/@1/", origin_host(ROOT).unwrap()))
  );
  assert_eq!(bob_url(&ni).await, None);

  // names: someone's, claimed a block ago, and one with no site (both theirs at once), and a free one with lived-in
  // names close to it
  let bob = ni.resolve("bob.ltc").await.unwrap();
  assert_eq!((bob.kind, bob.yours), (TargetKind::Name, false));
  let carol = ni.resolve("carol.ltc").await.unwrap();
  assert_eq!(carol.kind, TargetKind::Name);
  let zed = ni.resolve("zed.ltc").await.unwrap();
  assert_eq!((zed.kind, zed.claimable), (TargetKind::Free, true));
  assert_eq!(zed.nearby, Some(vec!["zed.lits".to_string()]));

  // a webring, its links, an inscription by number, an owner, the browser's own pages and the old web
  let ring = ni.resolve(RING).await.unwrap();
  assert_eq!(
    (ring.kind, ring.title.as_deref(), ring.location.as_str()),
    (TargetKind::Ring, Some("Area 51 webring"), "ring:9")
  );
  assert_eq!(ring.owner.unwrap().name.as_deref(), Some("carol.ltc"));
  // the bar's ring:<number> is the same ring
  let by_number = ni.resolve("ring:9").await.unwrap();
  assert_eq!(
    (by_number.kind, by_number.ids.ring.as_deref()),
    (TargetKind::Ring, Some(RING))
  );
  let next = ni
    .resolve(&format!("ring/{RING}/next?from=maya.ltc"))
    .await
    .unwrap();
  assert_eq!(next.location, "maya.ltc");
  let listed = ni.resolve(&format!("/ni/ring/{RING}/list")).await.unwrap();
  assert_eq!(listed.kind, TargetKind::Ring);
  let lone = ni.resolve("#5").await.unwrap();
  assert_eq!(
    (lone.kind, lone.title.as_deref()),
    (TargetKind::Inscription, Some("A lone page"))
  );
  assert_eq!(lone.tree.unwrap()["index.html"], LONE);
  // Bitcoin's, through the mirror's --proxy: shown, and said to be Bitcoin's; this chain's names aren't asked of it
  let satoshi = ni.resolve(SATOSHI).await.unwrap();
  assert_eq!(
    (satoshi.kind, satoshi.chain.as_deref(), satoshi.missing),
    (TargetKind::Inscription, Some("bitcoin"), None)
  );
  assert_eq!(satoshi.content_type.as_deref(), Some("image/png"));
  let holder = satoshi.owner.unwrap();
  assert_eq!(
    (holder.address.as_str(), holder.name),
    (SATOSHI_HOLDER, None)
  );
  assert!(!satoshi.yours);
  let info = ni.file_info(SATOSHI).await.unwrap().unwrap();
  assert_eq!(
    (info.chain.as_deref(), info.value, info.time),
    (Some("bitcoin"), Some(606), Some(1671049920))
  );
  // on neither chain: missing, as before
  let nowhere = ni.resolve(OTHER_DIRECTORY).await.unwrap();
  assert_eq!((nowhere.missing, nowhere.chain), (Some(true), None));
  assert_eq!(ni.file_info(OTHER_DIRECTORY).await.unwrap(), None);
  assert_eq!(
    serde_json::to_value(ni.resolve(LONE).await.unwrap())
      .unwrap()
      .get("chain"),
    None,
    "this chain's own say nothing of a chain"
  );
  let owner = ni.resolve(&wallet(18).receive(0).address).await.unwrap();
  assert_eq!(owner.kind, TargetKind::Address);
  assert_eq!(owner.holds.unwrap().names, ["maya.ltc"]);
  assert!(owner.yours);
  let home = ni.resolve("about:").await.unwrap();
  assert_eq!(
    (home.kind, home.title.as_deref()),
    (TargetKind::About, Some("The New Internet"))
  );
  let web = ni.resolve("https://example.com/").await.unwrap();
  assert_eq!(web.kind, TargetKind::Web);
}

#[tokio::test]
async fn files_kept_and_the_mirror_out_of_reach() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(&fake, &store, Network::Regtest);

  let page = ni.fetch("maya.ltc").await.unwrap();
  assert_eq!((page.id.as_str(), page.from.as_str()), (INDEX2, "mirror"));
  assert!(page.text.unwrap().contains("Maya&#39;s Corner"));
  let css = ni.fetch(CSS).await.unwrap();
  assert_eq!(
    (css.content_type.as_str(), css.text.as_deref()),
    ("text/css", Some("body { color: navy }"))
  );
  assert_eq!(css.base64, "Ym9keSB7IGNvbG9yOiBuYXZ5IH0=");
  let fetched = fake.contents.load(Ordering::Relaxed);
  ni.fetch(CSS).await.unwrap();
  assert_eq!(
    fake.contents.load(Ordering::Relaxed),
    fetched,
    "kept: a content never changes"
  );
  // kept on this computer too: a new Ni on the same home has it without asking
  let again = self::ni(&fake, &store, Network::Regtest);
  again.fetch(CSS).await.unwrap();
  assert_eq!(fake.contents.load(Ordering::Relaxed), fetched);
  assert!(
    store
      .read(&format!("cache/regtest/app/{CSS}"))
      .unwrap()
      .is_some()
  );
  // apart by the site that asked: maya's page came to its own copy, and the index says how big it is
  assert!(
    store
      .read(&format!("cache/regtest/maya-ltc/{INDEX2}"))
      .unwrap()
      .is_some()
  );
  let index =
    serde_json::from_slice::<Value>(&store.read("cache/regtest/index.json").unwrap().unwrap())
      .unwrap();
  assert!(
    index[format!("maya-ltc/{INDEX2}")]["bytes"]
      .as_u64()
      .unwrap()
      > 0
  );

  // out of reach: the last answer for the place, its files from this computer, marked as the copy they are
  fake.down.store(true, Ordering::Relaxed);
  let t = ni.resolve("maya.ltc").await.unwrap();
  assert_eq!(
    (t.kind, t.ids.file.as_deref()),
    (TargetKind::Site, Some(INDEX2))
  );
  let about = ni.resolve("maya.ltc/about.html").await.unwrap();
  assert_eq!(about.ids.file.as_deref(), Some(ABOUT));
  let copy = ni.fetch("maya.ltc").await.unwrap();
  assert_eq!(
    (
      copy.id.as_str(),
      copy.from.as_str(),
      copy.fetched_at.as_str()
    ),
    (INDEX2, "cache", "2026-10-31T09:41:07.123Z")
  );
  let never = ni.resolve("carol.ltc/about.html").await.unwrap_err();
  assert_eq!(never.code(), "network");
  let unseen = ni.fetch(LONE).await.unwrap_err();
  assert_eq!(unseen.code(), "network");
  // back: the next answer from the mirror says so
  fake.down.store(false, Ordering::Relaxed);
  ni.resolve("maya.ltc").await.unwrap();
  assert_eq!(ni.fetch(INDEX2).await.unwrap().from, "mirror");
  assert_eq!(ni.fetch("carol.ltc").await.unwrap_err().code(), "not-found");
}

#[tokio::test]
async fn each_site_served_from_its_own_origin() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(&fake, &store, Network::Regtest);
  let text = |served: &ni_core::browse::Served| String::from_utf8(served.body.clone()).unwrap();

  let index = ni.serve("nisite://maya-ltc/").await;
  assert_eq!(
    (index.status, index.content_type.as_str(), index.immutable),
    (200, "text/html;charset=utf-8", false)
  );
  assert!(text(&index).contains("Maya&#39;s Corner"));
  assert_eq!(
    text(&ni.serve("nisite://maya-ltc/about.html").await),
    "<title>About Maya</title>"
  );
  // a name's pin changes meaning when the name points elsewhere; a version of a root never does
  let pinned = ni.serve("nisite://maya-ltc/@1/").await;
  assert!(!pinned.immutable && text(&pinned).contains("version one"));
  let root = origin_host(ROOT).unwrap();
  assert!(ni.serve(&format!("nisite://{root}/@1/")).await.immutable);
  assert!(!ni.serve(&format!("nisite://{root}/@h115/")).await.immutable);
  assert_eq!(
    ni.serve("nisite://maya-ltc/@1/about.html").await.status,
    404
  );
  assert_eq!(
    ni.serve("nisite://maya-ltc/style.css?x=1#top")
      .await
      .content_type,
    "text/css"
  );
  // recursion and the mirror's answers, as pages ask for them on any mirror; opened as pages, anything inscribed
  // gets an origin of its own
  let file = ni.serve(&format!("nisite://maya-ltc/content/{LONE}")).await;
  assert_eq!(
    (file.status, file.immutable, file.sandboxed),
    (200, true, true)
  );
  let height = ni.serve("nisite://maya-ltc/r/blockheight").await;
  assert_eq!((text(&height).as_str(), height.sandboxed), ("120", true));
  assert!(!index.sandboxed);
  // each site's copy is its own, so a page can't time whether another site's was seen; and what a page loads from
  // /content/ isn't kept on disk
  let asked = fake.contents.load(Ordering::Relaxed);
  ni.serve(&format!("nisite://maya-ltc/content/{LONE}")).await;
  assert_eq!(fake.contents.load(Ordering::Relaxed), asked);
  ni.serve(&format!("nisite://bob-ltc/content/{LONE}")).await;
  assert_eq!(fake.contents.load(Ordering::Relaxed), asked + 1);
  assert!(
    store
      .read(&format!("cache/regtest/maya-ltc/{LONE}"))
      .unwrap()
      .is_none()
  );
  assert_eq!(ni.serve("nisite://not a host/content/x").await.status, 404);
  let book = ni
    .serve("nisite://maya-ltc/ni/api/guestbook/maya.ltc")
    .await;
  assert_eq!(
    serde_json::from_slice::<Value>(&book.body).unwrap()["count"],
    2
  );
  // links to other sites move the frame to their own origin; a site by its root has one too
  let to_bob = text(&ni.serve("nisite://maya-ltc/ni/bob.ltc@2/x.html?y=1").await);
  assert!(
    to_bob.contains("url=nisite://bob-ltc/@2/x.html?y=1"),
    "{to_bob}"
  );
  let next = text(
    &ni
      .serve(&format!(
        "nisite://maya-ltc/ni/ring/{RING}/next?from=maya.ltc"
      ))
      .await,
  );
  assert!(next.contains("url=nisite://maya-ltc/"), "{next}");
  let list = text(
    &ni
      .serve(&format!("nisite://maya-ltc/ni/ring/{RING}/list"))
      .await,
  );
  assert!(list.contains("Area 51") && list.contains("nisite://maya-ltc/"));
  let by_root = ni
    .serve(&format!(
      "nisite://{}/about.html",
      origin_host(ROOT).unwrap()
    ))
    .await;
  assert_eq!(text(&by_root), "<title>About Maya</title>");
  assert_eq!(
    ni.serve(&format!("nisite://{}/", origin_host(LONE).unwrap()))
      .await
      .status,
    200
  );
  // where the Go to bar says a frame is, from its URL; nothing for what isn't a page
  assert_eq!(
    ni.location_of("nisite://maya-ltc/@2/about.html").as_deref(),
    Some("maya.ltc@2/about.html")
  );
  assert_eq!(
    ni.location_of("nisite://maya-ltc/photos/").as_deref(),
    Some("maya.ltc/photos/")
  );
  assert_eq!(
    ni.location_of(&format!("nisite://{}/", origin_host(ROOT).unwrap()))
      .as_deref(),
    Some(ROOT)
  );
  assert_eq!(
    ni.location_of(&format!("nisite://maya-ltc/content/{LONE}")),
    None
  );
  assert_eq!(ni.location_of("nisite://maya-ltc/ni/bob.ltc/"), None);
  assert_eq!(ni.location_of("https://maya-ltc/"), None);
  // nothing there
  assert_eq!(ni.serve("nisite://carol-ltc/").await.status, 404);
  assert_eq!(
    ni.serve("nisite://maya-ltc/../wallet.json").await.status,
    404
  );
  // decoded, these would climb out of /r/ and /ni/api/ to any path of the mirror: nothing is asked for them
  for url in [
    "nisite://maya-ltc/r/..%2F..%2Fstatus",
    "nisite://maya-ltc/ni/api/%2E%2E%2Fstatus",
    "nisite://maya-ltc/r/..%5Cstatus",
  ] {
    assert_eq!(ni.serve(url).await.status, 404, "{url}");
  }
  assert!(
    !fake
      .asked
      .lock()
      .unwrap()
      .iter()
      .any(|path| path.contains("status") && path.contains(".."))
  );
  assert_eq!(ni.serve("http://maya-ltc/").await.status, 404);
  // out of reach: the site as this computer last saw it
  ni.resolve("maya.ltc").await.unwrap();
  fake.down.store(true, Ordering::Relaxed);
  let fresh = self::ni(&fake, &store, Network::Regtest);
  assert!(text(&fresh.serve("nisite://maya-ltc/").await).contains("Maya&#39;s Corner"));
  assert_eq!(
    fresh.serve("nisite://maya-ltc/r/blockheight").await.status,
    502
  );
}

/// The app can show a newly opened neighborhood before it has any site or homepage.
#[tokio::test]
async fn neighborhoods_include_empty_rings() {
  let fake = Arc::new(Fake {
    empty_ring: true,
    ..Default::default()
  });
  let mut ni = ni(&fake, &Arc::new(MemStore::new()), Network::Mainnet);
  for directory in [None, Some(DIRECTORY.into())] {
    ni.set_directory(directory);
    let rings = ni.webrings().await.unwrap();
    assert_eq!(rings.len(), 1);
    assert_eq!(rings[0].title, "Open Source");
    assert!(rings[0].members.is_empty());
    assert!(rings[0].neighborhood);
  }
}

#[tokio::test]
async fn directory_children_accept_current_joins_without_a_keeper() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let mut ni = ni(&fake, &store, Network::Regtest);
  ni.set_directory(Some(DIRECTORY.into()));
  let rings = ni.webrings().await.unwrap();
  assert_eq!(rings[0].members.len(), 2);
  assert_eq!(rings[0].members[1].name, LONE);
  assert!(rings[0].requests.is_empty());
  assert_eq!(
    ni.random_site(&["maya.ltc".into()], Some(RING))
      .await
      .unwrap()
      .as_deref(),
    Some(LONE)
  );
  assert!(ni.ring_keeping(RING).await.unwrap().adds.is_empty());
  let view = ni.ring_view(RING).await.unwrap().unwrap();
  assert_eq!(view["members"][1]["site"], LONE);
  assert_eq!(view["asking"], json!([]));
  assert_eq!(view["sites"][1]["member"], LONE);

  ni.set_directory(Some(OTHER_DIRECTORY.into()));
  let rings = ni.webrings().await.unwrap();
  assert_eq!(rings[0].members.len(), 1);
  assert_eq!(rings[0].requests.len(), 1);
  assert_eq!(ni.ring_keeping(RING).await.unwrap().adds, [LONE]);
  assert_eq!(
    ni.ring_view(RING).await.unwrap().unwrap()["asking"][0]["site"],
    LONE
  );
}

/// With a directory, a ring is featured for being its child, never for its title.
#[tokio::test]
async fn neighborhoods_are_the_children_of_the_directory() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let featured = |ni: Ni| async move { ni.webrings().await.unwrap()[0].neighborhood };

  // no directory on this network yet: the oldest ring with a neighborhood's title
  let ni = self::ni(&fake, &store, Network::Regtest);
  assert_eq!(ni.directory(), None);
  assert!(featured(ni).await);

  let mut ni = self::ni(&fake, &store, Network::Regtest);
  ni.set_directory(Some(DIRECTORY.into()));
  assert!(featured(ni).await);

  // "Area 51" by its title, but not a child of this directory
  let mut ni = self::ni(&fake, &store, Network::Regtest);
  ni.set_directory(Some(OTHER_DIRECTORY.into()));
  assert!(!featured(ni).await);
}

/// The playground's chain is made anew when it is reseeded, so its API says its directory; nothing is pinned.
#[tokio::test]
async fn the_playground_says_its_own_directory() {
  let fake = Arc::new(Fake::default());
  let playground = || {
    Ni::new(NiOptions {
      network: Network::Playground,
      endpoints: Endpoints {
        ord: Some(ORD.into()),
        indexer: Some(NI.into()),
        faucet: Some(PLAYGROUND.into()),
        fee_rate: Some(1.0),
        ..Endpoints::default()
      },
      rpc_auth: None,
      store: Arc::new(MemStore::new()),
      http: fake.clone(),
      clock: Arc::new(Frozen),
    })
    .unwrap()
  };
  let says = |directory: Option<&str>| {
    *fake.playground_directory.lock().unwrap() = directory.map(String::from);
  };
  assert_eq!(ni_core::browse::directory(Network::Playground), None);

  // none yet (a playground that wasn't seeded): the oldest ring of each title
  let ni = playground();
  assert_eq!(ni.featured_directory().await, None);
  assert!(ni.webrings().await.unwrap()[0].neighborhood);

  // its directory's children are featured, and a ring that only has the title is not
  says(Some(DIRECTORY));
  let ni = playground();
  assert_eq!(ni.featured_directory().await.as_deref(), Some(DIRECTORY));
  assert!(ni.webrings().await.unwrap()[0].neighborhood);
  says(Some(OTHER_DIRECTORY));
  let ni = playground();
  assert!(!ni.webrings().await.unwrap()[0].neighborhood);
  // asked once in ten minutes, and what isn't an inscription id is no directory
  assert_eq!(
    fake
      .asked
      .lock()
      .unwrap()
      .iter()
      .filter(|path| path.ends_with("/playground"))
      .count(),
    3
  );
  says(Some("not an id"));
  let ni = playground();
  assert_eq!(ni.featured_directory().await, None);

  // no setting changes it: only the release's pin, or the playground's own answer
  let regtest = self::ni(&fake, &Arc::new(MemStore::new()), Network::Regtest);
  assert_eq!(regtest.featured_directory().await, None);
}

#[tokio::test]
async fn the_network_lists_and_visits() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let ni = ni(&fake, &store, Network::Regtest);

  let feed = serde_json::to_value(ni.feed(None, 40).await.unwrap()).unwrap();
  assert_eq!(
    feed.as_array().unwrap().len(),
    2,
    "a ring's line is left out: the mirror doesn't say who joined"
  );
  assert_eq!(
    feed[0],
    json!({ "id": V2, "kind": "version", "name": "maya.ltc", "title": "Maya's Corner",
    "note": "about page", "version": 2, "height": 110, "at": "2026-10-26T12:08:20.000Z" })
  );
  assert_eq!(feed[1]["kind"], "site");

  let rings = serde_json::to_value(ni.webrings().await.unwrap()).unwrap();
  assert_eq!(rings[0]["title"], "Area 51");
  assert_eq!(
    rings[0]["members"],
    json!([{ "site": ROOT, "name": "maya.ltc", "title": "Maya's Corner", "version": 2,
    "updatedAt": "2026-10-26T12:08:20.000Z" }])
  );
  assert_eq!(
    (rings[0]["neighborhood"].clone(), rings[0]["mine"].clone()),
    (json!(true), json!(false))
  );
  assert_eq!(rings[0]["owner"]["name"], "carol.ltc");
  // the mirror's join requests: a site whose newest version lists the ring, which doesn't list it
  assert_eq!(rings[0]["requests"][0]["name"], LONE);
  assert_eq!(rings[0]["requests"][0]["site"], LONE);
  assert_eq!(rings[0]["requests"][0]["title"], "A lone page");

  assert_eq!(
    ni.random_site(&[], None).await.unwrap().as_deref(),
    Some("maya.ltc")
  );
  assert_eq!(
    ni.random_site(&["maya.ltc".into()], None).await.unwrap(),
    None
  );
  assert_eq!(
    ni.random_site(&[], Some(RING)).await.unwrap().as_deref(),
    Some("maya.ltc")
  );
  assert_eq!(
    ni.random_site(&["maya.ltc".into()], Some(RING))
      .await
      .unwrap(),
    None
  );

  let hits = serde_json::to_value(ni.search_network("Maya", 20).await.unwrap()).unwrap();
  assert_eq!(
    hits,
    json!([{ "kind": "site", "location": "maya.ltc", "title": "Maya's Corner",
    "detail": "maya.ltc · version 2" }])
  );
  let rings_found = ni.search_network("area", 20).await.unwrap();
  assert_eq!(
    (
      rings_found[0].kind.as_str(),
      rings_found[0].location.as_str(),
      rings_found[0].detail.as_str()
    ),
    ("ring", "ring:9", "2 sites · ring:9")
  );
  let free = ni.search_network("zed.ltc", 20).await.unwrap();
  assert_eq!(
    free.last().map(|h| (h.kind.as_str(), h.title.as_str())),
    Some(("free", "zed.ltc is free"))
  );

  let book =
    serde_json::to_value(ni.guestbook_page("maya.ltc", None, None).await.unwrap()).unwrap();
  assert_eq!(
    book["entries"][0],
    json!({ "id": "e2", "from": null, "text": "Hi from nowhere", "height": 112,
    "at": "2026-10-26T12:13:20.000Z" })
  );
  assert_eq!(book["entries"][1]["from"], "carol.ltc");
  assert_eq!(
    (
      &book["site"],
      &book["name"],
      &book["count"],
      &book["hidden"],
      &book["more"]
    ),
    (
      &json!(ROOT),
      &json!("maya.ltc"),
      &json!(2),
      &json!(0),
      &json!(false)
    )
  );
  assert_eq!(
    book["rules"],
    json!({ "id": null, "signers": "anyone", "hide": [] })
  );
}

#[tokio::test]
async fn bookmarks_and_history_per_network() {
  let fake = Arc::new(Fake::default());
  let store = Arc::new(MemStore::new());
  let regtest = ni(&fake, &store, Network::Regtest);
  let playground = ni(&fake, &store, Network::Playground);

  let mark = regtest
    .add_bookmark("maya.ltc", "  ", Some("Personal Toolbar".into()), false)
    .unwrap();
  assert_eq!(
    (mark.title.as_str(), mark.folder.as_deref()),
    ("maya.ltc", Some("Personal Toolbar"))
  );
  assert!(mark.id.starts_with("bm_"));
  let other = regtest
    .add_bookmark("bob.ltc@2/", "Bob, then", None, true)
    .unwrap();
  assert_ne!(mark.id, other.id);
  let changed = regtest
    .update_bookmark(
      &mark.id,
      BookmarkUpdate {
        title: Some("Maya's Corner".into()),
        folder: Some(None),
        follow: Some(true),
      },
    )
    .unwrap();
  assert_eq!(
    (
      changed.title.as_str(),
      changed.folder.as_deref(),
      changed.follow
    ),
    ("Maya's Corner", None, true)
  );
  assert_eq!(
    regtest
      .update_bookmark("bm_gone", BookmarkUpdate::default())
      .unwrap_err()
      .code(),
    "not-found"
  );
  regtest.remove_bookmark(&other.id).unwrap();
  assert_eq!(regtest.bookmarks().unwrap(), [changed]);
  assert!(
    playground.bookmarks().unwrap().is_empty(),
    "each network keeps its own"
  );

  regtest.record_visit("maya.ltc", "Maya's Corner").unwrap();
  regtest
    .record_visit("maya.ltc/about.html", "About Maya")
    .unwrap();
  regtest
    .record_visit("maya.ltc/about.html", "About Maya")
    .unwrap();
  let visits = regtest.history(50).unwrap();
  assert_eq!(
    visits
      .iter()
      .map(|v| v.location.as_str())
      .collect::<Vec<_>>(),
    ["maya.ltc/about.html", "maya.ltc"]
  );
  assert_eq!(regtest.history(1).unwrap().len(), 1);
  assert!(playground.history(50).unwrap().is_empty());
  regtest.clear_history().unwrap();
  assert!(regtest.history(50).unwrap().is_empty());
}

/// Files' scrubber on mainnet: the first file after a date, found by the inscriptions' numbers, is from just after it,
/// and the one before it in number from before.
#[tokio::test]
#[ignore = "asks mainnet's mirror over the internet"]
async fn the_first_file_after_a_date_on_mainnet() {
  let ni = Ni::new(NiOptions {
    network: Network::Mainnet,
    endpoints: Network::Mainnet.default_endpoints(),
    rpc_auth: None,
    store: Arc::new(MemStore::default()),
    http: Arc::new(ni_core::http::ReqwestHttp::new().unwrap()),
    clock: Arc::new(Frozen),
  })
  .unwrap();
  // 2024-03-01, and before the first inscription
  let id = ni.file_after(None, 1_709_251_200).await.unwrap().unwrap();
  let http = ni_core::http::ReqwestHttp::new().unwrap();
  let ord = ni_core::clients::Ord::new(
    &Network::Mainnet.default_endpoints().ord.unwrap(),
    Arc::new(http),
  );
  let found = ord.inscription_json(&id).await.unwrap().unwrap();
  let number = found["number"].as_u64().unwrap();
  assert!(found["timestamp"].as_u64().unwrap() > 1_709_251_200);
  let before = ord
    .inscription_json(&(number - 1).to_string())
    .await
    .unwrap()
    .unwrap();
  assert!(before["timestamp"].as_u64().unwrap() <= 1_709_251_200);
  assert!(ni.file_after(None, 1_000_000_000).await.unwrap().is_some());
  assert_eq!(ni.file_after(None, 4_000_000_000).await.unwrap(), None);
}
