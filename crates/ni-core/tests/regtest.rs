// ni-core end to end, against real servers. Ignored by default; run them on purpose:
//
//   packages/wallet/tools/regtest.sh run tools/box.sh --regtest \
//     'cargo test -p ni-core --test regtest -- --ignored --nocapture --test-threads 1'
//
// `regtest` runs on the box's dev regtest chain (packages/wallet/tools/regtest.sh) with our ord fork as ord and
// indexer (ni-rt-ord-ni): it claims a name in two steps, publishes a site's versions 1 and 2, points the name at it,
// lets an agent confirm by its allowance, refuses a stale plan, lets a name's reveal window close and sweeps that
// commit back, and checks each step on the fork's /ni/api. It needs NI_REGTEST_RPC, NI_REGTEST_ORD,
// NI_REGTEST_INDEXER and the login (NI_REGTEST_RPC_USER, NI_REGTEST_RPC_PASS), which tools/box.sh --regtest sets.
// The faucet is account 0 of the public regtest phrase, mined to when it runs low; the wallet is account 18.
//
// `network_view` reads the network view of that chain from its servers while the wallet (account 62) pays and claims
// a name: its transactions waiting, then in their blocks, and the claim as the index judges it. With
// NI_REGTEST_NETVIEW (a packages/netview on the same chain) it reads the view from there too, and both must agree.
//
// `playground` claims one name on the public playground through its HTTPS API, with play coins from its faucet
// (0.05 LTC once per IP per hour, so run it once in a while).
//
// Nothing printed here is a secret: no login, no phrase (the public test phrase is never printed either).

