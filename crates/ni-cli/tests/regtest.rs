// `ni` end to end on the box's regtest chain, with our ord fork as ord and indexer (ni-rt-ord-ni). Ignored by default:
//
//   packages/wallet/tools/regtest.sh run env DOCKER_OPTS='--security-opt seccomp=unconfined' tools/box.sh --regtest \
//     'cargo test -p ni-cli --test regtest -- --ignored --nocapture --test-threads 1'
//
// (Docker's default seccomp profile blocks the kernel keyring, which `noshi unlock --remember` uses on Linux.)
//
//   1. the command line: a name claimed (ni waits for the commit's block, mined here), a site published, version 2,
//      version 1 restored as version 3, the name pointed at the site; each checked on the fork's /ni/api
//   2. MCP under an allowance: the passphrase remembered for agents, an allowance given to the agent (a new one asks
//      before every spend), `noshi mcp` claims a name and publishes a site, the agent confirming by itself
//   3. without one: the agent's confirm needs approval, the user runs `noshi approve`, and it goes on to final
//
// and, on its own (one_coin): a fresh account with exactly one coin (a playground drip) claims a name, then, once the
// name is final, `noshi site publish --name` publishes a new site and points the name at it in one plan.
//
// And guestbook: a site's owner (account 70) claims a name and publishes a site pointed at it; a visitor (account 71)
// claims a name too, then signs the site's guestbook as that name twice in a row (the second before the first is in a
// block: it chains on the first's change and on the registration where the first put it back) and anonymously (`ni
// guestbook sign`). Each sign is checked on ord (the op, the named ones children of the visitor's registration, all
// at its inscription address). Then the owner's rules (`noshi guestbook hide`, `signers`, `unhide`): the mirror hides
// the visitor's name's entries, then takes names only (an anonymous sign is refused before anything is spent), then
// shows the name's again. This needs a mirror that lists guestbooks: our fork's newest build (NI_REGTEST_ORD).
//
// The faucet is account 0 of the public regtest phrase (mined to when low); the wallet is account 30, and 31 is paid;
// one_coin takes the first of accounts 50 to 59 that was never used; guestbook uses 70 and 71. Nothing printed here is
// a secret: not the login, not the passphrase, not the phrase.

use {
  ni_core::{
    Endpoints, Network,
    clients::{Ord, Rpc},
    config::RpcAuth,
    http::{Http, ReqwestHttp},
    keys::{Wallet, WalletOptions},
    ni::{Ni, NiOptions, Options},
    send::Amount,
    store::{Clock, FsStore, SystemClock},
  },
  ni_protocol::Op,
  serde_json::{Value, json},
  std::{
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Output, Stdio},
    sync::Arc,
    time::Duration,
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const PASSPHRASE: &str = "regtest e2e passphrase for ni";
const ACCOUNT: u32 = 30;

fn env(name: &str) -> String {
  std::env::var(name)
    .unwrap_or_else(|_| panic!("{name} is not set: run this through tools/box.sh --regtest"))
}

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

fn say(line: impl AsRef<str>) {
  println!("  {}", line.as_ref());
}

struct Chain {
  http: Arc<dyn Http>,
  rpc: Rpc,
  ord: Ord,
  endpoints: Endpoints,
  faucet: String,
}

impl Chain {
  fn new() -> Self {
    let http: Arc<dyn Http> = Arc::new(ReqwestHttp::new().unwrap());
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
        Some((env("NI_REGTEST_RPC_USER"), env("NI_REGTEST_RPC_PASS"))),
        http.clone(),
      ),
      ord: Ord::new(endpoints.ord.as_deref().unwrap(), http.clone()),
      http,
      endpoints,
      faucet: wallet(0).receive(0).address,
    }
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

  /// The faucet's wallet, through ni-core.
  fn faucet(&self, home: &Path) -> Ni {
    let ni = Ni::new(NiOptions {
      network: Network::Regtest,
      endpoints: self.endpoints.clone(),
      rpc_auth: Some(RpcAuth::UserPass {
        user: env("NI_REGTEST_RPC_USER"),
        password: env("NI_REGTEST_RPC_PASS"),
      }),
      store: Arc::new(FsStore::new(home)),
      http: self.http.clone(),
      clock: Arc::new(SystemClock),
    })
    .unwrap();
    ni.unlock_with(wallet(0)).unwrap();
    ni
  }
}

