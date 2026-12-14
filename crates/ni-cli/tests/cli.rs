// The `ni` binary against a fake chain (ord, esplora, an indexer and a netview on one local HTTP server): the version
// and usage, a wallet, a payment shown then sent, a site published, a name claimed in two steps, coin control, the
// network view, the MCP server over stdio (initialize, tools/list, plan → confirm, which waits for the user, → `ni
// approve` → confirmed), `noshi agents connect` writing a client's config into a temporary HOME, and the audit log.

use {
  serde_json::{Value, json},
  std::{
    collections::HashSet,
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    sync::{Arc, Mutex},
    thread,
  },
};

const PHRASE: &str =
  "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const PASSPHRASE: &str = "a passphrase for ni tests";
const ACCOUNT: &str = "33";
const TIP: u32 = 100;

/// One local server for ord, esplora (/api) and the indexer (/ni/api): two coins for the wallet's two addresses,
/// every transaction taken and "mined" at the tip at once.
struct Chain {
  url: String,
  sent: Arc<Mutex<Vec<String>>>,
}

fn coin(outpoint: &str, value: u64, address: &str) -> Value {
  json!({ "address": address, "confirmations": 3, "indexed": true, "inscriptions": [], "outpoint": outpoint,
    "runes": {}, "spent": false, "transaction": outpoint.split(':').next(), "value": value })
}

/// A netview's answers (packages/netview): a synced node at the tip, an empty mempool, one block with a name claimed.
fn netview(part: &str) -> Value {
  let hash = "ab".repeat(32);
  match part {
    "node" => json!({ "state": "synced", "chain": "regtest", "network": "regtest",
      "version": "Litecoin Core 0.21.5.8", "height": TIP, "headers": TIP, "sync": 100, "reindexing": false,
      "peers": 1, "peersIn": 0, "peersOut": 1, "uptime": 600, "sizeOnDisk": 1000, "mweb": null,
      "tip": { "hash": hash, "height": TIP, "mediantime": 1_793_472_000 }, "updated": 1_793_472_600 }),
    "mempool" => {
      json!({ "txs": 0, "vsize": 0, "usage": 0, "maxUsage": 300_000_000, "totalFee": 0, "minFee": 1,
      "blocks": 0, "histogram": [], "next": { "txs": 0, "vsize": 0, "weight": 0, "fees": 0, "feeRange": null,
      "medianFee": null }, "estimates": { "1": null, "3": null, "6": null }, "updated": 1_793_472_600 })
    }
    "blocks" => {
      json!({ "tip": TIP, "blocks": [{ "height": TIP, "hash": hash, "prev": "cd".repeat(32),
      "time": 1_793_472_398, "mediantime": 1_793_472_000, "txs": 3, "size": 900, "weight": 3000,
      "fees": { "min": 1, "max": 9, "median": 2, "percentiles": [1, 1, 2, 4, 9], "avg": 3, "total": 900 },
      "subsidy": 5_000_000_000u64, "mweb": null, "ni": { "inscriptions": 1, "active": true, "pending": false,
      "more": 0, "final": false, "ops": [{ "kind": "name", "id": format!("{hash}i0"), "name": "alice.ltc",
      "counts": true }] } }] })
    }
    _ => {
      json!({ "ord": { "up": true, "chain": "regtest", "height": TIP, "inscriptions": 1, "runes": null,
      "sats": false, "addresses": true, "lag": 0 }, "ni": { "up": true, "chain": "regtest", "start": 0,
      "height": TIP, "names": 1, "sites": null, "rings": null, "ops": null, "lag": 0 }, "updated": 1_793_472_600 })
    }
  }
}

fn respond(stream: &mut std::net::TcpStream, status: u16, kind: &str, body: &[u8]) {
  let head = format!(
    "HTTP/1.1 {status} OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
    body.len()
  );
  let _ = stream.write_all(head.as_bytes());
  let _ = stream.write_all(body);
}

