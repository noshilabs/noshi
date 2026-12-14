// The tools on a fake chain: reads (the network view too), a plan made while the wallet is locked, confirm through the
// allowance, an approval request kept for `noshi approve` (planned again and confirmed elsewhere), a denial, the audit
// log, and errors an agent can act on.

mod common;

use {
  common::{Fake, OneWallet, PASSPHRASE, ni, store, temp, wallet},
  ni_agent::{
    Agents, Audit, FileApprover, Handler, Outcome,
    approvals::{self, State},
  },
  ni_core::{
    Network,
    allowance::{Allowance, Mode, Policy},
    plan::Plan,
  },
  serde_json::{Map, Value, json},
  std::sync::Arc,
};

fn args(value: Value) -> Map<String, Value> {
  value.as_object().cloned().unwrap()
}

#[tokio::test]
async fn plan_confirm_approve_deny_and_the_audit_log() {
  let fake = Arc::new(Fake::default());
  let store = store();
  let home = temp("agents");
  let agent_ni = Arc::new(ni(fake.clone(), store.clone()));
  let audit = Audit::new(&home);
  let agents = Agents::new(
    Arc::new(OneWallet(agent_ni.clone())),
    Arc::new(FileApprover::new(store.clone())),
    audit.clone(),
  );
  let call = |name: &'static str, value: Value| agents.call("claude", name, args(value));
  let to = ni_core::keys::Wallet::from_mnemonic(common::PHRASE, Network::Regtest)
    .unwrap()
    .receive(0)
    .address;

  // reads: the wallet is locked for agents, and a new agent asks the user before every spend
  let status = call("status", json!({})).await;
  assert!(!status.is_error, "{:?}", status.value);
  assert_eq!(status.value["locked"], true);
  assert_eq!(status.value["allowance"]["mode"], "ask");
  assert_eq!(status.value["allowance"]["spentToday"], 0);
  // the user lets it spend play money by itself (as `noshi agents connect` does)
  let mut policy = Policy::default();
  policy.allowances.insert(
    0,
    Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: None,
      kinds: None,
    },
  );
  agent_ni.set_policy(&policy).unwrap();
  assert_eq!(
    call("status", json!({})).await.value["allowance"]["mode"],
    "allow"
  );
  let addresses = call("addresses", json!({})).await.value;
  assert_eq!(addresses["receive"], wallet().receive(0).address);
  let balance = call("balance", json!({})).await.value;
  assert_eq!(balance["network"], "regtest");
  assert_eq!(balance["spendable"], 100_030_000);
  let coins = call("coins", json!({})).await.value;
  assert_eq!(coins["coins"].as_array().unwrap().len(), 2);
  // the network as far as this chain's servers tell it: the tip, and what they don't tell listed as unknown
  let network = call("network_status", json!({ "blocks": 3 })).await;
  assert!(!network.is_error, "{:?}", network.value);
  assert_eq!(network.value["source"], "servers");
  assert_eq!(network.value["node"]["height"], 100);
  assert!(
    network.value["unknown"]
      .as_array()
      .unwrap()
      .contains(&json!("blocks"))
  );
  let too_many = call("network_status", json!({ "blocks": 31 })).await;
  assert_eq!(too_many.value["code"], "invalid");

  // errors say what to do next
  let unknown = call(
    "plan_send",
    json!({ "to": to, "amount": 1, "colour": "red" }),
  )
  .await;
  assert!(unknown.is_error);
  assert_eq!(unknown.value["code"], "invalid");
  assert!(unknown.value["error"].as_str().unwrap().contains("colour"));
  let gone = call("confirm", json!({ "planId": "00".repeat(32) })).await;
  assert_eq!(gone.value["code"], "unknown-plan");
  assert!(
    gone.value["next"]
      .as_str()
      .unwrap()
      .contains("Plan it again")
  );
  let both = call("plan_send", json!({ "to": to })).await;
  assert!(both.value["error"].as_str().unwrap().contains("amount"));
  // a name to point at the site in the same plan reaches ni-core (this chain has no registration for it)
  let page = json!({ "index.html": { "text": "<h1>Hi</h1>" } });
  let pointed = call(
    "plan_site_publish",
    json!({ "files": page, "name": "alice.ltc" }),
  )
  .await;
  assert!(pointed.is_error);
  assert!(
    pointed.value["error"]
      .as_str()
      .unwrap()
      .contains("alice.ltc's registration"),
    "{:?}",
    pointed.value
  );

  // planned while locked (the keystore's public keys); the plan is ni-core's Plan as it is
  let planned = call("plan_send", json!({ "to": to, "amount": 1_000_000 })).await;
  assert!(!planned.is_error, "{:?}", planned.value);
  let plan = serde_json::from_value::<Plan>(planned.value.clone()).unwrap();
  assert_eq!(plan.fees.payment, 1_000_000);
  assert_eq!(serde_json::to_value(&plan).unwrap(), planned.value);

  // locked: the confirm waits for the user, and the request is kept for `noshi approve`
  let waiting = call("confirm", json!({ "planId": plan.id })).await.value;
  assert_eq!(waiting["result"], "needs-approval", "{waiting}");
  let id = waiting["approval"].as_str().unwrap().to_string();
  assert_eq!(id, plan.id[..8]);
  assert!(
    waiting["next"]
      .as_str()
      .unwrap()
      .contains(&format!("noshi approve {id}"))
  );
  let record = approvals::load(store.as_ref(), &id).unwrap().unwrap();
  assert_eq!(record.state, State::Pending);
  assert_eq!(record.request.tool, "plan_send");
  assert_eq!(record.request.arguments["amount"], 1_000_000);
  // asked again, the same request
  let again = call("confirm", json!({ "planId": plan.id })).await.value;
  assert_eq!(again["approval"], id.as_str());
  assert_eq!(approvals::list(store.as_ref()).unwrap().len(), 1);

  // `noshi approve`, in another process: the same plan made again, unlocked, confirmed by the user
  let user = ni(fake.clone(), store.clone());
  user.unlock(PASSPHRASE).unwrap();
  let again = approvals::replan(&user, &record.request).await.unwrap();
  approvals::same_plan(&plan, &again).unwrap();
  assert_eq!(
    again.id, plan.id,
    "a payment from the same coins is the same transaction"
  );
  let operation = user.confirm(&again).await.unwrap();
  approvals::approved(store.as_ref(), record, operation.clone()).unwrap();
  // the agent asks again and hears it went out; its own copy of the plan is dropped
  let done = call("confirm", json!({ "planId": plan.id })).await.value;
  assert_eq!(done["result"], "confirmed", "{done}");
  assert_eq!(done["operation"]["txids"][0], plan.id.as_str());
  assert!(agent_ni.plan(&plan.id).is_none());

  // planned while still locked, it waits for the user; then remembered (unlocked), regtest's allowance lets the agent
  // confirm it by itself, and the request that waited is taken off the list
  let planned = call("plan_send", json!({ "to": to, "amount": 2_000_000 }))
    .await
    .value;
  let waiting = call("confirm", json!({ "planId": planned["id"] }))
    .await
    .value;
  assert_eq!(waiting["result"], "needs-approval", "{waiting}");
  let id = waiting["approval"].as_str().unwrap().to_string();
  agent_ni.unlock(PASSPHRASE).unwrap();
  let confirmed = call("confirm", json!({ "planId": planned["id"] }))
    .await
    .value;
  assert_eq!(confirmed["result"], "confirmed", "{confirmed}");
  assert_eq!(confirmed["operation"]["state"], "revealed");
  assert!(approvals::load(store.as_ref(), &id).unwrap().is_none());
  let status = call("status", json!({})).await.value;
  assert_eq!(
    status["allowance"]["spentToday"],
    planned["fees"]["total"].as_u64().unwrap()
  );

  // over its daily budget: the user decides, and says no
  policy.allowances[0].daily_budget = Some(3_000_000);
  agent_ni.set_policy(&policy).unwrap();
  let big = call("plan_send", json!({ "to": to, "amount": 1_500_000 }))
    .await
    .value;
  let waiting = call("confirm", json!({ "planId": big["id"] })).await.value;
  assert_eq!(waiting["result"], "needs-approval");
  assert!(waiting["reason"].as_str().unwrap().contains("daily budget"));
  let record = approvals::load(store.as_ref(), waiting["approval"].as_str().unwrap())
    .unwrap()
    .unwrap();
  approvals::denied(store.as_ref(), record, Some("too much".into())).unwrap();
  let denied = call("confirm", json!({ "planId": big["id"] })).await.value;
  assert_eq!(denied["result"], "denied");
  assert!(denied["reason"].as_str().unwrap().contains("too much"));
  assert!(agent_ni.plan(big["id"].as_str().unwrap()).is_none());

  // denied outright by the policy; and a cancel
  policy.allowances[0].mode = Mode::Deny;
  agent_ni.set_policy(&policy).unwrap();
  let refused = call("plan_send", json!({ "to": to, "amount": 10_000 }))
    .await
    .value;
  let answer = call("confirm", json!({ "planId": refused["id"] }))
    .await
    .value;
  assert_eq!(answer["result"], "denied");
  let cancelled = call("cancel", json!({ "planId": refused["id"] }))
    .await
    .value;
  assert_eq!(cancelled["cancelled"], true);

  // the audit log: one line per plan, confirm, approval, denial and cancel, and no secret
  let entries = audit.read().unwrap();
  let decisions = entries.iter().map(|e| e.decision).collect::<Vec<_>>();
  assert_eq!(
    decisions,
    [
      Outcome::Planned,
      Outcome::NeedsApproval,
      Outcome::NeedsApproval,
      Outcome::Planned,
      Outcome::NeedsApproval,
      Outcome::Confirmed,
      Outcome::Planned,
      Outcome::NeedsApproval,
      Outcome::Planned,
      Outcome::Denied,
      Outcome::Cancelled,
    ]
  );
  assert_eq!(entries[5].by.as_deref(), Some("allowance"));
  assert_eq!(entries[5].txids.len(), 1);
  assert!(entries.iter().all(|e| e.agent == "claude"));
  let text = std::fs::read_to_string(audit.path()).unwrap();
  assert!(!text.contains(PASSPHRASE) && !text.contains("abandon"));
  std::fs::remove_dir_all(home).unwrap();
}