fn temp(what: &str) -> PathBuf {
  let dir = PathBuf::from(format!(
    "/tmp/ni-rt-{what}-{}-{}",
    std::process::id(),
    SystemClock.now_ms()
  ));
  std::fs::create_dir_all(&dir).unwrap();
  dir
}

/// The `ni` binary, for one home on the regtest chain.
struct Cli {
  home: PathBuf,
}

impl Cli {
  fn command(&self, args: &[&str]) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_noshi"));
    command
      .args(args)
      .env("NI_HOME", &self.home)
      .env("NI_NETWORK", "regtest")
      .env("NI_ORD", env("NI_REGTEST_ORD"))
      .env("NI_INDEXER", env("NI_REGTEST_INDEXER"))
      .env("NI_RPC", env("NI_REGTEST_RPC"))
      .env("NI_RPC_USER", env("NI_REGTEST_RPC_USER"))
      .env("NI_RPC_PASS", env("NI_REGTEST_RPC_PASS"))
      .env("NI_FEE_RATE", "1")
      .env("NI_PASSPHRASE", PASSPHRASE)
      .env("NO_COLOR", "1");
    command
  }

  fn output(&self, args: &[&str], stdin: &str) -> Output {
    let mut child = self
      .command(args)
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .stderr(Stdio::piped())
      .spawn()
      .unwrap();
    child
      .stdin
      .take()
      .unwrap()
      .write_all(stdin.as_bytes())
      .unwrap();
    child.wait_with_output().unwrap()
  }

  /// A command with --json that must work: its JSON.
  fn json(&self, args: &[&str]) -> Value {
    let mut all = args.to_vec();
    all.push("--json");
    let output = self.output(&all, "");
    assert!(
      output.status.success(),
      "ni {args:?} → {:?}: {}",
      output.status.code(),
      String::from_utf8_lossy(&output.stderr)
    );
    serde_json::from_slice(&output.stdout).unwrap()
  }
}

/// `noshi mcp` and a client on its stdio.
struct Mcp {
  child: Child,
  lines: BufReader<ChildStdout>,
  next: u64,
}

impl Mcp {
  fn start(cli: &Cli, agent: &str) -> Self {
    let mut child = cli
      .command(&["mcp", "--agent", agent])
      .env_remove("NI_PASSPHRASE")
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .spawn()
      .unwrap();
    let lines = BufReader::new(child.stdout.take().unwrap());
    let mut mcp = Self {
      child,
      lines,
      next: 0,
    };
    let init = mcp.request(
      "initialize",
      json!({ "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": { "name": "ni-regtest", "version": "0" } }),
    );
    assert_eq!(init["result"]["serverInfo"]["name"], "new-internet");
    let stdin = mcp.child.stdin.as_mut().unwrap();
    writeln!(
      stdin,
      "{}",
      json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
    )
    .unwrap();
    mcp
  }

  fn request(&mut self, method: &str, params: Value) -> Value {
    self.next += 1;
    let id = self.next;
    let stdin = self.child.stdin.as_mut().unwrap();
    writeln!(
      stdin,
      "{}",
      json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
    )
    .unwrap();
    loop {
      let mut line = String::new();
      assert!(
        self.lines.read_line(&mut line).unwrap() > 0,
        "noshi mcp hung up"
      );
      let answer = serde_json::from_str::<Value>(&line).unwrap();
      if answer["id"] == id {
        return answer;
      }
    }
  }

  /// A tool's structured result; its error fails the test.
  fn call(&mut self, name: &str, arguments: Value) -> Value {
    let answer = self.request(
      "tools/call",
      json!({ "name": name, "arguments": arguments }),
    );
    let result = &answer["result"];
    assert_eq!(result["isError"], false, "{name}: {answer}");
    result["structuredContent"].clone()
  }
}