fn chain(receive: String, change: String) -> Chain {
  let listener = TcpListener::bind("127.0.0.1:0").unwrap();
  let url = format!("http://{}", listener.local_addr().unwrap());
  let sent = Arc::new(Mutex::new(Vec::<String>::new()));
  let txids = Arc::new(Mutex::new(HashSet::<String>::new()));
  {
    let sent = sent.clone();
    thread::spawn(move || {
      for stream in listener.incoming() {
        let Ok(mut stream) = stream else { continue };
        let sent = sent.clone();
        let txids = txids.clone();
        let (receive, change) = (receive.clone(), change.clone());
        thread::spawn(move || {
          let mut reader = BufReader::new(stream.try_clone().unwrap());
          let mut request = String::new();
          if reader.read_line(&mut request).is_err() {
            return;
          }
          let mut length = 0;
          loop {
            let mut header = String::new();
            reader.read_line(&mut header).unwrap();
            if header.trim().is_empty() {
              break;
            }
            if let Some((name, value)) = header.split_once(':')
              && name.eq_ignore_ascii_case("content-length")
            {
              length = value.trim().parse().unwrap();
            }
          }
          let mut body = vec![0; length];
          reader.read_exact(&mut body).unwrap();
          let mut parts = request.split_whitespace();
          let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
          let (path, query) = target.split_once('?').unwrap_or((target, ""));
          let path = path.replace("%3A", ":");
          let a = format!("{}:0", "aa".repeat(32));
          let b = format!("{}:1", "bb".repeat(32));
          let json = |stream: &mut std::net::TcpStream, value: Value| {
            respond(
              stream,
              200,
              "application/json",
              value.to_string().as_bytes(),
            )
          };
          if let Some(address) = path.strip_prefix("/outputs/") {
            let coins = match (address, query) {
              (_, "type=inscribed") => json!([]),
              (a2, _) if a2 == receive => json!([coin(&a, 100_000_000, &receive)]),
              (a2, _) if a2 == change => json!([coin(&b, 30_000, &change)]),
              _ => json!([]),
            };
            json(&mut stream, coins);
          } else if let Some(outpoint) = path.strip_prefix("/output/") {
            json(&mut stream, coin(outpoint, 10_000, &receive));
          } else if path == "/blockheight" || path == "/api/blocks/tip/height" {
            respond(&mut stream, 200, "text/plain", TIP.to_string().as_bytes());
          } else if path == "/ni/api/status" {
            json(&mut stream, json!({ "height": TIP }));
          } else if path == "/ni/api/files" {
            // two pages of images: the first says there's more, the one before the second file is the last
            let first = format!("{}i0", "cc".repeat(32));
            let second = format!("{}i0", "dd".repeat(32));
            let file = |id: &str| {
              json!({ "id": id, "number": 7, "height": TIP, "time": 1_700_000_000,
              "type": "image/png", "kind": "image", "bytes": 2_048 })
            };
            if query.contains("before=") {
              json(
                &mut stream,
                json!({ "files": [file(&second)], "more": false }),
              );
            } else {
              assert!(query.contains("type=image"), "{query}");
              json(
                &mut stream,
                json!({ "files": [file(&first)], "more": true }),
              );
            }
          } else if path == "/ni/api/files/types" {
            json(
              &mut stream,
              json!({ "kinds": [{ "kind": "image", "count": 3,
              "types": [{ "type": "image/png", "count": 2 }, { "type": "image/gif", "count": 1 }] }] }),
            );
          } else if let Some(part) = path.strip_prefix("/netview/") {
            json(&mut stream, netview(part));
          } else if path == "/api/tx" && method == "POST" {
            let hex = String::from_utf8(body).unwrap();
            let tx =
              bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&hex).unwrap();
            let txid = tx.compute_txid().to_string();
            txids.lock().unwrap().insert(txid.clone());
            sent.lock().unwrap().push(hex);
            respond(&mut stream, 200, "text/plain", txid.as_bytes());
          } else if let Some(txid) = path
            .strip_prefix("/api/tx/")
            .and_then(|rest| rest.strip_suffix("/status"))
          {
            if txids.lock().unwrap().contains(txid) {
              json(
                &mut stream,
                json!({ "confirmed": true, "block_height": TIP }),
              );
            } else {
              respond(&mut stream, 404, "text/plain", b"Transaction not found");
            }
          } else {
            respond(
              &mut stream,
              404,
              "application/json",
              b"{\"error\":\"not found\"}",
            );
          }
        });
      }
    });
  }
  Chain { url, sent }
}

fn ni_bin() -> &'static str {
  env!("CARGO_BIN_EXE_noshi")
}

struct Ni {
  home: PathBuf,
  chain: Chain,
  fake_home: PathBuf,
}

fn temp(what: &str) -> PathBuf {
  // tests run side by side, and macOS's clock moves in microseconds: a count keeps two folders apart
  static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
  let dir = std::env::temp_dir().join(format!(
    "ni-cli-{what}-{}-{}-{}",
    std::process::id(),
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
    std::time::SystemTime::now()
      .duration_since(std::time::UNIX_EPOCH)
      .unwrap()
      .subsec_nanos()
  ));
  std::fs::create_dir_all(&dir).unwrap();
  dir
}

impl Ni {
  fn command(&self, args: &[&str]) -> Command {
    let mut command = Command::new(ni_bin());
    command
      .args(args)
      .env_clear()
      .env("PATH", std::env::var("PATH").unwrap_or_default())
      .env("HOME", &self.fake_home)
      .env("NI_HOME", &self.home)
      .env("NI_NETWORK", "regtest")
      .env("NI_ORD", &self.chain.url)
      .env("NI_ESPLORA", format!("{}/api", self.chain.url))
      .env("NI_INDEXER", &self.chain.url)
      .env("NI_FEE_RATE", "1")
      .env("NI_PASSPHRASE", PASSPHRASE)
      // a debug build's stand-in for the OS keychain (ni-agent's keychain::os), so tests never touch the real one
      .env("NI_TEST_KEYCHAIN", self.fake_home.join("keychain"));
    // Winsock needs the system directory even when the test isolates the user's environment.
    #[cfg(windows)]
    command.env("SystemRoot", std::env::var_os("SystemRoot").unwrap());
    command
  }

