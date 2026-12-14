//! The app's Tokens page's backend on the public playground, live, each spend planned, confirmed and waited for as
//! the page does it: LTC-20 (a mint, a transfer inscribed, and that transfer sent; several transfers inscribed at
//! once, and one of them sent) and runes (a mint, a send, and a rune etched, its reveal sent by the follower once the
//! commit is 5 blocks deep, then some of its premine sent; one rune sent to three recipients in one transaction; a
//! rune etched as a parent's child, with turbo and a mint window in blocks after the etching), and several mints at
//! once, as UniSat's repeat mint (a rune three times, a transaction each; an LTC-20 mint three times in one reveal).
//! Ignored, as they spend play coins and wait for blocks; run them by hand on a copy of a throwaway playground
//! wallet's home:
//!
//!   NI_LIVE_HOME=<copy> NI_LIVE_PASSPHRASE=<its passphrase> cargo test -p ni-desktop --test live -- --ignored --nocapture
//!
//! The batch's and the runes' tests send to NI_LIVE_TO (another throwaway wallet's address; the wallet's own receive address when
//! unset) and etches NI_LIVE_RUNE (a fresh name when unset); the send to three goes to NI_LIVE_TO_MANY (three
//! addresses, comma separated; the wallet's own when unset), and the etch with a parent takes NI_LIVE_PARENT (an
//! inscription this wallet holds; one inscribed first when unset). The repeat mints take NI_LIVE_REPEAT_RUNE (115700:1
//! when unset) and NI_LIVE_REPEAT_TICK (tuiq when unset). None runs on any network but the playground.

use {
  ni_core::{
    http::{Http, Request, ReqwestHttp},
    store::SystemClock,
  },
  ni_desktop::{Desktop, Event, MemorySecrets, Setup, shapes::*},
  serde_json::{Value, json},
  std::{path::PathBuf, sync::Arc, time::Duration},
};

fn req<T: serde::de::DeserializeOwned>(value: Value) -> T {
  serde_json::from_value(value).unwrap()
}

/// Waits for what `ready` looks for, looking at the chain every few seconds as the app does.
async fn until<T>(d: &Desktop, what: &str, mut ready: impl AsyncFnMut() -> Option<T>) -> T {
  let mut seen = ni_desktop::Seen::default();
  for _ in 0..120 {
    d.touch();
    d.follow_once(&mut seen).await;
    if let Some(found) = ready().await {
      return found;
    }
    tokio::time::sleep(Duration::from_secs(5)).await;
  }
  panic!("waited ten minutes for {what}");
}

async fn confirmed(d: &Desktop, op: &str) {
  until(d, "the operation's block", async || {
    let detail =
      serde_json::to_value(d.operation(req(json!({ "id": op }))).await.unwrap()).unwrap();
    let state = detail["operation"]["state"]
      .as_str()
      .unwrap_or_default()
      .to_string();
    assert!(!["failed", "stuck"].contains(&state.as_str()), "{detail}");
    ["confirmed", "final"]
      .contains(&state.as_str())
      .then_some(())
  })
  .await;
}

/// The app's backend on the throwaway wallet's home, on the playground, unlocked.
async fn playground() -> Arc<Desktop> {
  let (Ok(home), Ok(passphrase)) = (
    std::env::var("NI_LIVE_HOME"),
    std::env::var("NI_LIVE_PASSPHRASE"),
  ) else {
    panic!("NI_LIVE_HOME and NI_LIVE_PASSPHRASE");
  };
  let home = PathBuf::from(home);
  std::fs::write(
    home.join("config.json"),
    json!({ "network": "playground" }).to_string(),
  )
  .unwrap();
  let d = Arc::new(
    Desktop::new(Setup {
      home: home.clone(),
      http: Arc::new(ReqwestHttp::new().unwrap()),
      clock: Arc::new(SystemClock),
      env: Arc::new(|_| None),
      secrets: Arc::new(MemorySecrets::default()),
      events: Arc::new(|_: Event| {}),
    })
    .unwrap(),
  );
  let status = serde_json::to_value(d.status().await.unwrap()).unwrap();
  assert_eq!(status["network"], "playground", "{status}");
  d.unlock(req(json!({ "passphrase": passphrase })))
    .await
    .unwrap();
  d
}