#[tokio::test]
async fn a_plan_that_changed_is_not_approved() {
  let fake = Arc::new(Fake::default());
  let store = store();
  let user = ni(fake.clone(), store.clone());
  user.unlock(PASSPHRASE).unwrap();
  let to = wallet().receive(5).address;
  let a = user
    .plan_send(
      &to,
      ni_core::send::Amount::Lit(1_000_000),
      &Default::default(),
    )
    .await
    .unwrap();
  let b = user
    .plan_send(
      &to,
      ni_core::send::Amount::Lit(1_000_001),
      &Default::default(),
    )
    .await
    .unwrap();
  assert!(approvals::same_plan(&a, &a).is_ok());
  assert!(
    approvals::same_plan(&a, &b)
      .unwrap_err()
      .contains("cost changed")
  );
  let mut other = a.clone();
  other.txs[0].outputs[0].address = wallet().receive(6).address;
  assert!(
    approvals::same_plan(&a, &other)
      .unwrap_err()
      .contains("another address")
  );
  // the change at another of the wallet's change addresses (a spend went out in between) is the same plan
  let mut later = a.clone();
  later.txs[0].outputs[1].address = wallet().change(4).address;
  assert!(approvals::same_plan(&a, &later).is_ok());
}

#[test]
fn a_set_pointing_at_a_new_root_is_the_same_plan_again() {
  // a new site and a name pointed at it, planned twice: the root is new each time, and so is the site the set names
  let plan = |root: &str, site: &str| {
    serde_json::from_value::<Plan>(json!({
      "id": format!("{root}i9"), "kind": "site.publish", "network": "regtest", "summary": [], "feeRate": 1.0,
      "reused": [], "txs": [], "blocks": 1,
      "fees": { "network": 1, "postage": 2, "service": 0, "payment": 0, "total": 3 },
      "inscriptions": [
        { "index": 0, "id": format!("{root}i0"), "contentType": "text/html;charset=utf-8", "bytes": 10 },
        { "index": 1, "id": format!("{root}i1"), "contentType": "application/json", "bytes": 90,
          "parent": format!("{}i0", "dd".repeat(32)), "op": "set",
          "body": { "p": "ni", "op": "set", "site": format!("{site}i0") } }
      ]
    }))
    .unwrap()
  };
  let (a, b, c) = ("aa".repeat(32), "bb".repeat(32), "cc".repeat(32));
  approvals::same_plan(&plan(&a, &a), &plan(&b, &b)).unwrap();
  // pointing somewhere else is another plan
  assert!(approvals::same_plan(&plan(&a, &a), &plan(&b, &c)).is_err());
}