  fn run(&self, args: &[&str], stdin: &str) -> Output {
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

  /// A command with --json: its exit code and JSON.
  fn json(&self, args: &[&str]) -> (i32, Value) {
    let mut all = args.to_vec();
    all.push("--json");
    let output = self.run(&all, "");
    let text = String::from_utf8_lossy(&output.stdout);
    let value = serde_json::from_str(&text).unwrap_or_else(|_| {
      panic!(
        "ni {args:?}: not JSON: {text}\n{}",
        String::from_utf8_lossy(&output.stderr)
      )
    });
    (output.status.code().unwrap(), value)
  }
}

fn setup() -> Ni {
  setup_account(ACCOUNT)
}

fn setup_account(account: &str) -> Ni {
  let home = temp("home");
  // no node: regtest's default RPC is the box's tunnel
  std::fs::write(
    home.join("config.json"),
    r#"{ "network": "regtest", "networks": { "regtest": { "rpc": null } } }"#,
  )
  .unwrap();
  let fake_home = temp("user");
  // the wallet's addresses, for the fake chain's coins
  let probe = temp("probe");
  let output = Command::new(ni_bin())
    .args(["wallet", "import", "--account", account, "--json"])
    .env_clear()
    .env("NI_HOME", &probe)
    .env("NI_NETWORK", "regtest")
    .env("NI_PASSPHRASE", PASSPHRASE)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .and_then(|mut child| {
      child.stdin.take().unwrap().write_all(PHRASE.as_bytes())?;
      child.wait_with_output()
    })
    .unwrap();
  assert!(output.status.success(), "{output:?}");
  let info = std::fs::read_to_string(probe.join("wallet.json")).unwrap();
  let info = serde_json::from_str::<Value>(&info).unwrap();
  let chain = chain(
    info["addresses"]["regtest"].as_str().unwrap().into(),
    info["change"]["regtest"].as_str().unwrap().into(),
  );
  Ni {
    home,
    chain,
    fake_home,
  }
}

#[test]
fn version_usage_and_errors() {
  let ni = setup();
  let version = ni.run(&["--version"], "");
  assert_eq!(
    String::from_utf8_lossy(&version.stdout).trim(),
    format!("noshi (The New Internet) {}", env!("CARGO_PKG_VERSION"))
  );
  // nothing after `ni` and no terminal (a script, an agent): the help and exit 1, never the app
  let bare = ni.run(&[], "");
  assert_eq!(bare.status.code(), Some(1));
  assert!(String::from_utf8_lossy(&bare.stdout).contains("Commands:"));
  assert_eq!(ni.run(&["--help"], "").status.code(), Some(0));
  let unknown = ni.run(&["frobnicate"], "");
  assert_eq!(unknown.status.code(), Some(1));
  let help =
    String::from_utf8_lossy(&ni.run(&["name", "register", "--help"], "").stdout).into_owned();
  assert!(help.contains("Example:"), "{help}");
  // refusals before any server
  let (code, json) = ni.json(&["name", "register", "not a name"]);
  assert_eq!(code, 1);
  assert!(json["error"].as_str().unwrap().contains("is not a name"));
  let (code, json) = ni.json(&["wallet", "send", "x", "0.000000001"]);
  assert_eq!(code, 1);
  assert!(
    json["error"]
      .as_str()
      .unwrap()
      .contains("not an LTC amount")
  );
  let (code, json) = ni.json(&["wallet", "address"]);
  assert_eq!((code, json["code"].as_str()), (1, Some("no-wallet")));

  // inscribing is free and says so; the old serviceFee key is gone
  let help = String::from_utf8_lossy(&ni.run(&["config", "--help"], "").stdout).into_owned();
  assert!(help.contains("Inscribing is free"), "{help}");
  assert!(!help.contains("serviceFee"), "{help}");
  let (_, config) = ni.json(&["config"]);
  assert_eq!(config.get("serviceFee"), None);
  let (code, json) = ni.json(&["config", "set", "serviceFee", "0"]);
  assert_eq!(code, 1);
  assert!(
    json["error"].as_str().unwrap().contains("Unknown key"),
    "{json}"
  );
}

#[test]
fn the_network_view() {
  let ni = setup();
  // from the servers: the tip from esplora; what only a node, a block list or an index tells is unknown
  let (code, view) = ni.json(&["network"]);
  assert_eq!(code, 0, "{view}");
  assert_eq!(view["source"], "servers");
  assert_eq!(view["node"]["height"], TIP);
  assert_eq!(view["blocks"], Value::Null);
  for path in ["node.version", "mempool.next", "blocks"] {
    assert!(
      view["unknown"].as_array().unwrap().contains(&json!(path)),
      "{path}: {view}"
    );
  }
  // from a netview: its JSON, and the words for people
  let netview = format!("{}/netview", ni.chain.url);
  let output = ni
    .command(&["network", "--json"])
    .env("NI_NETVIEW", &netview)
    .output()
    .unwrap();
  let view = serde_json::from_slice::<Value>(&output.stdout).unwrap();
  assert_eq!(view["source"], "netview", "{view}");
  assert_eq!(view["unknown"], json!([]));
  assert_eq!(view["blocks"][0]["ni"]["ops"][0]["name"], "alice.ltc");
  let output = ni
    .command(&["network"])
    .env("NI_NETVIEW", &netview)
    .output()
    .unwrap();
  let text = String::from_utf8_lossy(&output.stdout);
  for line in [
    "Network    regtest, read from its netview",
    "Node       synced, block 100, Litecoin Core 0.21.5.8, 1 peer",
    "NI index   block 100, up to date, 1 name",
    "alice.ltc was claimed",
  ] {
    assert!(text.contains(line), "{line}:\n{text}");
  }
  let help = String::from_utf8_lossy(&ni.run(&["network", "--help"], "").stdout).into_owned();
  assert!(
    help.contains("noshi --network playground network"),
    "{help}"
  );
  let (code, json) = ni.json(&["network", "--blocks", "31"]);
  assert_eq!(code, 1);
  assert!(json["error"].as_str().unwrap().contains("1 to 30"));
}

#[test]
fn files_by_kind_and_their_pages() {
  let ni = setup();
  let (code, page) = ni.json(&["files", "--of", "image", "--limit", "1"]);
  assert_eq!(code, 0, "{page}");
  assert_eq!(page["chain"], "litecoin");
  assert_eq!(page["files"][0]["kind"], "image");
  assert_eq!(page["more"], true);
  let next = page["before"].as_str().unwrap().to_string();
  assert_eq!(next, format!("{}i0", "cc".repeat(32)));
  // a person is told how to ask for the next page, with the same filter
  let text = String::from_utf8_lossy(&ni.run(&["files", "--of", "image"], "").stdout).into_owned();
  assert!(
    text.contains(&format!("More: noshi files --of image --before {next}")),
    "{text}"
  );
  let (_, last) = ni.json(&["files", "--of", "image", "--before", &next]);
  assert_eq!(last["more"], false);
  assert!(last["before"].is_null());
  let (code, types) = ni.json(&["files", "types"]);
  assert_eq!(code, 0, "{types}");
  assert_eq!(types["kinds"][0]["count"], 3);
  assert_eq!(types["kinds"][0]["types"][1]["type"], "image/gif");
  // a chain there is none of
  let (code, wrong) = ni.json(&["files", "--chain", "dogecoin"]);
  assert_eq!(code, 1, "{wrong}");
}

#[test]
fn wallet_site_name_and_coins() {
  let ni = setup();
  let imported = ni.run(
    &["wallet", "import", "--account", ACCOUNT, "--json"],
    PHRASE,
  );
  assert!(imported.status.success(), "{imported:?}");
  let (_, address) = ni.json(&["wallet", "address"]);
  assert!(address["address"].as_str().unwrap().starts_with("rltc1p"));
  let (code, balance) = ni.json(&["wallet", "balance"]);
  assert_eq!(code, 0, "{balance}");
  assert_eq!(balance["spendable"], 100_030_000);
  let (_, status) = ni.json(&["status"]);
  assert_eq!(status["ordHeight"], TIP);
  assert_eq!(status["indexerHeight"], TIP);

  // a payment: shown and exit 2, a dry run, then sent
  let to = address["address"].as_str().unwrap().to_string();
  let (code, waiting) = ni.json(&["wallet", "send", &to, "0.01"]);
  assert_eq!(code, 2, "{waiting}");
  assert_eq!(waiting["code"], "not-sent");
  assert!(
    waiting["summary"][0]
      .as_str()
      .unwrap()
      .starts_with("Send 0.01000000 LTC")
  );
  let (code, dry) = ni.json(&["wallet", "send", &to, "0.01", "--dry-run"]);
  assert_eq!((code, &dry["dryRun"]), (0, &json!(true)));
  assert_eq!(dry["amount"], 1_000_000);
  let (code, sent) = ni.json(&["wallet", "send", &to, "0.01", "--yes"]);
  assert_eq!(code, 0, "{sent}");
  assert_eq!(sent["txid"], dry["txid"]);
  assert_eq!(ni.chain.sent.lock().unwrap().len(), 1);
  // people get the plan in LTC; --details adds the inputs and outputs
  let text = ni.run(
    &["wallet", "send", &to, "0.01", "--dry-run", "--details"],
    "",
  );
  let text = String::from_utf8_lossy(&text.stdout).into_owned();
  assert!(text.contains("cost      0.01"), "{text}");
  assert!(text.contains("    in   "), "{text}");

  // a site: the root and version 1, then the folder remembers it
  let dir = ni.home.join("mysite");
  let (code, init) = ni.json(&["site", "init", dir.to_str().unwrap()]);
  assert_eq!(code, 0, "{init}");
  assert_eq!(init["files"].as_array().unwrap().len(), 6);
  // a tip: asked for where the network has no tip address, it is refused, and nothing is made up
  let (code, tipped) = ni.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "--tip",
    "20000",
    "--dry-run",
  ]);
  assert_eq!(code, 1, "{tipped}");
  assert!(
    tipped["error"]
      .as_str()
      .unwrap()
      .contains("no tip address on regtest"),
    "{tipped}"
  );
  let bad = ni.run(&["name", "register", "alice.ltc", "--tip", "0.0002"], "");
  assert_eq!(bad.status.code(), Some(1), "a tip is whole litoshis");
  let (code, published) = ni.json(&[
    "site",
    "publish",
    dir.to_str().unwrap(),
    "--yes",
    "-m",
    "first",
    "--tip",
    "0",
    "--description",
    "My very first page",
    "--type",
    "app",
  ]);
  assert_eq!(code, 0, "{published}");
  // the root carries what the site says of itself
  let said = "My very first page"
    .bytes()
    .map(|b| format!("{b:02x}"))
    .collect::<String>();
  assert!(
    ni.chain
      .sent
      .lock()
      .unwrap()
      .iter()
      .any(|tx| format!("{tx:?}").contains(&said)),
    "the description is in no transaction sent"
  );
  let root = published["root"].as_str().unwrap();
  assert!(
    published["files"]["index.html"]
      .as_str()
      .unwrap()
      .contains('i')
  );
  assert_eq!(
    published["urls"][0],
    format!("{}/content/{root}", ni.chain.url)
  );
  let state = std::fs::read_to_string(dir.join(".ni.json")).unwrap();
  assert!(state.contains(root));
  assert_eq!(
    ni.chain.sent.lock().unwrap().len(),
    5,
    "two commits and two reveals"
  );

  // a name: the name alone, commit and reveal sent together
  let (code, claimed) = ni.json(&["name", "register", "alice.ltc", "--yes"]);
  assert_eq!(code, 0, "{claimed}");
  assert_eq!(claimed["name"], "alice.ltc");
  assert_eq!(ni.chain.sent.lock().unwrap().len(), 7);
  let (_, activity) = ni.json(&["activity"]);
  let kinds = activity["operations"]
    .as_array()
    .unwrap()
    .iter()
    .map(|o| o["kind"].as_str().unwrap().to_string())
    .collect::<Vec<_>>();
  assert_eq!(kinds, ["send", "site.publish", "name.claim"]);

  // coin control
  let (_, coins) = ni.json(&["coins"]);
  let outpoint = coins["coins"][0]["outpoint"].as_str().unwrap().to_string();
  let (code, _) = ni.json(&["coins", "freeze", &outpoint]);
  assert_eq!(code, 0);
  let (_, coins) = ni.json(&["coins"]);
  assert_eq!(coins["coins"][0]["frozen"], true);
  assert_eq!(coins["coins"][0]["spendable"], false);
  let (_, balance) = ni.json(&["wallet", "balance"]);
  assert_eq!(balance["frozen"], 100_000_000);
  let (code, labelled) = ni.json(&["coins", "label", &outpoint, "savings"]);
  assert_eq!((code, &labelled["label"]), (0, &json!("savings")));
}