/// The runes ord counts at an address, as its index has them now: spaced name → amount, in the rune's own units.
async fn runes_at(address: &str) -> Value {
  let answer = ReqwestHttp::new()
    .unwrap()
    .send(
      Request::get(format!("{EXPLORER}/address/{address}")).header("Accept", "application/json"),
    )
    .await
    .unwrap();
  let address: Value = serde_json::from_slice(&answer.body).unwrap();
  let mut held = serde_json::Map::new();
  for row in address["runes_balances"].as_array().into_iter().flatten() {
    if let (Some(name), Some(amount)) = (row[0].as_str(), row[1].as_str()) {
      held.insert(name.into(), amount.into());
    }
  }
  Value::Object(held)
}

/// What the wallet holds of a rune, by the Tokens page's own list.
async fn held(d: &Desktop, rune: &str) -> String {
  d.tokens()
    .await
    .unwrap()
    .runes
    .unwrap_or_default()
    .into_iter()
    .find(|t| t.name == rune)
    .map_or_else(|| "0".into(), |t| t.amount)
}

/// ord's JSON for a path of the explorer's (`/inscription/<id>`, `/rune/<name>`); None when it has none.
async fn ord(path: &str) -> Option<Value> {
  let answer = ReqwestHttp::new()
    .unwrap()
    .send(Request::get(format!("{EXPLORER}{path}")).header("Accept", "application/json"))
    .await
    .ok()?;
  answer
    .ok()
    .then(|| serde_json::from_slice(&answer.body).ok())
    .flatten()
}

/// A rune name nobody has: `prefix` and the time in letters.
fn fresh_rune(prefix: &str) -> String {
  let mut n = std::time::SystemTime::now()
    .duration_since(std::time::UNIX_EPOCH)
    .unwrap()
    .as_secs();
  let mut letters = String::new();
  while n > 0 {
    letters.insert(0, char::from(b'A' + (n % 26) as u8));
    n /= 26;
  }
  format!("{prefix}•{letters}")
}