#[test]
fn same_plan_rejects_different_bytes_of_identical_length() {
  let make = |sha: &str| {
    serde_json::from_value::<Plan>(json!({
      "id": format!("{}i0", "aa".repeat(32)), "kind": "inscribe", "network": "regtest", "summary": [], "feeRate": 1.0,
      "reused": [], "txs": [], "blocks": 1,
      "fees": { "network": 1, "postage": 2, "service": 0, "payment": 0, "total": 3 },
      "inscriptions": [
        { "index": 0, "id": format!("{}i0", "aa".repeat(32)), "contentType": "text/plain", "bytes": 5, "sha256": sha }
      ]
    }))
    .unwrap()
  };
  let a = make("0000000000000000000000000000000000000000000000000000000000000001");
  let b = make("0000000000000000000000000000000000000000000000000000000000000002");
  approvals::same_plan(&a, &a).unwrap();
  assert!(
    approvals::same_plan(&a, &b)
      .unwrap_err()
      .contains("inscriptions changed")
  );
}

// An agent's local paths stay out of where wallets and keys live: a keystore (the phrase of every network, sealed)
// or a key in a dot folder can't be inscribed or published by an agent, whatever its allowance.
#[tokio::test]
async fn agents_cant_put_wallets_or_keys_on_chain() {
  let fake = Arc::new(Fake::default());
  let agents = Agents::new(
    Arc::new(OneWallet(Arc::new(ni(fake.clone(), store())))),
    Arc::new(FileApprover::new(store())),
    Audit::new(&temp("secrets-audit")),
  );
  let place = temp("secrets");
  let keys = place.join(".ssh");
  std::fs::create_dir_all(&keys).unwrap();
  std::fs::write(keys.join("id_ed25519"), "a key").unwrap();
  let home = place.join("wallet-home");
  std::fs::create_dir_all(&home).unwrap();
  std::fs::write(home.join("wallet.json"), "{}").unwrap();
  let site = place.join("site");
  std::fs::create_dir_all(&site).unwrap();
  std::fs::write(site.join("index.html"), "<h1>hi</h1>").unwrap();
  // a link with an innocent name is followed to what it is
  #[cfg(unix)]
  std::os::unix::fs::symlink(keys.join("id_ed25519"), site.join("notes.txt")).unwrap();

  let inscribe =
    |path: &std::path::Path| args(json!({ "files": [{ "path": path.display().to_string() }] }));
  // through the tool: refused before anything is read or planned
  let refused = agents
    .call(
      "claude",
      "plan_inscribe",
      inscribe(&keys.join("id_ed25519")),
    )
    .await;
  assert!(refused.is_error);
  assert!(
    refused.value["error"]
      .as_str()
      .unwrap()
      .contains("where wallets and keys are kept"),
    "{:?}",
    refused.value
  );
  #[cfg(unix)]
  assert!(
    agents
      .call("claude", "plan_inscribe", inscribe(&site.join("notes.txt")))
      .await
      .is_error
  );

  // the wallet's home: a file in it, and a folder that holds it
  let check =
    |arguments: &Map<String, Value>| ni_agent::agents::kept_from_secrets(arguments, Some(&home));
  assert!(check(&inscribe(&home.join("wallet.json"))).is_err());
  // an etching's file too
  let etching = |path: &std::path::Path| {
    args(json!({ "rune": "NOSHI•PLAYGROUND•RUNE", "file": { "path": path.display().to_string() } }))
  };
  assert!(check(&etching(&home.join("wallet.json"))).is_err());
  assert!(check(&etching(&site.join("index.html"))).is_ok());
  assert!(check(&args(json!({ "dir": home.display().to_string() }))).is_err());
  assert!(check(&args(json!({ "dir": place.display().to_string() }))).is_err());
  // where the system keeps secrets of its own: a process's environment (the `noshi mcp` process's, with whatever its
  // client gave it), macOS's Keychain and the browsers' saved logins in ~/Library, Windows' AppData
  for secret in [
    "/proc/self/environ",
    "/sys/kernel/notes",
    "/dev/mem",
    "/Users/someone/Library/Keychains/login.keychain-db",
    "/Users/someone/Library/Application Support/Firefox/Profiles/a.default/logins.json",
    "/Library/Keychains/System.keychain",
    "/home/someone/AppData/Roaming/Microsoft/Credentials/x",
  ] {
    let refused = check(&inscribe(std::path::Path::new(secret)));
    assert!(
      matches!(&refused, Err(ni_core::Error::Invalid(why)) if why.contains("where wallets and keys are kept")),
      "{secret}: {refused:?}"
    );
  }
  // anything else is the agent's own business
  assert!(check(&args(json!({ "dir": site.display().to_string() }))).is_ok());
  assert!(check(&inscribe(&site.join("index.html"))).is_ok());
  assert!(check(&args(json!({ "files": [{ "text": "hello" }] }))).is_ok());
  let _ = std::fs::remove_dir_all(&place);
}