/// An MCP client on `noshi mcp`'s stdio: newline-delimited JSON-RPC.
struct Mcp {
  child: Child,
  lines: BufReader<std::process::ChildStdout>,
  next: u64,
}

impl Mcp {
  fn request(&mut self, method: &str, params: Value) -> Value {
    self.next += 1;
    let id = self.next;
    let message = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
    let stdin = self.child.stdin.as_mut().unwrap();
    writeln!(stdin, "{message}").unwrap();
    stdin.flush().unwrap();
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

  fn notify(&mut self, method: &str) {
    let stdin = self.child.stdin.as_mut().unwrap();
    writeln!(stdin, "{}", json!({ "jsonrpc": "2.0", "method": method })).unwrap();
  }

  fn call(&mut self, name: &str, arguments: Value) -> Value {
    let answer = self.request(
      "tools/call",
      json!({ "name": name, "arguments": arguments }),
    );
    answer["result"].clone()
  }
}

fn read_json(path: &Path) -> Value {
  serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[test]
fn mcp_plan_confirm_approve_and_connect() {
  let ni = setup();
  let imported = ni.run(&["wallet", "import", "--account", ACCOUNT], PHRASE);
  assert!(imported.status.success());
  let mut child = ni
    .command(&["mcp", "--agent", "tester"])
    .env_remove("NI_PASSPHRASE")
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .spawn()
    .unwrap();
  let lines = BufReader::new(child.stdout.take().unwrap());
  let mut mcp = Mcp {
    child,
    lines,
    next: 0,
  };
  let init = mcp.request(
    "initialize",
    json!({ "protocolVersion": "2025-06-18", "capabilities": {},
      "clientInfo": { "name": "ni-test", "version": "0" } }),
  );
  assert_eq!(
    init["result"]["serverInfo"]["name"], "new-internet",
    "{init}"
  );
  assert!(
    init["result"]["instructions"]
      .as_str()
      .unwrap()
      .contains("litoshis")
  );
  mcp.notify("notifications/initialized");
  let tools = mcp.request("tools/list", json!({}));
  let names = tools["result"]["tools"]
    .as_array()
    .unwrap()
    .iter()
    .map(|t| t["name"].as_str().unwrap().to_string())
    .collect::<Vec<_>>();
  for name in [
    "status",
    "plan_name_claim",
    "plan_site_publish",
    "confirm",
    "faucet",
  ] {
    assert!(names.contains(&name.to_string()), "{name}");
  }
  let confirm = tools["result"]["tools"]
    .as_array()
    .unwrap()
    .iter()
    .find(|t| t["name"] == "confirm")
    .unwrap();
  assert_eq!(confirm["annotations"]["destructiveHint"], true);

  // a plan, then a confirm: the wallet isn't unlocked for agents here, so the user decides
  let status = mcp.call("status", json!({}));
  assert_eq!(status["structuredContent"]["locked"], true);
  let to = status["structuredContent"]["address"]
    .as_str()
    .unwrap()
    .to_string();
  let plan = mcp.call("plan_send", json!({ "to": to, "amount": 2_000_000 }));
  assert_eq!(plan["isError"], false, "{plan}");
  let plan_id = plan["structuredContent"]["id"]
    .as_str()
    .unwrap()
    .to_string();
  assert_eq!(plan["structuredContent"]["fees"]["payment"], 2_000_000);
  let waiting = mcp.call("confirm", json!({ "planId": plan_id }));
  let waiting = &waiting["structuredContent"];
  assert_eq!(waiting["result"], "needs-approval", "{waiting}");
  let approval = waiting["approval"].as_str().unwrap().to_string();

  // the user: the request, then noshi approve (without --yes it shows the plan and waits)
  let (_, approvals) = ni.json(&["agents", "approvals"]);
  assert_eq!(approvals["approvals"][0]["id"], approval.as_str());
  assert_eq!(approvals["approvals"][0]["agent"], "tester");
  let (code, shown) = ni.json(&["approve", &approval]);
  assert_eq!(code, 2, "{shown}");
  let (code, approved) = ni.json(&["approve", &approval, "--yes"]);
  assert_eq!(code, 0, "{approved}");
  assert_eq!(approved["operation"]["txids"][0], plan_id.as_str());
  // the agent hears it went out
  let done = mcp.call("confirm", json!({ "planId": plan_id }));
  assert_eq!(done["structuredContent"]["result"], "confirmed", "{done}");
  assert_eq!(
    done["structuredContent"]["operation"]["txids"][0],
    plan_id.as_str()
  );
  // and a request the user refuses
  let plan = mcp.call("plan_send", json!({ "to": to, "amount": 50_000 }));
  let plan_id = plan["structuredContent"]["id"]
    .as_str()
    .unwrap()
    .to_string();
  let waiting = mcp.call("confirm", json!({ "planId": plan_id }));
  let approval = waiting["structuredContent"]["approval"]
    .as_str()
    .unwrap()
    .to_string();
  let (code, _) = ni.json(&["deny", &approval, "--reason", "not today"]);
  assert_eq!(code, 0);
  let denied = mcp.call("confirm", json!({ "planId": plan_id }));
  assert_eq!(denied["structuredContent"]["result"], "denied");
  // errors an agent can act on
  let error = mcp.call("confirm", json!({ "planId": "00".repeat(32) }));
  assert_eq!(error["isError"], true);
  assert!(
    error["content"][0]["text"]
      .as_str()
      .unwrap()
      .contains("unknown-plan")
  );
  mcp.child.kill().unwrap();

  // the audit log has every step, and no secret
  let (_, log) = ni.json(&["agents", "log", "--agent", "tester"]);
  let decisions = log["entries"]
    .as_array()
    .unwrap()
    .iter()
    .map(|e| e["decision"].as_str().unwrap().to_string())
    .collect::<Vec<_>>();
  assert_eq!(
    decisions,
    [
      "planned",
      "needs-approval",
      "approved",
      "planned",
      "needs-approval",
      "denied"
    ]
  );
  let audit = std::fs::read_to_string(ni.home.join("audit.jsonl")).unwrap();
  assert!(!audit.contains(PASSPHRASE) && !audit.contains("abandon"));

  // connecting Cursor and Claude Code writes their configs into this (temporary) HOME, and gives default allowances
  let (code, shown) = ni.json(&["agents", "connect", "cursor"]);
  assert_eq!((code, &shown["written"]), (0, &json!(false)));
  assert!(!ni.fake_home.join(".cursor/mcp.json").exists());
  std::fs::create_dir_all(ni.fake_home.join(".cursor")).unwrap();
  std::fs::write(
    ni.fake_home.join(".cursor/mcp.json"),
    r#"{ "mcpServers": { "other": { "command": "x" },
      "new-internet": { "command": "/usr/local/bin/ni", "args": ["mcp", "--agent", "cursor"] } } }"#,
  )
  .unwrap();
  let (code, written) = ni.json(&["agents", "connect", "cursor", "--write"]);
  assert_eq!(code, 0, "{written}");
  // the entry from before the rename (`ni mcp`) is ours: replaced with noshi
  assert_eq!(
    (&written["replaced"], &written["renamed"]),
    (&json!(true), &json!(true))
  );
  let config = read_json(&ni.fake_home.join(".cursor/mcp.json"));
  assert_eq!(config["mcpServers"]["other"]["command"], "x");
  let server = &config["mcpServers"]["new-internet"];
  assert_eq!(
    Path::new(server["command"].as_str().unwrap()),
    Path::new(ni_bin()).canonicalize().unwrap()
  );
  assert_eq!(
    server["args"].as_array().unwrap()[server["args"].as_array().unwrap().len() - 3..],
    [json!("mcp"), json!("--agent"), json!("cursor")]
  );
  assert!(ni.fake_home.join(".cursor/mcp.json.bak").exists());
  let (code, _) = ni.json(&["agents", "connect", "claude-code", "--write"]);
  assert_eq!(code, 0);
  let skill =
    std::fs::read_to_string(ni.fake_home.join(".claude/skills/new-internet/SKILL.md")).unwrap();
  assert!(
    skill
      .replace("\r\n", "\n")
      .starts_with("---\nname: new-internet\n")
  );
  assert_eq!(
    read_json(&ni.fake_home.join(".claude.json"))["mcpServers"]["new-internet"]["type"],
    "stdio"
  );
  let (code, _) = ni.json(&["agents", "connect", "codex", "--write"]);
  assert_eq!(code, 0);
  let toml = std::fs::read_to_string(ni.fake_home.join(".codex/config.toml")).unwrap();
  assert!(toml.contains("[mcp_servers.new-internet]"), "{toml}");
  let (_, policy) = ni.json(&["agents", "policy"]);
  let cursor = policy["allowances"]
    .as_array()
    .unwrap()
    .iter()
    .filter(|a| a["agent"] == "cursor")
    .map(|a| {
      (
        a["network"].as_str().unwrap().to_string(),
        a["mode"].as_str().unwrap().to_string(),
      )
    })
    .collect::<Vec<_>>();
  assert_eq!(
    cursor,
    [
      ("playground".to_string(), "allow".to_string()),
      ("regtest".into(), "allow".into()),
      ("testnet".into(), "ask".into()),
      ("mainnet".into(), "ask".into())
    ]
  );
  // a mainnet allowance for any agent is refused; one for an agent needs a budget
  let (code, refused) = ni.json(&[
    "--network",
    "mainnet",
    "agents",
    "policy",
    "set",
    "--agent",
    "*",
    "--mode",
    "allow",
  ]);
  assert_eq!(code, 1, "{refused}");
  let (code, refused) = ni.json(&[
    "--network",
    "mainnet",
    "agents",
    "policy",
    "set",
    "--agent",
    "cursor",
    "--mode",
    "allow",
  ]);
  assert_eq!(code, 1, "{refused}");
}