const EXPLORER: &str = "https://play-explorer.noshi.cc";

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn ltc20_on_the_playground() {
  let d = playground().await;
  let to = d.wallet().await.unwrap().unwrap().receive_address;

  let w = d.ltc20_wallet().await.unwrap();
  assert!(w.counted, "the playground's mirror counts LTC-20");
  println!("inscription address {}; held {:?}", w.address, w.balances);
  // a token still minting, or one this wallet holds already (an earlier run's mint)
  let list = ReqwestHttp::new()
    .unwrap()
    .send(Request::get("https://play.noshi.cc/ni/api/ltc20?limit=50"))
    .await
    .unwrap();
  let tokens: Value = serde_json::from_slice(&list.body).unwrap();
  let token = tokens["tokens"]
    .as_array()
    .unwrap()
    .iter()
    .find(|t| {
      let held = w
        .balances
        .iter()
        .any(|b| Some(b.tick.as_str()) == t["tick"].as_str() && b.available != "0");
      held || t["minted"].as_str() != t["max"].as_str()
    })
    .expect("a token still minting")
    .clone();
  let tick = token["tick"].as_str().unwrap().to_string();
  let dec = token["dec"].as_u64().unwrap();
  let mint_amount = if dec == 0 { "10" } else { "10.5" };
  let before = |w: &Ltc20Wallet| {
    w.balances
      .iter()
      .find(|b| b.tick == tick)
      .map(|b| b.available.clone())
      .unwrap_or_else(|| "0".into())
  };
  let had = before(&w);

  // a mint, where it holds none yet
  if had == "0" {
    let mint = d
      .plan_ltc20(req(
        json!({ "op": "mint", "tick": tick, "amt": mint_amount }),
      ))
      .await
      .unwrap();
    println!("{}", mint.summary.join("\n  "));
    let op = d.confirm(req(json!({ "planId": mint.id }))).await.unwrap();
    confirmed(&d, &op.id).await;
    until(&d, "the index to count the mint", async || {
      let w = d.ltc20_wallet().await.unwrap();
      (before(&w) != had).then_some(())
    })
    .await;
    println!("minted {mint_amount} {tick}");
  }

  // step 1: a transfer of part of it
  let one = d
    .plan_ltc20(req(json!({ "op": "transfer", "tick": tick, "amt": "4" })))
    .await
    .unwrap();
  println!("{}", one.summary.join("\n  "));
  let inscription = one.inscriptions[0].id.clone();
  let op = d.confirm(req(json!({ "planId": one.id }))).await.unwrap();
  let early = d
    .plan_ltc20_send(req(json!({ "inscription": inscription, "to": to })))
    .await
    .unwrap_err();
  println!("before its block: {}", early.message);
  confirmed(&d, &op.id).await;
  until(&d, "the index to count the transfer", async || {
    let w = d.ltc20_wallet().await.unwrap();
    let t = w.transfers.iter().find(|t| t.inscription == inscription)?;
    println!("  {} ({} listed)", t.state, w.listed);
    assert_ne!(t.state, "uncounted");
    (t.state == "ready").then_some(())
  })
  .await;

  // step 2: that inscription, to the wallet's receive address
  let two = d
    .plan_ltc20_send(req(json!({ "inscription": inscription, "to": to })))
    .await
    .unwrap();
  println!("{}", two.summary.join("\n  "));
  assert_eq!(two.txs[0].outputs[0].address, to);
  let op = d.confirm(req(json!({ "planId": two.id }))).await.unwrap();
  confirmed(&d, &op.id).await;
  until(&d, "the transfer to leave the list", async || {
    let w = d.ltc20_wallet().await.unwrap();
    w.transfers
      .iter()
      .all(|t| t.inscription != inscription)
      .then_some(())
  })
  .await;
  println!("sent 4 {tick} to {to}, inscription {inscription}");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn runes_on_the_playground() {
  let d = playground().await;
  let to = match std::env::var("NI_LIVE_TO") {
    Ok(to) => to,
    Err(_) => d.wallet().await.unwrap().unwrap().receive_address,
  };
  let holder = d.ltc20_wallet().await.unwrap().address;
  println!("inscription address {holder}; sending to {to}");

  // a rune still minting on the playground: one mint of it, to the inscription address
  let list = ReqwestHttp::new()
    .unwrap()
    .send(Request::get(format!("{EXPLORER}/runes")).header("Accept", "application/json"))
    .await
    .unwrap();
  let runes: Value = serde_json::from_slice(&list.body).unwrap();
  let open = runes["entries"]
    .as_array()
    .unwrap()
    .iter()
    .map(|entry| entry[1]["spaced_rune"].as_str().unwrap().to_string())
    .find(|name| name == "NOSHI•PLAYGROUND•ETCH")
    .expect("NOSHI•PLAYGROUND•ETCH on the playground");
  let info =
    serde_json::to_value(d.rune_info(req(json!({ "rune": open }))).await.unwrap()).unwrap();
  println!("{info}");
  assert_eq!(info["mintable"], true, "{info}");
  let id = info["id"].as_str().unwrap().to_string();
  let had = held(&d, &open).await;
  let mint = d.plan_rune_mint(req(json!({ "rune": id }))).await.unwrap();
  println!("{}", mint.summary.join("\n  "));
  let op = d.confirm(req(json!({ "planId": mint.id }))).await.unwrap();
  println!("mint {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  let minted = until(&d, "ord to count the mint", async || {
    let now = held(&d, &open).await;
    (now != had).then_some(now)
  })
  .await;
  println!("held {had} → {minted} {open}");

  // a send of some of it, as the Tokens page sends runes
  let before = (runes_at(&holder).await, runes_at(&to).await);
  println!("before: {} at {holder}; {} at {to}", before.0, before.1);
  let send = d
    .plan_rune_send(req(json!({ "rune": open, "amount": "3.5", "to": to })))
    .await
    .unwrap();
  println!("{}", send.summary.join("\n  "));
  assert_eq!(send.txs[0].outputs[2].address, to);
  let op = d.confirm(req(json!({ "planId": send.id }))).await.unwrap();
  println!("send {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  let after = until(&d, "ord to count the send", async || {
    let after = (runes_at(&holder).await, runes_at(&to).await);
    (after != before).then_some(after)
  })
  .await;
  println!("after: {} at {holder}; {} at {to}", after.0, after.1);

  // an etching from the window: the commit, the reveal 5 blocks later by the follower, then the premine is ours
  let name = std::env::var("NI_LIVE_RUNE").unwrap_or_else(|_| fresh_rune("NOSHI•DESKTOP"));
  let etch = d
    .plan_rune_etch(req(json!({
      "rune": name, "symbol": "⧉", "divisibility": 2, "premine": "500",
      "mint": { "amount": "10", "cap": "1000" }
    })))
    .await
    .unwrap();
  println!("{}", etch.summary.join("\n  "));
  assert!(
    etch
      .summary
      .iter()
      .any(|l| l.contains("this app sends the reveal"))
  );
  let op = d.confirm(req(json!({ "planId": etch.id }))).await.unwrap();
  println!(
    "etch commit {}, reveal {} (held)",
    etch.txs[0].txid, etch.txs[1].txid
  );
  let wait = until(&d, "the commit's block", async || {
    let detail =
      serde_json::to_value(d.operation(req(json!({ "id": op.id }))).await.unwrap()).unwrap();
    assert_eq!(detail["operation"]["state"], "committed", "{detail}");
    detail["etch"]["commitHeight"]
      .as_u64()
      .map(|_| detail["etch"].clone())
  })
  .await;
  println!("waiting: {wait}");
  until(&d, "the reveal, sent by the follower", async || {
    let detail =
      serde_json::to_value(d.operation(req(json!({ "id": op.id }))).await.unwrap()).unwrap();
    let state = detail["operation"]["state"]
      .as_str()
      .unwrap_or_default()
      .to_string();
    assert!(!["failed", "stuck"].contains(&state.as_str()), "{detail}");
    (state != "committed").then_some(())
  })
  .await;
  let tip = serde_json::to_value(d.status().await.unwrap()).unwrap()["height"].clone();
  println!("revealed at tip {tip}");
  confirmed(&d, &op.id).await;
  let etched = until(&d, "ord to know the rune", async || {
    let info = d.rune_info(req(json!({ "rune": name }))).await.ok()?;
    Some(serde_json::to_value(info).unwrap())
  })
  .await;
  println!("etched {etched}");
  let premine = until(&d, "the premine", async || {
    let now = held(&d, &name).await;
    (now != "0").then_some(now)
  })
  .await;
  assert_eq!(premine, "500");

  // and some of the new rune sent on
  let before = (runes_at(&holder).await, runes_at(&to).await);
  let send = d
    .plan_rune_send(req(json!({ "rune": name, "amount": "125.5", "to": to })))
    .await
    .unwrap();
  println!("{}", send.summary.join("\n  "));
  let op = d.confirm(req(json!({ "planId": send.id }))).await.unwrap();
  println!("send {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  let after = until(&d, "ord to count the send", async || {
    let after = (runes_at(&holder).await, runes_at(&to).await);
    (after != before).then_some(after)
  })
  .await;
  println!("before: {} at {holder}; {} at {to}", before.0, before.1);
  println!("after: {} at {holder}; {} at {to}", after.0, after.1);
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn ltc20_batch_on_the_playground() {
  let d = playground().await;
  let to = match std::env::var("NI_LIVE_TO") {
    Ok(to) => to,
    Err(_) => d.wallet().await.unwrap().unwrap().receive_address,
  };
  let w = d.ltc20_wallet().await.unwrap();
  assert!(w.counted, "the playground's mirror counts LTC-20");
  let holder = w.address.clone();
  // a token still minting with whole amounts, or one this wallet holds already (an earlier run's mint)
  let list = ReqwestHttp::new()
    .unwrap()
    .send(Request::get("https://play.noshi.cc/ni/api/ltc20?limit=50"))
    .await
    .unwrap();
  let tokens: Value = serde_json::from_slice(&list.body).unwrap();
  let token = tokens["tokens"]
    .as_array()
    .unwrap()
    .iter()
    .find(|t| {
      let held = w
        .balances
        .iter()
        .any(|b| Some(b.tick.as_str()) == t["tick"].as_str() && b.available != "0");
      held || (t["minted"].as_str() != t["max"].as_str() && t["dec"].as_u64() != Some(0))
    })
    .expect("a token still minting")
    .clone();
  let tick = token["tick"].as_str().unwrap().to_string();
  let available = |w: &Ltc20Wallet| {
    w.balances
      .iter()
      .find(|b| b.tick == tick)
      .map(|b| (b.available.clone(), b.transferable.clone()))
      .unwrap_or_else(|| ("0".into(), "0".into()))
  };
  if available(&w).0 == "0" {
    let mint = d
      .plan_ltc20(req(json!({ "op": "mint", "tick": tick, "amt": "10.5" })))
      .await
      .unwrap();
    let op = d.confirm(req(json!({ "planId": mint.id }))).await.unwrap();
    println!("mint {}", op.txids.join(", "));
    confirmed(&d, &op.id).await;
    until(&d, "the index to count the mint", async || {
      let w = d.ltc20_wallet().await.unwrap();
      (available(&w).0 != "0").then_some(())
    })
    .await;
  }
  let before = available(&d.ltc20_wallet().await.unwrap());
  println!(
    "before: {tick} at {holder}: {} available, {} in transfers",
    before.0, before.1
  );

  // step 1 for three at once: one commit, one reveal, transfer k on output k
  let batch = d
    .plan_ltc20_transfer_batch(req(json!({ "tick": tick, "amounts": ["1", "2.5", "3"] })))
    .await
    .unwrap();
  println!("{}", batch.summary.join("\n  "));
  let ids = batch
    .inscriptions
    .iter()
    .map(|i| i.id.clone())
    .collect::<Vec<_>>();
  let op = d.confirm(req(json!({ "planId": batch.id }))).await.unwrap();
  println!("batch {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  until(&d, "the index to count all three", async || {
    let w = d.ltc20_wallet().await.unwrap();
    let states = ids
      .iter()
      .map(|id| {
        w.transfers
          .iter()
          .find(|t| &t.inscription == id)
          .map_or("missing", |t| t.state)
      })
      .collect::<Vec<_>>();
    println!("  {states:?}");
    states.iter().all(|s| *s == "ready").then_some(())
  })
  .await;
  let set_aside = available(&d.ltc20_wallet().await.unwrap());
  println!(
    "inscribed: {} available, {} in transfers",
    set_aside.0, set_aside.1
  );

  // step 2 for the second alone, from output 1, as one transfer is sent
  let two = d
    .plan_ltc20_send(req(json!({ "inscription": ids[1], "to": to })))
    .await
    .unwrap();
  println!("{}", two.summary.join("\n  "));
  assert_eq!(
    two.txs[0].inputs[0].outpoint,
    format!("{}:1", &ids[1][..64])
  );
  let op = d.confirm(req(json!({ "planId": two.id }))).await.unwrap();
  println!("send {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  until(&d, "the sent one to leave the list", async || {
    let w = d.ltc20_wallet().await.unwrap();
    w.transfers
      .iter()
      .all(|t| t.inscription != ids[1])
      .then_some(())
  })
  .await;
  let after = available(&d.ltc20_wallet().await.unwrap());
  println!(
    "after: {} available, {} in transfers at {holder}",
    after.0, after.1
  );
  let balances = ReqwestHttp::new()
    .unwrap()
    .send(Request::get(format!(
      "https://play.noshi.cc/ni/api/ltc20-balances/{to}"
    )))
    .await
    .unwrap();
  println!("at {to}: {}", String::from_utf8_lossy(&balances.body));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn a_rune_to_three_on_the_playground() {
  let d = playground().await;
  let holder = d.ltc20_wallet().await.unwrap().address;
  let to = match std::env::var("NI_LIVE_TO_MANY") {
    Ok(list) => list.split(',').map(|a| a.trim().to_string()).collect(),
    Err(_) => {
      let mut own = Vec::new();
      for _ in 0..3 {
        own.push(
          d.receive_address(req(json!({ "fresh": true })))
            .await
            .unwrap(),
        );
      }
      own
    }
  };
  assert_eq!(to.len(), 3, "three recipients: {to:?}");
  println!("inscription address {holder}; sending to {}", to.join(", "));

  // something to send: one mint of NOSHI•PLAYGROUND•ETCH, unless the wallet holds some already
  let rune = "NOSHI•PLAYGROUND•ETCH";
  if held(&d, rune).await == "0" {
    let mint = d
      .plan_rune_mint(req(json!({ "rune": rune })))
      .await
      .unwrap();
    let op = d.confirm(req(json!({ "planId": mint.id }))).await.unwrap();
    println!("mint {}", op.txids.join(", "));
    confirmed(&d, &op.id).await;
    until(&d, "ord to count the mint", async || {
      (held(&d, rune).await != "0").then_some(())
    })
    .await;
  }

  // 1, 2.5 and 3 of it in one transaction, as the Tokens page sends to several: an output each, from output 2
  let at = async || {
    let mut all = vec![runes_at(&holder).await];
    for address in &to {
      all.push(runes_at(address).await);
    }
    all
  };
  let before = at().await;
  println!(
    "before: {} at {holder}; {:?} at the three",
    before[0],
    &before[1..]
  );
  let send = d
    .plan_rune_send_batch(req(json!({ "rune": rune, "recipients": [
      { "to": to[0], "amount": "1" }, { "to": to[1], "amount": "2.5" }, { "to": to[2], "amount": "3" }
    ] })))
    .await
    .unwrap();
  println!("{}", send.summary.join("\n  "));
  assert_eq!(
    send.txs[0].outputs[2..5]
      .iter()
      .map(|o| o.address.clone())
      .collect::<Vec<_>>(),
    to
  );
  let op = d.confirm(req(json!({ "planId": send.id }))).await.unwrap();
  println!("send to three {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  let after = until(&d, "ord to count the send", async || {
    let after = at().await;
    (after != before).then_some(after)
  })
  .await;
  println!(
    "after: {} at {holder}; {:?} at the three",
    after[0],
    &after[1..]
  );
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn an_etch_with_a_parent_on_the_playground() {
  let d = playground().await;
  let holder = d.ltc20_wallet().await.unwrap().address;

  // the parent: an inscription of this wallet's, inscribed as the Inscribe screen does it, unless one is given
  let parent = match std::env::var("NI_LIVE_PARENT") {
    Ok(id) => id,
    Err(_) => {
      use base64::Engine;
      let body =
        base64::engine::general_purpose::STANDARD.encode("noshi: the parent of an etching");
      let plan = d
        .plan_inscribe(req(json!({ "files": [
          { "name": "parent.txt", "contentType": "text/plain;charset=utf-8", "base64": body }
        ] })))
        .await
        .unwrap();
      let id = plan.inscriptions[0].id.clone();
      let op = d.confirm(req(json!({ "planId": plan.id }))).await.unwrap();
      println!("parent {id}: {}", op.txids.join(", "));
      confirmed(&d, &op.id).await;
      until(&d, "the parent in the wallet", async || {
        d.inscriptions()
          .await
          .unwrap()
          .iter()
          .any(|i| i.id == id)
          .then_some(())
      })
      .await;
      id
    }
  };
  let was = ord(&format!("/inscription/{parent}")).await.unwrap();
  println!("parent {parent} at {}", was["satpoint"]);

  // the etching, its inscription the parent's child, with turbo and a mint open for 5,000 blocks after it
  let name = std::env::var("NI_LIVE_RUNE").unwrap_or_else(|_| fresh_rune("NOSHI•PARENT"));
  let etch = d
    .plan_rune_etch(req(json!({
      "rune": name, "symbol": "⧉", "divisibility": 2, "premine": "1000", "turbo": true,
      "mint": { "amount": "10", "cap": "1000", "endOffset": 5000 }, "parents": [parent]
    })))
    .await
    .unwrap();
  println!("{}", etch.summary.join("\n  "));
  let child = etch.inscriptions[0].id.clone();
  assert_eq!(
    etch.inscriptions[0].parent.as_deref(),
    Some(parent.as_str())
  );
  assert_eq!(
    etch.txs[1].inputs[0].outpoint,
    was["satpoint"]
      .as_str()
      .unwrap()
      .rsplit_once(':')
      .unwrap()
      .0
  );
  let op = d.confirm(req(json!({ "planId": etch.id }))).await.unwrap();
  println!(
    "etch commit {}, reveal {} (held)",
    etch.txs[0].txid, etch.txs[1].txid
  );
  until(&d, "the reveal, sent by the follower", async || {
    let detail =
      serde_json::to_value(d.operation(req(json!({ "id": op.id }))).await.unwrap()).unwrap();
    let state = detail["operation"]["state"]
      .as_str()
      .unwrap_or_default()
      .to_string();
    assert!(!["failed", "stuck"].contains(&state.as_str()), "{detail}");
    (state != "committed").then_some(())
  })
  .await;
  confirmed(&d, &op.id).await;

  // ord's index: the child's parent, the rune's turbo and window, the parent back at the inscription address
  let inscription = until(&d, "ord to know the child", async || {
    ord(&format!("/inscription/{child}")).await
  })
  .await;
  println!("child {child}: parents {}", inscription["parents"]);
  assert_eq!(inscription["parents"], json!([parent]));
  let rune = until(&d, "ord to know the rune", async || {
    ord(&format!("/rune/{name}")).await
  })
  .await;
  println!(
    "rune {} {}: turbo {}, terms {}, premine {}",
    rune["id"], name, rune["entry"]["turbo"], rune["entry"]["terms"], rune["entry"]["premine"]
  );
  assert_eq!(rune["entry"]["turbo"], true);
  let back = ord(&format!("/inscription/{parent}")).await.unwrap();
  println!("parent back at {} ({})", back["address"], back["satpoint"]);
  assert_eq!(back["address"], json!(holder));
}