use {
  ni_core::{
    Endpoints, Network,
    allowance::Decision,
    clients::{Ord, Rpc},
    config::RpcAuth,
    error::Error,
    http::{Http, ReqwestHttp},
    keys::{Wallet, WalletOptions},
    netview::{NetworkView, NiOp, Source},
    ni::{AgentConfirm, Ni, NiOptions, Options},
    plan::{OpState, PlanKind},
    plans::{NameSet, Publish},
    send::Amount,
    site::SiteFile,
    store::{Clock, FsStore, SystemClock},
  },
  serde_json::Value,
  std::{collections::BTreeMap, sync::Arc, time::Duration},
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const ACCOUNT: u32 = 18;
const FIXTURES: &str = include_str!("parity/fixtures.json");

fn env(name: &str) -> String {
  std::env::var(name)
    .unwrap_or_else(|_| panic!("{name} is not set: run this through tools/box.sh --regtest"))
}

fn wallet(network: Network, account: u32) -> Wallet {
  Wallet::from_mnemonic_with(
    PHRASE,
    network,
    &WalletOptions {
      account,
      ..WalletOptions::default()
    },
  )
  .unwrap()
}

/// ni-sites' router page (the parity fixtures carry the one ni-wallet built with).
fn router() -> Vec<u8> {
  let fixtures = serde_json::from_str::<Value>(FIXTURES).unwrap();
  let case = fixtures["cases"]
    .as_array()
    .unwrap()
    .iter()
    .find(|c| c["name"] == "site-v1")
    .unwrap();
  hex::decode(case["router"].as_str().unwrap()).unwrap()
}

fn temp_home(what: &str) -> std::path::PathBuf {
  let dir = std::env::temp_dir().join(format!(
    "ni-core-{what}-{}-{}",
    std::process::id(),
    SystemClock.now_ms()
  ));
  std::fs::create_dir_all(&dir).unwrap();
  dir
}

fn files(pairs: &[(&str, &str)]) -> BTreeMap<String, SiteFile> {
  pairs
    .iter()
    .map(|(path, body)| {
      (
        path.to_string(),
        SiteFile {
          body: body.as_bytes().to_vec(),
          content_type: None,
        },
      )
    })
    .collect()
}

fn say(line: impl AsRef<str>) {
  println!("  {}", line.as_ref());
}

struct Regtest {
  http: Arc<dyn Http>,
  rpc: Rpc,
  ord: Ord,
  endpoints: Endpoints,
  login: RpcAuth,
  faucet: String,
}

impl Regtest {
  fn new() -> Self {
    let http: Arc<dyn Http> = Arc::new(ReqwestHttp::new().unwrap());
    let login = (env("NI_REGTEST_RPC_USER"), env("NI_REGTEST_RPC_PASS"));
    let endpoints = Endpoints {
      ord: Some(env("NI_REGTEST_ORD")),
      rpc: Some(env("NI_REGTEST_RPC")),
      indexer: Some(env("NI_REGTEST_INDEXER")),
      fee_rate: Some(1.0),
      ..Endpoints::default()
    };
    Self {
      rpc: Rpc::new(
        endpoints.rpc.as_deref().unwrap(),
        Some(login.clone()),
        http.clone(),
      ),
      ord: Ord::new(endpoints.ord.as_deref().unwrap(), http.clone()),
      http,
      endpoints,
      login: RpcAuth::UserPass {
        user: login.0,
        password: login.1,
      },
      faucet: wallet(Network::Regtest, 0).receive(0).address,
    }
  }

  fn ni(&self, home: &std::path::Path, account: u32) -> Ni {
    let ni = Ni::new(NiOptions {
      network: Network::Regtest,
      endpoints: self.endpoints.clone(),
      rpc_auth: Some(self.login.clone()),
      store: Arc::new(FsStore::new(home)),
      http: self.http.clone(),
      clock: Arc::new(SystemClock),
    })
    .unwrap();
    ni.unlock_with(wallet(Network::Regtest, account)).unwrap();
    ni
  }

  /// Mines blocks to the faucet, then waits for our ord fork to read them.
  async fn mine(&self, blocks: u32) -> u32 {
    self
      .rpc
      .generate_to_address(blocks, &self.faucet)
      .await
      .unwrap();
    let height = self.rpc.get_block_count().await.unwrap();
    for _ in 0..480 {
      if self.ord.blockheight().await.unwrap().unwrap_or(0) >= height {
        return height;
      }
      tokio::time::sleep(Duration::from_millis(250)).await;
    }
    panic!("ord did not reach block {height}");
  }

  async fn get(&self, path: &str) -> Option<Value> {
    let url = format!("{}{path}", self.endpoints.indexer.as_deref().unwrap());
    let response = self
      .http
      .send(ni_core::http::Request::get(&url).header("Accept", "application/json"))
      .await
      .unwrap();
    (response.status == 200).then(|| serde_json::from_slice(&response.body).unwrap())
  }
}

#[tokio::test]
#[ignore = "needs the box's regtest chain: run it through tools/box.sh --regtest"]
async fn regtest() {
  let chain = Regtest::new();
  let faucet = chain.ni(&temp_home("faucet"), 0);
  let home = temp_home("e2e");
  let me = chain.ni(&home, ACCOUNT);
  let (address, _) = me.addresses().unwrap();
  println!(
    "regtest at block {}; the wallet is account {ACCOUNT}: {address}",
    chain.rpc.get_block_count().await.unwrap()
  );

  // money: the faucet mines when it runs low, then pays the wallet
  if faucet.balance().await.unwrap().spendable < 200_000_000 {
    say("the faucet is low: mining 101 blocks");
    chain.mine(101).await;
  }
  let plan = faucet
    .plan_send(&address, Amount::Lit(50_000_000), &Options::default())
    .await
    .unwrap();
  assert_eq!(plan.kind, PlanKind::Send);
  faucet.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  let balance = me.balance().await.unwrap();
  say(format!("funded: {} litoshis spendable", balance.spendable));
  assert!(balance.spendable >= 50_000_000);

  // 1. a name: the name alone, in plain text; it is ours once it is in a block
  let name = format!("rs{}.ltc", SystemClock.now_ms() / 1000 % 100_000_000);
  let plan = me
    .plan_name_claim(&name, &Options::default())
    .await
    .unwrap();
  say(format!("claim {name}: {}", plan.summary.join(" | ")));
  assert_eq!((plan.blocks, plan.inscriptions.len()), (1, 1));
  let registration = plan.inscriptions[0].id.clone();
  let claim = me.confirm(&plan).await.unwrap();
  assert_eq!(claim.state, OpState::Revealed);
  chain.mine(1).await;
  assert_eq!(
    me.advance(&claim.id).await.unwrap().state,
    OpState::Confirmed
  );
  let info = chain
    .get(&format!("/ni/api/name/{name}"))
    .await
    .expect("the name resolves");
  assert_eq!(info["registration"]["id"], registration.as_str());
  say(format!("{name} registered ({registration})"));
  assert_eq!(me.claimed().unwrap().get(&name), Some(&registration));

  // 2. a site: the root and version 1 together
  let v1_files = files(&[
    (
      "index.html",
      "<html><body><h1>ni-core e2e</h1><a href=\"about.html\">about</a></body></html>",
    ),
    ("about.html", "<p>made by ni-core</p>"),
    ("css/site.css", "body { background: #c0c0c0 }"),
  ]);
  let plan = me
    .plan_site_publish(
      &Publish {
        files: v1_files.clone(),
        router: Some(router()),
        message: Some("version 1".into()),
        ..Publish::default()
      },
      &Options::default(),
    )
    .await
    .unwrap();
  assert_eq!(
    plan.txs.len(),
    4,
    "root and version 1, a commit and a reveal each"
  );
  assert_eq!(
    plan.inscriptions.len(),
    5,
    "the root, the commit and three files"
  );
  let root = plan.inscriptions[0].id.clone();
  let v1 = me.confirm(&plan).await.unwrap();
  assert_eq!(v1.site.as_deref(), Some(root.as_str()));
  chain.mine(1).await;
  assert_eq!(me.advance(&v1.id).await.unwrap().state, OpState::Confirmed);
  let site = chain
    .get(&format!("/ni/api/site/{root}"))
    .await
    .expect("the site resolves");
  assert_eq!(site["versions"].as_array().unwrap().len(), 1);
  let v1_tree = site["version"]["tree"].as_object().unwrap().clone();
  assert_eq!(v1_tree.len(), 3);
  say(format!(
    "site {root}: version 1 with {} files",
    v1_tree.len()
  ));

  // 3. the name points at the site; an agent confirms it by the allowance the user gave it (a new one asks)
  let mut policy = me.policy().unwrap();
  policy.allowances.insert(
    0,
    ni_core::allowance::Allowance {
      agent: "e2e-agent".into(),
      network: Network::Regtest,
      mode: ni_core::allowance::Mode::Allow,
      daily_budget: None,
      kinds: None,
    },
  );
  me.set_policy(&policy).unwrap();
  let plan = me
    .plan_name_set(
      &NameSet {
        name: name.clone(),
        site: root.clone(),
        records: Some(vec![("ltc".into(), address.clone())]),
        registration: None,
      },
      &Options::default(),
    )
    .await
    .unwrap();
  assert_eq!(me.evaluate("e2e-agent", &plan).unwrap(), Decision::Allow);
  let AgentConfirm::Confirmed { operation: set } = me.confirm_as("e2e-agent", &plan).await.unwrap()
  else {
    panic!("its allowance lets the agent spend on regtest")
  };
  chain.mine(1).await;
  assert_eq!(me.advance(&set.id).await.unwrap().state, OpState::Confirmed);
  let info = chain.get(&format!("/ni/api/name/{name}")).await.unwrap();
  assert_eq!(info["set"]["site"], root.as_str());
  assert_eq!(info["set"]["records"]["ltc"], address.as_str());
  say(format!("{name} points at {root}"));

  // 4. version 2: one file changed, the rest reused
  let mut v2_files = v1_files.clone();
  v2_files.insert(
    "about.html".into(),
    SiteFile {
      body: b"<p>made by ni-core, version 2</p>".to_vec(),
      content_type: None,
    },
  );
  let plan = me
    .plan_site_publish(
      &Publish {
        files: v2_files,
        root: Some(root.clone()),
        message: Some("version 2".into()),
        ..Publish::default()
      },
      &Options::default(),
    )
    .await
    .unwrap();
  assert_eq!(plan.inscriptions.len(), 2, "the commit and about.html");
  assert_eq!(
    plan
      .reused
      .iter()
      .map(|r| r.path.as_str())
      .collect::<Vec<_>>(),
    ["css/site.css", "index.html"]
  );
  let v2 = me.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  assert_eq!(me.advance(&v2.id).await.unwrap().state, OpState::Confirmed);
  let site = chain.get(&format!("/ni/api/site/{root}")).await.unwrap();
  assert_eq!(site["versions"].as_array().unwrap().len(), 2);
  let v2_tree = site["version"]["tree"].as_object().unwrap();
  assert_eq!(v2_tree["index.html"], v1_tree["index.html"]);
  assert_eq!(v2_tree["css/site.css"], v1_tree["css/site.css"]);
  assert_ne!(v2_tree["about.html"], v1_tree["about.html"]);
  let pinned = chain
    .get(&format!("/ni/api/site/{root}?v=1"))
    .await
    .unwrap();
  assert_eq!(
    pinned["version"]["tree"]["about.html"],
    v1_tree["about.html"]
  );
  // the gateway serves version 2's about.html under the name
  let about = chain
    .http
    .send(ni_core::http::Request::get(format!(
      "{}/ni/{name}/about.html",
      chain.endpoints.indexer.as_deref().unwrap()
    )))
    .await
    .unwrap();
  assert_eq!(about.status, 200);
  assert_eq!(about.body, b"<p>made by ni-core, version 2</p>");
  say(format!(
    "version 2 of {root}: about.html new, 2 files reused; /ni/{name}/about.html serves it"
  ));

  // 5. a plan whose coins moved on is refused at confirm
  let first = me
    .plan_send(&chain.faucet, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  let second = me
    .plan_send(&chain.faucet, Amount::Lit(2_000_000), &Options::default())
    .await
    .unwrap();
  assert_eq!(
    first.txs[0].inputs, second.txs[0].inputs,
    "both plans picked the same coins"
  );
  me.confirm(&second).await.unwrap();
  match me.confirm(&first).await {
    Err(Error::Stale(reason)) => say(format!("a stale plan is refused: {reason}")),
    other => panic!("expected a stale plan, got {other:?}"),
  }
  assert!(matches!(
    me.confirm(&first).await,
    Err(Error::UnknownPlan(_))
  ));
  chain.mine(1).await;

  // 6. a name whose reveal comes too late: never sent, then swept back
  let late = format!("late{}.ltc", SystemClock.now_ms() / 1000 % 100_000_000);
  let plan = me
    .plan_name_claim(&late, &Options::default())
    .await
    .unwrap();
  let lost = me.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  chain.mine(7).await;
  let stuck = me.advance(&lost.id).await.unwrap();
  assert_eq!(stuck.state, OpState::Stuck);
  say(format!("{late}: {}", stuck.error.as_deref().unwrap()));
  let plan = me.plan_recover(&Options::default()).await.unwrap();
  assert_eq!(plan.kind, PlanKind::Recover);
  assert!(
    plan.txs[0]
      .inputs
      .iter()
      .any(|i| i.outpoint == format!("{}:0", lost.txids[0])),
    "the late commit is swept"
  );
  let sweep = me.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  assert_eq!(
    me.advance(&sweep.id).await.unwrap().state,
    OpState::Confirmed
  );
  assert!(chain.get(&format!("/ni/api/name/{late}")).await.is_none());
  let swept = me.operation(&lost.id).unwrap().unwrap();
  assert_eq!(swept.state, OpState::Stuck);
  say(format!("swept back by {}: {}", sweep.id, plan.summary[0]));

  // everything the journal holds, in the `ni` CLI's format too
  let operations = me.operations().unwrap();
  say(format!(
    "{} operations: {}",
    operations.len(),
    operations
      .iter()
      .map(|o| format!("{} {:?}", o.kind, o.state))
      .collect::<Vec<_>>()
      .join(", ")
  ));
  // a claim, a site's root and version 1, a set, version 2, a send, the late claim and the sweep
  assert_eq!(std::fs::read_dir(home.join("journal")).unwrap().count(), 8);

  // and the rest back to the faucet
  let plan = me
    .plan_send(&chain.faucet, Amount::All, &Options::default())
    .await
    .unwrap();
  me.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  say(format!(
    "sent {} litoshis back to the faucet",
    plan.fees.payment
  ));
}

/// Where `txid` shows in a view: the mempool, or a block's height.
fn found(view: &NetworkView, txid: &str) -> Option<String> {
  if view.mempool.ours.iter().any(|t| t == txid) {
    return Some("mempool".into());
  }
  view
    .blocks
    .iter()
    .flatten()
    .find(|b| b.ours.iter().any(|t| t == txid))
    .map(|b| format!("block {}", b.height))
}

/// A view without what changes between two reads (read times, uptime, the node's disk).
fn steady(view: &NetworkView) -> NetworkView {
  let mut view = view.clone();
  view.node.updated = None;
  view.node.uptime = None;
  view.node.size_on_disk = None;
  view.mempool.updated = None;
  view.index.updated = None;
  view.source = Source::Servers;
  view.problems.clear();
  view
}

#[tokio::test]
#[ignore = "needs the box's regtest chain: run it through tools/box.sh --regtest"]
async fn network_view() {
  const VIEWER: u32 = 62;
  let chain = Regtest::new();
  let faucet = chain.ni(&temp_home("view-faucet"), 0);
  let home = temp_home("view");
  let me = chain.ni(&home, VIEWER);
  let (address, _) = me.addresses().unwrap();
  if faucet.balance().await.unwrap().spendable < 200_000_000 {
    say("the faucet is low: mining 101 blocks");
    chain.mine(101).await;
  }
  // two coins: the payment and the claim can't wait for each other's change
  for _ in 0..2 {
    let plan = faucet
      .plan_send(&address, Amount::Lit(10_000_000), &Options::default())
      .await
      .unwrap();
    faucet.confirm(&plan).await.unwrap();
  }
  chain.mine(1).await;

  // a payment and a name's commit, waiting
  let pay = me
    .plan_send(&chain.faucet, Amount::Lit(1_000_000), &Options::default())
    .await
    .unwrap();
  let pay = me.confirm(&pay).await.unwrap().txids[0].clone();
  let name = format!("nv{}.ltc", SystemClock.now_ms() / 1000 % 100_000_000);
  let claim = me
    .plan_name_claim(&name, &Options::default())
    .await
    .unwrap();
  let registration = claim.inscriptions[0].id.clone();
  let claim = me.confirm(&claim).await.unwrap();
  let commit = claim.txids[0].clone();
  let view = me.network_view(8).await.unwrap();
  assert_eq!(view.source, Source::Servers);
  assert!(view.unknown.is_empty(), "{:?}", view.unknown);
  assert!(view.problems.is_empty(), "{:?}", view.problems);
  assert_eq!(view.node.state.as_deref(), Some("synced"));
  assert!(view.mempool.txs.unwrap() >= 2);
  assert_eq!(
    (found(&view, &pay), found(&view, &commit)),
    (Some("mempool".into()), Some("mempool".into()))
  );
  say(format!(
    "block {}: {} waiting ({} vB), the payment and the commit among them",
    view.node.height.unwrap(),
    view.mempool.txs.unwrap(),
    view.mempool.vsize.unwrap()
  ));

  // their block; the reveal goes out, then its own block, where the index takes the claim
  let height = chain.mine(1).await;
  let revealed = me.advance(&claim.id).await.unwrap();
  assert_eq!(revealed.state, OpState::Revealed);
  let reveal = revealed.txids.last().unwrap().clone();
  let view = me.network_view(8).await.unwrap();
  let here = Some(format!("block {height}"));
  assert_eq!(
    (found(&view, &pay), found(&view, &commit)),
    (here.clone(), here)
  );
  assert_eq!(found(&view, &reveal), Some("mempool".into()));
  let height = chain.mine(1).await;
  let mut view = me.network_view(8).await.unwrap();
  for _ in 0..40 {
    if view.index.ni.height >= Some(height) {
      break;
    }
    tokio::time::sleep(Duration::from_millis(250)).await;
    view = me.network_view(8).await.unwrap();
  }
  let newest = &view.blocks.as_ref().unwrap()[0];
  assert_eq!(newest.height, height);
  assert_eq!(found(&view, &reveal), Some(format!("block {height}")));
  let ni = newest.ni.as_ref().unwrap();
  assert!(ni.active && !ni.pending, "{ni:?}");
  assert!(
    ni.ops.contains(&NiOp::Name {
      id: registration.clone(),
      name: name.clone(),
      counts: true
    }),
    "{:?}",
    ni.ops
  );
  say(format!(
    "block {height}: {} claimed ({registration}); the wallet's {} transactions found where they are",
    name,
    view.ours.len()
  ));

  // the same from netview, when one runs on this chain
  let Ok(url) = std::env::var("NI_REGTEST_NETVIEW") else {
    say("NI_REGTEST_NETVIEW is not set: no netview to compare with");
    return;
  };
  let viewer = Ni::new(NiOptions {
    network: Network::Regtest,
    endpoints: Endpoints {
      netview: Some(url),
      ..chain.endpoints.clone()
    },
    rpc_auth: Some(chain.login.clone()),
    store: Arc::new(FsStore::new(&home)),
    http: chain.http.clone(),
    clock: Arc::new(SystemClock),
  })
  .unwrap();
  // netview keeps its answers for 2 seconds: read both again until they are of the same moment
  let (mut theirs, mut ours) = (None, None);
  for _ in 0..40 {
    let (a, b) = (
      viewer.network_view(8).await.unwrap(),
      me.network_view(8).await.unwrap(),
    );
    if a.source == Source::Netview && steady(&a) == steady(&b) {
      (theirs, ours) = (Some(a), Some(b));
      break;
    }
    (theirs, ours) = (Some(a), Some(b));
    tokio::time::sleep(Duration::from_millis(500)).await;
  }
  let (theirs, ours) = (theirs.unwrap(), ours.unwrap());
  assert_eq!(theirs.source, Source::Netview, "{:?}", theirs.problems);
  assert!(theirs.unknown.is_empty(), "{:?}", theirs.unknown);
  assert_eq!(steady(&theirs), steady(&ours));
  say(format!(
    "netview and the servers agree: block {}, {} blocks with their ops, the mempool, the indexes, the wallet's {}",
    theirs.node.height.unwrap(),
    theirs.blocks.as_ref().unwrap().len(),
    theirs.ours.len()
  ));
}

#[tokio::test]
#[ignore = "claims a name on the public playground, with play coins from its faucet (once an hour)"]
async fn playground() {
  // every name it claims shows in the playground's What's New, so it runs only when asked for
  if std::env::var("NI_TEST_PLAYGROUND").is_err() {
    say("NI_TEST_PLAYGROUND is not set: the public playground is left alone");
    return;
  }
  let home = temp_home("playground");
  let ni = Ni::new(NiOptions {
    network: Network::Playground,
    endpoints: Network::Playground.default_endpoints(),
    rpc_auth: None,
    store: Arc::new(FsStore::new(&home)),
    http: Arc::new(ReqwestHttp::new().unwrap()),
    clock: Arc::new(SystemClock),
  })
  .unwrap();
  ni.unlock_with(wallet(Network::Playground, ACCOUNT))
    .unwrap();
  let status = ni.status().await;
  println!(
    "playground at block {:?} (ord {:?}, indexer {:?}); the wallet is account {ACCOUNT}: {}",
    status.tip,
    status.ord_height,
    status.indexer_height,
    status.address.as_deref().unwrap()
  );
  assert!(status.problems.is_empty(), "{:?}", status.problems);

  if ni.balance().await.unwrap().spendable < 1_000_000 {
    let drip = ni.faucet().await.unwrap();
    say(format!("faucet: {} litoshis in {}", drip.amount, drip.txid));
    for _ in 0..120 {
      if ni.balance().await.unwrap().spendable >= drip.amount {
        break;
      }
      tokio::time::sleep(Duration::from_secs(5)).await;
    }
  }
  let balance = ni.balance().await.unwrap();
  say(format!("{} litoshis spendable", balance.spendable));
  assert!(balance.spendable >= 1_000_000);

  let name = format!("ni-core-{}.ltc", SystemClock.now_ms() / 1000 % 100_000_000);
  let plan = ni
    .plan_name_claim(&name, &Options::default())
    .await
    .unwrap();
  say(format!("claim {name}: {}", plan.summary.join(" | ")));
  let claim = ni.confirm(&plan).await.unwrap();
  let revealed = ni.wait(&claim.id, OpState::Revealed, 5_000).await.unwrap();
  assert_eq!(revealed.state, OpState::Revealed, "{:?}", revealed.error);
  let confirmed = ni.wait(&claim.id, OpState::Confirmed, 5_000).await.unwrap();
  assert_eq!(confirmed.state, OpState::Confirmed, "{:?}", confirmed.error);
  // the explorer indexes a moment after the block
  let mut info = None;
  for _ in 0..60 {
    info = ni.name(&name).await.unwrap();
    if info.is_some() {
      break;
    }
    tokio::time::sleep(Duration::from_secs(2)).await;
  }
  let info = info.expect("the playground's explorer resolves the name");
  assert_eq!(info.registration.id, plan.inscriptions[0].id);
  say(format!(
    "{name} is registered on the playground: {}",
    info.registration.id
  ));
}