/// `noshi name register`, which sends the name's commit and reveal together; checked on the fork's /ni/api once a
/// block is mined. Its JSON.
async fn register(cli: &Cli, chain: &Chain, name: &str) -> Value {
  let register = cli
    .command(&["name", "register", name, "--yes", "--json"])
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .unwrap();
  let registered = register.wait_with_output().unwrap();
  assert!(
    registered.status.success(),
    "{}",
    String::from_utf8_lossy(&registered.stderr)
  );
  let registered = serde_json::from_slice::<Value>(&registered.stdout).unwrap();
  say(format!("{name}: {}", registered["registration"]));
  chain.mine(1).await;
  let info = chain
    .get(&format!("/ni/api/name/{name}"))
    .await
    .expect("the name resolves");
  assert_eq!(info["registration"]["id"], registered["registration"]);
  registered
}

/// Forgets the remembered passphrase however the test ends: it lives in the kernel keyring.
struct Forget(PathBuf);

impl Drop for Forget {
  fn drop(&mut self) {
    let _ = Cli {
      home: self.0.clone(),
    }
    .output(&["lock"], "");
  }
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the box's regtest chain: run it through tools/box.sh --regtest"]
async fn regtest() {
  let chain = Chain::new();
  let faucet = chain.faucet(&temp("faucet"));
  let cli = Cli { home: temp("e2e") };
  let imported = cli.output(
    &["wallet", "import", "--account", &ACCOUNT.to_string()],
    PHRASE,
  );
  assert!(imported.status.success());
  let address = cli.json(&["wallet", "address"])["address"]
    .as_str()
    .unwrap()
    .to_string();
  assert_eq!(address, wallet(ACCOUNT).receive(0).address);
  say(format!(
    "regtest at block {}; ni's wallet is account {ACCOUNT}: {address}",
    chain.rpc.get_block_count().await.unwrap()
  ));
  if faucet.balance().await.unwrap().spendable < 300_000_000 {
    say("the faucet is low: mining 101 blocks");
    chain.mine(101).await;
  }
  let plan = faucet
    .plan_send(&address, Amount::Lit(100_000_000), &Options::default())
    .await
    .unwrap();
  faucet.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  let balance = cli.json(&["wallet", "balance"]);
  say(format!("funded: {} litoshis", balance["spendable"]));

  // 1. the command line: a name, waiting for its commit's block while this test mines it
  let stamp = SystemClock.now_ms() / 1000 % 100_000_000;
  let name = format!("cli{stamp}.ltc");
  register(&cli, &chain, &name).await;

  // a site, version 2, and version 1 again as version 3
  let dir = cli.home.join("site");
  cli.json(&["site", "init", dir.to_str().unwrap()]);
  let v1 = cli.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "-m",
    "first",
    "--yes",
  ]);
  let root = v1["root"].as_str().unwrap().to_string();
  chain.mine(1).await;
  std::fs::write(dir.join("index.html"), "<h1>Version 2</h1>\n").unwrap();
  let v2 = cli.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "-m",
    "second",
    "--yes",
  ]);
  assert_eq!(v2["root"], root.as_str());
  assert_eq!(
    v2["files"]["about.html"], v1["files"]["about.html"],
    "unchanged files are reused"
  );
  chain.mine(1).await;
  let v3 = cli.json(&["site", "restore", dir.to_str().unwrap(), "1", "--yes"]);
  chain.mine(1).await;
  let site = chain.get(&format!("/ni/api/site/{root}")).await.unwrap();
  assert_eq!(site["versions"].as_array().unwrap().len(), 3);
  assert_eq!(site["version"]["id"], v3["commit"]);
  assert_eq!(
    site["version"]["tree"]["index.html"], v1["files"]["index.html"],
    "version 3 is version 1's files"
  );
  let log = cli.json(&["site", "log", dir.to_str().unwrap()]);
  assert_eq!(log["versions"].as_array().unwrap().len(), 3);
  cli.json(&[
    "name",
    "set",
    &name,
    "--site",
    dir.to_str().unwrap(),
    "--yes",
  ]);
  chain.mine(1).await;
  let info = chain.get(&format!("/ni/api/name/{name}")).await.unwrap();
  assert_eq!(info["set"]["site"], root.as_str());
  say(format!(
    "site {root}: versions 1, 2 and 3 (1 restored); {name} points at it"
  ));

  // 2. MCP under an allowance: the passphrase remembered for agents, and the user's allowance (a new agent asks)
  let remembered = cli.json(&["unlock", "--remember"]);
  assert_eq!(remembered["remembered"], true);
  let _forget = Forget(cli.home.clone());
  cli.json(&[
    "agents", "policy", "set", "--agent", "e2e", "--mode", "allow",
  ]);
  let mut mcp = Mcp::start(&cli, "e2e");
  let status = mcp.call("status", json!({}));
  assert_eq!(status["locked"], false, "{status}");
  assert_eq!(status["allowance"]["mode"], "allow");
  let agent_name = format!("mcp{stamp}.ltc");
  assert_eq!(
    mcp.call("lookup_name", json!({ "name": agent_name }))["available"],
    true
  );
  let plan = mcp.call("plan_name_claim", json!({ "name": agent_name }));
  let agent_registration = plan["inscriptions"][0]["id"].clone();
  let claimed = mcp.call("confirm", json!({ "planId": plan["id"] }));
  assert_eq!(claimed["result"], "confirmed", "{claimed}");
  assert_eq!(claimed["operation"]["state"], "committed");
  chain.mine(1).await;
  let followed = mcp.call("activity", json!({ "id": plan["id"], "follow": true }));
  assert_eq!(followed["operations"][0]["state"], "revealed", "{followed}");
  let page = "<h1>Made by an agent</h1>";
  let plan = mcp.call(
    "plan_site_publish",
    json!({ "files": { "index.html": { "text": page } }, "message": "by MCP" }),
  );
  let published = mcp.call("confirm", json!({ "planId": plan["id"] }));
  assert_eq!(published["result"], "confirmed", "{published}");
  let agent_root = published["operation"]["site"].as_str().unwrap().to_string();
  chain.mine(1).await;
  let info = chain
    .get(&format!("/ni/api/name/{agent_name}"))
    .await
    .expect("the agent's name resolves");
  assert_eq!(info["registration"]["id"], agent_registration);
  assert!(
    chain
      .get(&format!("/ni/api/site/{agent_root}"))
      .await
      .is_some()
  );
  say(format!(
    "the agent claimed {agent_name} and published {agent_root}, confirming by its allowance"
  ));

  // 3. without an allowance: needs approval → `noshi approve` → final
  cli.json(&["agents", "policy", "set", "--agent", "e2e", "--mode", "ask"]);
  let to = wallet(ACCOUNT + 1).receive(0).address;
  let plan = mcp.call("plan_send", json!({ "to": to, "amount": 1_000_000 }));
  let waiting = mcp.call("confirm", json!({ "planId": plan["id"] }));
  assert_eq!(waiting["result"], "needs-approval", "{waiting}");
  let approval = waiting["approval"].as_str().unwrap().to_string();
  say(format!(
    "needs approval ({}): {}",
    waiting["reason"], waiting["next"]
  ));
  let approved = cli.json(&["approve", &approval, "--yes"]);
  assert_eq!(approved["operation"]["txids"][0], plan["id"]);
  let done = mcp.call("confirm", json!({ "planId": plan["id"] }));
  assert_eq!(done["result"], "confirmed");
  // six confirmations later it is final (followed in one step)
  chain.mine(1).await;
  let followed = mcp.call("activity", json!({ "id": plan["id"], "follow": true }));
  assert_eq!(
    followed["operations"][0]["state"], "confirmed",
    "{followed}"
  );
  chain.mine(5).await;
  let followed = mcp.call("activity", json!({ "id": plan["id"], "follow": true }));
  assert_eq!(followed["operations"][0]["state"], "final", "{followed}");
  let log = cli.json(&["agents", "log", "--agent", "e2e"]);
  let decisions = log["entries"]
    .as_array()
    .unwrap()
    .iter()
    .map(|e| e["decision"].as_str().unwrap().to_string())
    .collect::<Vec<_>>();
  assert!(decisions.contains(&"approved".to_string()), "{decisions:?}");
  say(format!(
    "approved by the user and final; the audit log: {decisions:?}"
  ));
  mcp.child.kill().unwrap();
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the box's regtest chain: run it through tools/box.sh --regtest"]
async fn one_coin() {
  let chain = Chain::new();
  let faucet = chain.faucet(&temp("faucet"));
  // the first of accounts 50 to 59 that was never used: nothing at its addresses (coins at receive(0), inscriptions
  // at receive(1), each spend's change at a change address of its own)
  let mut fresh = None;
  for account in 50..=59 {
    let w = wallet(account);
    let mut used = false;
    let addresses = [w.receive(0).address, w.receive(1).address]
      .into_iter()
      .chain((0..20).map(|i| w.change(i).address));
    for address in addresses {
      used |= !chain
        .ord
        .outputs(&address, "any")
        .await
        .unwrap()
        .unwrap_or_default()
        .is_empty();
    }
    if !used {
      fresh = Some(account);
      break;
    }
  }
  let account = fresh.expect("accounts 50 to 59 were all used: take other fresh ones");
  let cli = Cli {
    home: temp("one-coin"),
  };
  let imported = cli.output(
    &["wallet", "import", "--account", &account.to_string()],
    PHRASE,
  );
  assert!(imported.status.success());
  let address = wallet(account).receive(0).address;

  // one coin, as the playground's faucet drips it
  if faucet.balance().await.unwrap().spendable < 100_000_000 {
    say("the faucet is low: mining 101 blocks");
    chain.mine(101).await;
  }
  let plan = faucet
    .plan_send(&address, Amount::Lit(5_000_000), &Options::default())
    .await
    .unwrap();
  faucet.confirm(&plan).await.unwrap();
  chain.mine(1).await;
  let coins = cli.json(&["coins"])["coins"].as_array().unwrap().clone();
  assert_eq!(coins.len(), 1, "{coins:?}");
  assert_eq!(coins[0]["value"], 5_000_000);
  say(format!(
    "account {account} ({address}): one coin of 5,000,000 litoshis"
  ));

  // a name claimed with it, to final; what is left is one coin, the claim's change
  let stamp = SystemClock.now_ms() / 1000 % 100_000_000;
  let name = format!("one{stamp}.ltc");
  let registered = register(&cli, &chain, &name).await;
  let coins = cli.json(&["coins"])["coins"].as_array().unwrap().clone();
  let spendable = coins
    .iter()
    .filter(|c| c["spendable"] == true)
    .collect::<Vec<_>>();
  assert_eq!(spendable.len(), 1, "{coins:?}");
  say(format!(
    "{name} final; spendable: one coin of {} litoshis",
    spendable[0]["value"]
  ));

  // a new site, and the name pointed at it: one plan, paid by that coin
  let dir = cli.home.join("site");
  cli.json(&["site", "init", dir.to_str().unwrap()]);
  let shown = cli.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "--name",
    &name,
    "--dry-run",
  ]);
  let summary = shown["summary"]
    .as_array()
    .unwrap()
    .iter()
    .map(|line| line.as_str().unwrap().to_string())
    .collect::<Vec<_>>();
  assert!(
    summary
      .iter()
      .any(|line| line.starts_with(&format!("  point     {name}"))),
    "{summary:?}"
  );
  let published = cli.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "--name",
    &name,
    "-m",
    "one coin",
    "--yes",
  ]);
  let root = published["root"].as_str().unwrap().to_string();
  assert_eq!(published["name"], name.as_str());
  let operations = cli.json(&["activity"])["operations"]
    .as_array()
    .unwrap()
    .clone();
  let publish = operations
    .iter()
    .find(|o| o["kind"] == "site.publish")
    .unwrap();
  assert_eq!(
    publish["txids"].as_array().unwrap().len(),
    6,
    "one plan: the root, the version and the set, a commit and a reveal each"
  );
  chain.mine(1).await;
  let info = chain.get(&format!("/ni/api/name/{name}")).await.unwrap();
  assert_eq!(info["registration"]["id"], registered["registration"]);
  assert_eq!(info["set"]["site"], root.as_str());
  assert_eq!(info["set"]["id"], published["set"]);
  let site = chain.get(&format!("/ni/api/site/{root}")).await.unwrap();
  assert_eq!(site["version"]["id"], published["commit"]);
  say(format!(
    "site {root} and {name} pointed at it in one plan ({} litoshis), from one coin",
    published["total"]
  ));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore = "needs the box's regtest chain: run it through tools/box.sh --regtest"]