/// A number of ord's or the index's, for adding up what came: the amounts here are small and few.
fn number(v: &Value) -> f64 {
  v.as_str()
    .map_or_else(|| v.as_f64(), |s| s.parse().ok())
    .unwrap_or(0.0)
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn repeat_mints_on_the_playground() {
  let d = playground().await;
  let holder = d.ltc20_wallet().await.unwrap().address;

  // a rune three times: a transaction each, each paid from the change of the one before
  let id = std::env::var("NI_LIVE_REPEAT_RUNE").unwrap_or_else(|_| "115700:1".into());
  let rune = ord(&format!("/rune/{id}")).await.expect("the rune");
  let name = rune["entry"]["spaced_rune"].as_str().unwrap().to_string();
  let divisibility = rune["entry"]["divisibility"].as_u64().unwrap() as i32;
  let each = number(&rune["entry"]["terms"]["amount"]) / 10f64.powi(divisibility);
  let mints = rune["entry"]["mints"].as_u64().unwrap();
  let had = number(&runes_at(&holder).await[&name]);
  println!("{name}: {mints} mints by ord's count; {had} at {holder}");
  let mint = d
    .plan_rune_mint(req(json!({ "rune": id, "repeat": 3 })))
    .await
    .unwrap();
  println!("{}", mint.summary.join("\n  "));
  assert_eq!(mint.txs.len(), 3);
  for k in 1..3 {
    let before = &mint.txs[k - 1].txid;
    assert_eq!(mint.txs[k].inputs[0].outpoint, format!("{before}:1"));
  }
  let op = d.confirm(req(json!({ "planId": mint.id }))).await.unwrap();
  println!("rune mints {}", op.txids.join(", "));
  assert_eq!(op.txids.len(), 3);
  confirmed(&d, &op.id).await;
  let counted = until(&d, "ord to count the three mints", async || {
    let rune = ord(&format!("/rune/{id}")).await?;
    (rune["entry"]["mints"].as_u64()? >= mints + 3).then_some(rune["entry"]["mints"].as_u64()?)
  })
  .await;
  let has = number(&runes_at(&holder).await[&name]);
  println!("{name}: {counted} mints by ord's count; {has} at {holder}");
  assert!(
    (has - had - 3.0 * each).abs() < 1e-9,
    "{had} + 3 × {each} is not {has}"
  );

  // an LTC-20 mint three times in one commit and reveal, each mint on its own output
  let tick = std::env::var("NI_LIVE_REPEAT_TICK").unwrap_or_else(|_| "tuiq".into());
  let token = d
    .ltc20_token(req(json!({ "tick": tick })))
    .await
    .unwrap()
    .expect("the token");
  let amount = token.lim.clone();
  let available = |w: &Ltc20Wallet| {
    w.balances
      .iter()
      .find(|b| b.tick == tick)
      .map_or(0.0, |b| number(&json!(b.available)))
  };
  let had = available(&d.ltc20_wallet().await.unwrap());
  println!(
    "{tick}: {} of {} minted; {had} available here",
    token.minted, token.max
  );
  let mint = d
    .plan_ltc20(req(
      json!({ "op": "mint", "tick": tick, "amt": amount, "repeat": 3 }),
    ))
    .await
    .unwrap();
  println!("{}", mint.summary.join("\n  "));
  assert_eq!(
    mint.txs[1].outputs.len(),
    3,
    "a mint on each output of the reveal"
  );
  let op = d.confirm(req(json!({ "planId": mint.id }))).await.unwrap();
  println!("LTC-20 mints {}", op.txids.join(", "));
  confirmed(&d, &op.id).await;
  let has = until(&d, "the index to credit the three mints", async || {
    let has = available(&d.ltc20_wallet().await.ok()?);
    (has > had).then_some(has)
  })
  .await;
  let token = d
    .ltc20_token(req(json!({ "tick": tick })))
    .await
    .unwrap()
    .unwrap();
  println!(
    "{tick}: {} of {} minted, {} mints; {has} available here",
    token.minted, token.max, token.mints
  );
  assert!(
    (has - had - 3.0 * number(&json!(amount))).abs() < 1e-6,
    "{had} + 3 × {amount} is not {has}"
  );
}