#[tokio::test]
async fn a_message_is_signed_only_when_the_user_approves() {
  let fake = Arc::new(Fake::default());
  let store = store();
  let home = temp("sign");
  let agent_ni = Arc::new(ni(fake.clone(), store.clone()));
  // unlocked, and allowed everything by itself, message.sign listed too: it still asks
  agent_ni.unlock(PASSPHRASE).unwrap();
  let mut policy = Policy::default();
  policy.allowances.insert(
    0,
    Allowance {
      agent: "claude".into(),
      network: Network::Regtest,
      mode: Mode::Allow,
      daily_budget: None,
      kinds: Some(vec![ni_core::plan::PlanKind::MessageSign]),
    },
  );
  agent_ni.set_policy(&policy).unwrap();
  let agents = Agents::new(
    Arc::new(OneWallet(agent_ni.clone())),
    Arc::new(FileApprover::new(store.clone())),
    Audit::new(&home),
  );
  let call = |name: &'static str, value: Value| agents.call("claude", name, args(value));
  let message = "market.example: sign in, nonce 7c1d9a";
  let planned = call("plan_sign_message", json!({ "message": message })).await;
  assert!(!planned.is_error, "{:?}", planned.value);
  let plan = serde_json::from_value::<Plan>(planned.value).unwrap();
  assert_eq!(plan.kind, ni_core::plan::PlanKind::MessageSign);
  assert!(plan.txs.is_empty() && plan.fees.total == 0);
  let waiting = call("confirm", json!({ "planId": plan.id })).await.value;
  assert_eq!(waiting["result"], "needs-approval", "{waiting}");
  assert!(
    waiting["reason"]
      .as_str()
      .unwrap()
      .contains("only the user signs a message")
  );
  assert!(waiting.get("operation").is_none());

  // the user approves: the same message planned again and signed by them; the agent then gets the signature
  let record = approvals::load(store.as_ref(), waiting["approval"].as_str().unwrap())
    .unwrap()
    .unwrap();
  let user = ni(fake.clone(), store.clone());
  user.unlock(PASSPHRASE).unwrap();
  let again = approvals::replan(&user, &record.request).await.unwrap();
  approvals::same_plan(&plan, &again).unwrap();
  assert_eq!(again.summary, plan.summary);
  let operation = user.confirm(&again).await.unwrap();
  approvals::approved(store.as_ref(), record, operation).unwrap();
  let done = call("confirm", json!({ "planId": plan.id })).await.value;
  assert_eq!(done["result"], "confirmed", "{done}");
  let signature = done["operation"]["signature"].as_str().unwrap();
  assert!(
    ni_core::message::verify_message(
      Network::Regtest,
      &wallet().receive(1).address,
      message,
      signature
    )
    .unwrap()
  );
  // asked by an agent straight through ni-core, never signed either
  let mine = agent_ni
    .plan_message_sign(&ni_core::plans::MessageSign {
      message: message.into(),
      address: None,
    })
    .await
    .unwrap();
  assert!(matches!(
    agent_ni.confirm_as("claude", &mine).await.unwrap(),
    ni_core::ni::AgentConfirm::NeedsApproval { .. }
  ));
  std::fs::remove_dir_all(home).unwrap();
}
