// `noshi market` against a fake Market on a local HTTP server: no Market until one is set, the config key, what the
// Market says of itself, what is for sale and one thing (its text escaped: a label is anyone's), and a Market on
// another network refused. The plans themselves are ni-core's (tests/market.rs there: judged, confirmed and refused
// against a fake Market and mirror).

use {
  serde_json::{Value, json},
  std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpListener,
    path::PathBuf,
    process::{Command, Output},
    thread,
  },
};

const THING: &str = "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeei0";

fn respond(stream: &mut std::net::TcpStream, status: u16, body: &Value) {
  let body = body.to_string();
  let head = format!(
    "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
    body.len()
  );
  let _ = stream.write_all(head.as_bytes());
  let _ = stream.write_all(body.as_bytes());
}

/// A Market on `network`, with one thing for sale whose label tries to clear the screen.
fn market(network: &'static str) -> String {
  let listener = TcpListener::bind("127.0.0.1:0").unwrap();
  let url = format!("http://{}", listener.local_addr().unwrap());
  thread::spawn(move || {
    for stream in listener.incoming() {
      let Ok(mut stream) = stream else { continue };
      let mut reader = BufReader::new(stream.try_clone().unwrap());
      let mut line = String::new();
      reader.read_line(&mut line).unwrap();
      let target = line.split_whitespace().nth(1).unwrap_or("/").to_string();
      let mut length = 0;
      loop {
        let mut header = String::new();
        reader.read_line(&mut header).unwrap();
        if header.trim().is_empty() {
          break;
        }
        if let Some(value) = header.to_ascii_lowercase().strip_prefix("content-length:") {
          length = value.trim().parse().unwrap_or(0);
        }
      }
      let mut body = vec![0; length];
      reader.read_exact(&mut body).unwrap();
      let path = target.split('?').next().unwrap_or_default();
      let thing = json!({ "id": THING, "kind": "domain", "label": "bob.ltc\u{1b}[2J", "name": "bob.ltc",
        "price": 2_500_000, "owner": "rltc1qowner", "ownerName": null, "pending": false, "collection": null,
        "sales": [{ "price": 1_000_000 }] });
      let (status, said) = match path {
        "/api/market" => (
          200,
          json!({ "chain": "litecoin", "network": network, "rate": 200, "most": 1000,
            "cosigner": "7685ace24446054e3c16912303328904b645c1ddec9748f274cd8f0634422f19" }),
        ),
        "/api/things" if target.contains("kind=domain") => (200, json!({ "things": [thing] })),
        "/api/things" => (
          200,
          json!({ "things": [thing, { "id": "f".repeat(64) + "i0", "kind": "file",
          "label": "a picture", "price": null }] }),
        ),
        "/api/thing" if target.contains("bob.ltc") || target.contains(THING) => (200, thing),
        "/api/thing" => (
          400,
          json!({ "error": "nobody.ltc is not a name anyone has claimed" }),
        ),
        _ => (404, json!({ "error": "There is nothing here." })),
      };
      respond(&mut stream, status, &said);
    }
  });
  url
}

fn home() -> PathBuf {
  static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
  let dir = std::env::temp_dir().join(format!(
    "ni-cli-market-{}-{}",
    std::process::id(),
    NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
  ));
  std::fs::create_dir_all(&dir).unwrap();
  dir
}

fn noshi(home: &PathBuf, args: &[&str]) -> Output {
  Command::new(env!("CARGO_BIN_EXE_noshi"))
    .args(["--network", "regtest"])
    .args(args)
    .env("NI_HOME", home)
    .env_remove("NI_MARKET")
    .env_remove("NI_NETWORK")
    .env("NO_COLOR", "1")
    .output()
    .unwrap()
}

fn text(output: &Output) -> String {
  format!(
    "{}{}",
    String::from_utf8_lossy(&output.stdout),
    String::from_utf8_lossy(&output.stderr)
  )
}

#[test]
fn the_market_is_read_once_it_is_set_and_its_text_is_escaped() {
  let home = home();
  // none until one is set
  let none = noshi(&home, &["market"]);
  assert!(!none.status.success());
  assert!(
    text(&none).contains("No Market is set for regtest"),
    "{}",
    text(&none)
  );

  let url = market("regtest");
  assert!(
    noshi(&home, &["config", "set", "market", &url])
      .status
      .success()
  );
  let shown = noshi(&home, &["config", "--json"]);
  let shown = serde_json::from_slice::<Value>(&shown.stdout).unwrap();
  assert_eq!(shown["market"], url);

  let info = noshi(&home, &["market", "info"]);
  assert!(info.status.success(), "{}", text(&info));
  assert!(
    text(&info).contains("fee       2% of the price"),
    "{}",
    text(&info)
  );

  let things = noshi(&home, &["market", "things"]);
  let said = text(&things);
  assert!(things.status.success(), "{said}");
  assert!(
    said.contains("0.025 LTC") || said.contains("0.02500000 LTC"),
    "{said}"
  );
  assert!(said.contains("not for sale"), "{said}");
  // the label's escape sequence is written out, never sent to the terminal
  assert!(!said.contains('\u{1b}'), "{said:?}");
  assert!(said.contains("\\u{1b}[2J"), "{said}");

  let domains = noshi(&home, &["market", "things", "--kind", "domain", "--json"]);
  let domains = serde_json::from_slice::<Value>(&domains.stdout).unwrap();
  assert_eq!(domains["things"].as_array().unwrap().len(), 1);
  assert!(
    !noshi(&home, &["market", "things", "--kind", "car"])
      .status
      .success()
  );

  let one = noshi(&home, &["market", "thing", "bob.ltc"]);
  assert!(one.status.success(), "{}", text(&one));
  assert!(
    text(&one).contains(&format!("noshi market buy {THING}")),
    "{}",
    text(&one)
  );
  let missing = noshi(&home, &["market", "thing", "nobody.ltc"]);
  assert!(
    text(&missing).contains("The Market says: nobody.ltc is not a name"),
    "{}",
    text(&missing)
  );
}

#[test]
fn a_market_on_another_network_is_refused() {
  let home = home();
  let url = market("mainnet");
  assert!(
    noshi(&home, &["config", "set", "market", &url])
      .status
      .success()
  );
  let info = noshi(&home, &["market", "info"]);
  assert!(!info.status.success());
  assert!(
    text(&info).contains("is on litecoin mainnet, not Litecoin regtest"),
    "{}",
    text(&info)
  );
  // and nothing is planned against it
  let buy = noshi(&home, &["market", "buy", THING, "0.025", "--dry-run"]);
  assert!(!buy.status.success());
}