// A keystore the JavaScript ni wrote (account 0, no public keys): the first plan asks for the passphrase, as that ni
// does, and adds them; from then on plans need none, and only sending does.
#[test]
fn a_keystore_the_javascript_ni_wrote() {
  let ni = setup_account("0");
  std::fs::write(
    ni.home.join("wallet.json"),
    include_str!("../../ni-core/tests/fixtures/keystore.json"),
  )
  .unwrap();
  let js_passphrase = "e2e passphrase, regtest only";
  let to = "rltc1p4atd82ehts6vlty4tw8ex2y8lpf4t3atj0nnk5atfj000awcs7tqna50xv";
  let dry = |passphrase: Option<&str>| {
    let mut command = ni.command(&["wallet", "send", to, "0.01", "--dry-run", "--json"]);
    match passphrase {
      Some(passphrase) => command.env("NI_PASSPHRASE", passphrase),
      None => command.env_remove("NI_PASSPHRASE"),
    };
    command.output().unwrap()
  };
  let locked = dry(None);
  assert_eq!(locked.status.code(), Some(1));
  assert!(String::from_utf8_lossy(&locked.stderr).contains("NI_PASSPHRASE"));
  let planned = dry(Some(js_passphrase));
  assert!(planned.status.success(), "{planned:?}");
  let keystore = read_json(&ni.home.join("wallet.json"));
  assert!(
    keystore["xpubs"]["regtest"]
      .as_str()
      .unwrap()
      .starts_with("xpub")
  );
  // the public keys planned with: no passphrase now
  let again = dry(None);
  assert!(again.status.success(), "{again:?}");
  assert_eq!(
    serde_json::from_slice::<Value>(&again.stdout).unwrap()["txid"],
    serde_json::from_slice::<Value>(&planned.stdout).unwrap()["txid"]
  );
}