async fn guestbook() {
  let chain = Chain::new();
  let faucet = chain.faucet(&temp("faucet"));
  let (owner, visitor) = (
    Cli {
      home: temp("guestbook-owner"),
    },
    Cli {
      home: temp("guestbook-visitor"),
    },
  );
  if faucet.balance().await.unwrap().spendable < 300_000_000 {
    say("the faucet is low: mining 101 blocks");
    chain.mine(101).await;
  }
  for (cli, account) in [(&owner, 70), (&visitor, 71)] {
    let imported = cli.output(
      &["wallet", "import", "--account", &account.to_string()],
      PHRASE,
    );
    assert!(imported.status.success());
    let address = wallet(account).receive(0).address;
    let plan = faucet
      .plan_send(&address, Amount::Lit(50_000_000), &Options::default())
      .await
      .unwrap();
    faucet.confirm(&plan).await.unwrap();
  }
  chain.mine(1).await;

  // the owner's name and site, pointed at it in one plan; the visitor's name
  let stamp = SystemClock.now_ms() / 1000 % 100_000_000;
  let (site_name, visitor_name) = (format!("gbsite{stamp}.ltc"), format!("gbvisit{stamp}.ltc"));
  register(&owner, &chain, &site_name).await;
  let registered = register(&visitor, &chain, &visitor_name).await;
  let registration = registered["registration"].as_str().unwrap().to_string();
  let dir = owner.home.join("site");
  owner.json(&["site", "init", dir.to_str().unwrap()]);
  let published = owner.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "--name",
    &site_name,
    "-m",
    "with a guestbook",
    "--yes",
  ]);
  let root = published["root"].as_str().unwrap().to_string();
  chain.mine(1).await;
  let info = chain
    .get(&format!("/ni/api/name/{site_name}"))
    .await
    .unwrap();
  assert_eq!(info["set"]["site"], root.as_str());
  say(format!("{site_name} points at {root}"));

  // the plan first: without --yes nothing is sent (exit 2), and it says who signs and where
  let shown = visitor.output(
    &[
      "guestbook",
      "sign",
      &site_name,
      "Love",
      "the",
      "stars!",
      "--from",
      &visitor_name,
      "--json",
    ],
    "",
  );
  assert_eq!(shown.status.code(), Some(2));
  let shown = serde_json::from_slice::<Value>(&shown.stdout).unwrap();
  let summary = shown["summary"]
    .as_array()
    .unwrap()
    .iter()
    .map(|line| line.as_str().unwrap().to_string())
    .collect::<Vec<_>>();
  assert_eq!(summary[0], format!("Sign {site_name}'s guestbook"));
  assert!(
    summary
      .iter()
      .any(|line| line.starts_with(&format!("  from      {visitor_name}"))),
    "{summary:?}"
  );
  // then sent: as the visitor's name twice in a row, the second before the first is in a block, and anonymously by
  // the site's root id
  let message = "Love the stars! Come see my aquarium.";
  let named = visitor.json(&[
    "guestbook",
    "sign",
    &site_name,
    message,
    "--from",
    &visitor_name,
    "--yes",
  ]);
  let again = visitor.json(&[
    "guestbook",
    "sign",
    &site_name,
    "And again, before the block",
    "--from",
    &visitor_name,
    "--yes",
  ]);
  let anonymous = visitor.json(&[
    "guestbook",
    "sign",
    &root,
    "Hello from nobody\nand a second line",
    "--yes",
  ]);
  say("three signs in a row from one wallet, two as one name, none waiting for a block");
  // something that isn't a site has no guestbook: refused before anything is spent
  let refused = visitor.output(
    &["guestbook", "sign", &registration, "hi", "--yes", "--json"],
    "",
  );
  assert_eq!(refused.status.code(), Some(1));
  let refused = serde_json::from_slice::<Value>(&refused.stdout).unwrap();
  assert!(
    refused["error"].as_str().unwrap().contains("is not a site"),
    "{refused}"
  );
  chain.mine(1).await;

  // all on-chain: the op as every indexer reads it, the named ones children of the visitor's registration, each at
  // the visitor's inscription address
  for (sign, name, text, parents) in [
    (
      &named,
      Some(visitor_name.clone()),
      message,
      vec![registration.clone()],
    ),
    (
      &again,
      Some(visitor_name.clone()),
      "And again, before the block",
      vec![registration.clone()],
    ),
    (
      &anonymous,
      None,
      "Hello from nobody\nand a second line",
      Vec::new(),
    ),
  ] {
    let id = sign["sign"].as_str().unwrap();
    let op = chain
      .ord
      .content(id)
      .await
      .unwrap()
      .expect("the sign is on ord")
      .op();
    assert_eq!(
      op,
      Some(Op::Sign {
        site: root.clone(),
        name,
        message: text.into(),
      }),
      "{id}"
    );
    let inscription = chain.ord.inscription_json(id).await.unwrap().unwrap();
    assert_eq!(inscription["parents"], json!(parents), "{id}");
    assert_eq!(
      inscription["address"],
      wallet(71).receive(1).address,
      "the visitor keeps it, apart from its coins"
    );
    say(format!(
      "on ord: {id} in block {}, {} ({} litoshis)",
      inscription["height"],
      op.as_ref().unwrap().to_json(),
      sign["total"]
    ));
  }

  // the guestbook as the mirror lists it, newest first
  let list = || {
    let listed = visitor.output(&["guestbook", "list", &site_name, "--json"], "");
    serde_json::from_slice::<Value>(&listed.stdout).unwrap()
  };
  let listed = list();
  let ids = |listed: &Value| {
    listed["entries"]
      .as_array()
      .unwrap_or_else(|| panic!("the mirror lists no guestbooks: {listed}"))
      .iter()
      .map(|entry| entry["id"].as_str().unwrap().to_string())
      .collect::<Vec<_>>()
  };
  let all = ids(&listed);
  for sign in [&named, &again, &anonymous] {
    assert!(
      all.contains(&sign["sign"].as_str().unwrap().to_string()),
      "{listed}"
    );
  }
  let find = |listed: &Value, sign: &Value| {
    listed["entries"]
      .as_array()
      .unwrap()
      .iter()
      .find(|entry| entry["id"] == sign["sign"])
      .cloned()
  };
  assert_eq!(
    find(&listed, &named).unwrap()["name"],
    visitor_name.as_str()
  );
  assert_eq!(find(&listed, &anonymous).unwrap()["name"], Value::Null);
  assert_eq!(listed["site"], root.as_str());
  say(format!(
    "noshi guestbook list {site_name}: {} entries, newest first",
    all.len()
  ));

  // the owner's rules: the visitor's name hidden; names only; the name shown again
  let rules = |args: &[&str]| {
    let mut all = vec!["guestbook"];
    all.extend(args);
    all.push("--yes");
    owner.json(&all)
  };
  let hidden = rules(&["hide", &site_name, &visitor_name]);
  assert_eq!(hidden["hide"], json!([visitor_name]));
  chain.mine(1).await;
  let listed = list();
  assert_eq!(listed["rules"]["hide"], json!([visitor_name]), "{listed}");
  assert!(find(&listed, &named).is_none() && find(&listed, &again).is_none());
  assert!(find(&listed, &anonymous).is_some());
  assert!(listed["hidden"].as_u64().unwrap() >= 2);
  say(format!(
    "hidden {visitor_name}: {} hidden",
    listed["hidden"]
  ));

  let names_only = rules(&["signers", &site_name, "names"]);
  assert_eq!(names_only["signers"], "names");
  assert_eq!(
    names_only["hide"],
    json!([visitor_name]),
    "the hide list is kept"
  );
  chain.mine(1).await;
  let listed = list();
  assert_eq!(listed["rules"]["signers"], "names", "{listed}");
  assert!(find(&listed, &anonymous).is_none(), "anonymous entries go");
  let turned_away = visitor.output(&["guestbook", "sign", &root, "hi", "--yes", "--json"], "");
  assert_eq!(turned_away.status.code(), Some(1));
  let turned_away = serde_json::from_slice::<Value>(&turned_away.stdout).unwrap();
  assert!(
    turned_away["error"]
      .as_str()
      .unwrap()
      .contains("names only"),
    "{turned_away}"
  );

  rules(&["unhide", &site_name, &visitor_name]);
  chain.mine(1).await;
  let listed = list();
  assert_eq!(listed["rules"]["hide"], json!([]), "{listed}");
  assert!(find(&listed, &named).is_some() && find(&listed, &again).is_some());
  assert!(find(&listed, &anonymous).is_none(), "still names only");
  say("names only, then the name shown again: the mirror follows the newest rules");
}