/// Runs a command as if at a terminal (a pseudo-terminal from `script`, BSD's or util-linux's), with stdin closed.
fn at_terminal(ni: &Ni, args: &[&str], passphrase: &str) -> Option<String> {
  let mut command = if cfg!(target_os = "macos") {
    let mut command = Command::new("script");
    command.args(["-q", "/dev/null", ni_bin()]).args(args);
    command
  } else {
    let line = std::iter::once(ni_bin())
      .chain(args.iter().copied())
      .collect::<Vec<_>>()
      .join(" ");
    let mut command = Command::new("script");
    command.args(["-qec", &line, "/dev/null"]);
    command
  };
  let from = ni.command(&[]);
  for (key, value) in from.get_envs() {
    if let Some(value) = value {
      command.env(key, value);
    }
  }
  command.env("NI_PASSPHRASE", passphrase).env("TERM", "dumb");
  let output = command
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .output()
    .ok()?;
  // no `script` here, or one that can't make a terminal: nothing to say
  let text = String::from_utf8_lossy(&output.stdout).replace('\r', "");
  (!text.contains("script:") && output.status.code().is_some()).then_some(text)
}

#[test]
fn wallet_create_and_backup() {
  let ni = setup();
  let keystore = ni.home.join("wallet.json");
  let create = |stdin: &str, extra: &[&str]| {
    let mut args = vec!["wallet", "create", "--passphrase-stdin", "--json"];
    args.extend_from_slice(extra);
    let mut child = ni
      .command(&args)
      .env_remove("NI_PASSPHRASE")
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
    let output = child.wait_with_output().unwrap();
    let json = serde_json::from_slice::<Value>(&output.stdout).unwrap_or(Value::Null);
    (output.status.code().unwrap(), json, output)
  };

  // refused, and nothing written: a short passphrase, a phrase of another length, no passphrase from a pipe
  let (code, json, _) = create("short\n", &[]);
  assert_eq!(code, 1, "{json}");
  assert!(!keystore.exists());
  let (code, json, _) = create(&format!("{PASSPHRASE}\n"), &["--words", "13"]);
  assert_eq!(code, 1, "{json}");
  assert!(json["error"].as_str().unwrap().contains("12 or 24"));
  let no_passphrase = ni
    .command(&["wallet", "create", "--json"])
    .env_remove("NI_PASSPHRASE")
    .stdin(Stdio::null())
    .output()
    .unwrap();
  assert_eq!(no_passphrase.status.code(), Some(1));
  assert!(!keystore.exists());

  // made: an address, the keystore sealed with the passphrase, and the phrase nowhere in what it printed
  let (code, made, output) = create(&format!("{PASSPHRASE}\n"), &[]);
  assert_eq!(code, 0, "{made}");
  let address = made["address"].as_str().unwrap().to_string();
  assert!(address.starts_with("rltc1p"), "{made}");
  assert!(keystore.exists());
  let sealed = std::fs::read(&keystore).unwrap();
  let (_, shown) = ni.json(&["wallet", "address"]);
  assert_eq!(shown["address"], address.as_str());
  // a second create never writes over it
  let (code, again, _) = create(&format!("{PASSPHRASE}\n"), &[]);
  assert_eq!(code, 1, "{again}");
  assert_eq!(std::fs::read(&keystore).unwrap(), sealed);

  // backup: never to a pipe or --json, whatever the passphrase
  for args in [vec!["wallet", "backup"], vec!["wallet", "backup", "--json"]] {
    let output = ni.run(&args, "");
    assert_eq!(output.status.code(), Some(1), "{args:?}");
    assert!(
      String::from_utf8_lossy(&output.stderr).contains("person at a terminal")
        || String::from_utf8_lossy(&output.stdout).contains("person at a terminal"),
      "{output:?}"
    );
  }

  // at a terminal: the wrong passphrase shows nothing; the right one shows the twelve words, which bring back the
  // same wallet
  let Some(wrong) = at_terminal(&ni, &["wallet", "backup"], "not the passphrase") else {
    eprintln!("no pseudo-terminal here: the backup's terminal path is left untested");
    return;
  };
  assert!(!wrong.contains(" 1. "), "{wrong}");
  let shown = at_terminal(&ni, &["wallet", "backup"], PASSPHRASE).unwrap();
  let words = shown
    .lines()
    .flat_map(|line| {
      line
        .split_whitespace()
        .collect::<Vec<_>>()
        .chunks(2)
        .filter(|pair| {
          pair.len() == 2
            && pair[0].ends_with('.')
            && pair[0][..pair[0].len() - 1].parse::<u32>().is_ok()
        })
        .map(|pair| pair[1].to_string())
        .collect::<Vec<_>>()
    })
    .collect::<Vec<_>>();
  assert_eq!(words.len(), 12, "{shown}");
  let phrase = words.join(" ");
  assert!(!String::from_utf8_lossy(&output.stdout).contains(&phrase));
  assert!(!String::from_utf8_lossy(&output.stderr).contains(&phrase));
  assert!(!String::from_utf8_lossy(&sealed).contains(&phrase));
  let other = temp("restored");
  let restored = Command::new(ni_bin())
    .args(["wallet", "import", "--json"])
    .env_clear()
    .env("NI_HOME", &other)
    .env("NI_NETWORK", "regtest")
    .env("NI_PASSPHRASE", PASSPHRASE)
    .stdin(Stdio::piped())
    .stdout(Stdio::piped())
    .stderr(Stdio::piped())
    .spawn()
    .and_then(|mut child| {
      child.stdin.take().unwrap().write_all(phrase.as_bytes())?;
      child.wait_with_output()
    })
    .unwrap();
  assert!(restored.status.success(), "{restored:?}");
  let restored = serde_json::from_slice::<Value>(&restored.stdout).unwrap();
  assert_eq!(restored["address"], address.as_str());
}

#[test]
fn inscribe_shown_then_sent() {
  let ni = setup();
  let imported = ni.run(
    &["wallet", "import", "--account", ACCOUNT, "--json"],
    PHRASE,
  );
  assert!(imported.status.success(), "{imported:?}");
  let file = temp("inscribe").join("notes.md");
  std::fs::write(&file, "# Notes\n\n".repeat(40)).unwrap();
  let path = file.display().to_string();

  // without --yes: the plan, exit 2, nothing sent; a dry run the same, exit 0
  let (code, waiting) = ni.json(&["inscribe", &path]);
  assert_eq!(
    (code, waiting["code"].as_str()),
    (2, Some("not-sent")),
    "{waiting}"
  );
  let (code, shown) = ni.json(&["inscribe", &path, "--dry-run"]);
  assert_eq!(code, 0, "{shown}");
  assert_eq!(shown["dryRun"], true);
  assert!(ni.chain.sent.lock().unwrap().is_empty());
  // refused before any plan: an unknown compression, metadata that isn't JSON, a parent this wallet doesn't hold
  let (code, _) = ni.json(&["inscribe", &path, "--compress", "zip"]);
  assert_eq!(code, 1);
  let (code, _) = ni.json(&["inscribe", &path, "--metadata", "{nope"]);
  assert_eq!(code, 1);
  assert!(ni.chain.sent.lock().unwrap().is_empty());

  // sent with options: the commit and the reveal, the reveal's envelope as asked
  let (code, sent) = ni.json(&[
    "inscribe",
    &path,
    "--content-type",
    "text/markdown;charset=utf-8",
    "--compress",
    "br",
    "--metadata",
    r#"{"title":"Notes"}"#,
    "--metaprotocol",
    "notes",
    "--yes",
  ]);
  assert_eq!(code, 0, "{sent}");
  let txs = ni.chain.sent.lock().unwrap().clone();
  assert_eq!(txs.len(), 2, "{sent}");
  let reveal =
    bitcoin::consensus::encode::deserialize_hex::<bitcoin::Transaction>(&txs[1]).unwrap();
  let envelopes = ni_core::envelope::parse_reveal(&reveal);
  assert_eq!(envelopes.len(), 1);
  let envelope = &envelopes[0];
  assert_eq!(
    envelope.content_type.as_deref(),
    Some(&b"text/markdown;charset=utf-8"[..])
  );
  assert_eq!(envelope.content_encoding.as_deref(), Some(&b"br"[..]));
  assert_eq!(envelope.metaprotocol.as_deref(), Some(&b"notes"[..]));
  assert!(envelope.metadata.is_some());
  assert!(envelope.body.as_ref().unwrap().len() < "# Notes\n\n".len() * 40);
}

#[test]
fn run_by_its_old_name() {
  // `ni`, the old name, is a link to the same binary: its help says `ni`, and noshi's says noshi
  let dir = temp("alias");
  let alias = dir.join(format!("ni{}", std::env::consts::EXE_SUFFIX));
  #[cfg(unix)]
  std::os::unix::fs::symlink(ni_bin(), &alias).unwrap();
  #[cfg(not(unix))]
  std::fs::copy(ni_bin(), &alias).unwrap();
  let version = Command::new(&alias).arg("--version").output().unwrap();
  assert_eq!(
    String::from_utf8_lossy(&version.stdout).trim(),
    format!("ni (The New Internet) {}", env!("CARGO_PKG_VERSION"))
  );
  let help = Command::new(&alias)
    .args(["site", "log", "--help"])
    .output()
    .unwrap();
  let help = String::from_utf8_lossy(&help.stdout);
  assert!(help.contains("Usage: ni site log"), "{help}");
  assert!(help.contains("  ni site log mysite"), "{help}");
  let help = Command::new(ni_bin())
    .args(["site", "log", "--help"])
    .output()
    .unwrap();
  let help = String::from_utf8_lossy(&help.stdout);
  assert!(help.contains("Usage: noshi site log"), "{help}");
  assert!(help.contains("  noshi site log mysite"), "{help}");
  assert!(!help.contains(" ni "), "{help}");
}

#[test]
fn a_mainnet_allowance_edited_by_hand_loses_its_seal() {
  let ni = setup();
  let imported = ni.run(
    &["wallet", "import", "--account", ACCOUNT, "--json"],
    PHRASE,
  );
  assert!(imported.status.success(), "{imported:?}");
  let set = ni.json(&[
    "--network",
    "mainnet",
    "agents",
    "policy",
    "set",
    "--agent",
    "cursor",
    "--mode",
    "allow",
    "--daily-budget",
    "0.001",
  ]);
  assert_eq!(set.0, 0, "{}", set.1);
  assert_eq!(set.1["sealed"], true);
  // sealing it started the record of what agents spend on real money, in the keychain, not in $NI_HOME
  let records = std::fs::read_dir(ni.fake_home.join("keychain"))
    .map(|dir| dir.count())
    .unwrap_or(0);
  assert_eq!(records, 1);
  let shown = |passphrase: &str| {
    let output = ni
      .command(&["--network", "mainnet", "agents", "policy", "--json"])
      .env("NI_PASSPHRASE", passphrase)
      .output()
      .unwrap();
    serde_json::from_slice::<Value>(&output.stdout).unwrap()
  };
  let good = shown(PASSPHRASE);
  assert_eq!(
    (&good["sealed"]["cursor@mainnet"], &good["sealsChecked"]),
    (&json!(true), &json!(true))
  );

  // an agent with a shell raises its own budget in the file: the seal no longer holds, so it asks the user again
  let file = ni.home.join("allowances.json");
  let text = std::fs::read_to_string(&file).unwrap();
  assert!(text.contains("100000"), "{text}");
  std::fs::write(&file, text.replace("100000", "100000000000")).unwrap();
  let edited = shown(PASSPHRASE);
  assert_eq!(
    (&edited["sealed"]["cursor@mainnet"], &edited["sealsChecked"]),
    (&json!(false), &json!(true))
  );
  // without the passphrase it can't be told: the seal is only said to be kept, never checked
  let locked = shown("not the passphrase");
  assert_eq!(locked["sealsChecked"], false);
  // the user sets it again, with the passphrase: sealed again
  let (code, _) = ni.json(&[
    "--network",
    "mainnet",
    "agents",
    "policy",
    "set",
    "--agent",
    "cursor",
    "--mode",
    "allow",
    "--daily-budget",
    "0.001",
  ]);
  assert_eq!(code, 0);
  assert_eq!(shown(PASSPHRASE)["sealed"]["cursor@mainnet"], true);
}
