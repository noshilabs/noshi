// The app bridge, both ends in one process: `noshi mcp`'s calls go to the app while it listens, a call waits as long
// as the user takes to approve it, a denial comes back as one, and without the app the calls stay local.

mod common;

use {
  async_trait::async_trait,
  common::{Fake, OneWallet, PASSPHRASE, ni, store, temp, wallet},
  ni_agent::{
    Agents, Approval, ApprovalRequest, Approver, Audit, Handler, McpServer, ToolResult, bridge,
  },
  ni_core::Result,
  serde_json::{Map, Value, json},
  std::{sync::Arc, time::Duration},
  tokio::sync::{mpsc, oneshot},
};

/// The app's Approver: the request goes to "the user" (the test), who answers when they like.
struct Asking(mpsc::UnboundedSender<(ApprovalRequest, oneshot::Sender<Approval>)>);

#[async_trait]
impl Approver for Asking {
  async fn request(&self, request: &ApprovalRequest) -> Result<Approval> {
    let (answer, answered) = oneshot::channel();
    self.0.send((request.clone(), answer)).unwrap();
    Ok(answered.await.unwrap())
  }
}

/// A handler that only says who it is.
struct Local;

#[async_trait]
impl Handler for Local {
  async fn call(&self, agent: &str, name: &str, _: Map<String, Value>) -> ToolResult {
    ToolResult::ok(json!({ "handledBy": "local", "agent": agent, "tool": name }))
  }
}

fn args(value: Value) -> Map<String, Value> {
  value.as_object().cloned().unwrap()
}

#[tokio::test]
async fn forwarding_approval_and_denial() {
  let home = temp("bridge");
  // the app: its wallet unlocked by the user, every confirm asked in its Agents screen (an allowance of "ask")
  let app_ni = Arc::new(ni(Arc::new(Fake::default()), store()));
  app_ni.unlock(PASSPHRASE).unwrap();
  let mut policy = ni_core::allowance::Policy::default();
  for allowance in &mut policy.allowances {
    allowance.mode = ni_core::allowance::Mode::Ask;
  }
  app_ni.set_policy(&policy).unwrap();
  let (asked, mut questions) = mpsc::unbounded_channel();
  let app = Arc::new(Agents::new(
    Arc::new(OneWallet(app_ni.clone())),
    Arc::new(Asking(asked)),
    Audit::new(&home),
  ));

  // no app yet: `noshi mcp` handles calls itself
  let mcp = Arc::new(McpServer::new(
    Arc::new(Local),
    "claude",
    Some(home.clone()),
  ));
  assert!(bridge::Client::connect(&home, "claude").await.is_none());
  let local = mcp.call("status", Map::new()).await;
  assert_eq!(local["structuredContent"]["handledBy"], "local");

  let listening = bridge::serve(&home, app.clone()).await.unwrap();
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    let mode = std::fs::metadata(listening.address())
      .unwrap()
      .permissions()
      .mode();
    assert_eq!(mode & 0o777, 0o600);
  }
  // a second app for the same home is refused
  assert!(bridge::serve(&home, app.clone()).await.is_err());

  // with the app: the same tools, answered by the app, as MCP results
  let status = mcp.call("status", Map::new()).await;
  assert_eq!(status["isError"], false);
  assert_eq!(status["structuredContent"]["locked"], false);
  assert_eq!(status["structuredContent"]["allowance"]["agent"], "claude");
  assert_eq!(status["structuredContent"]["allowance"]["mode"], "ask");
  let to = wallet().receive(3).address;
  let planned = mcp
    .call("plan_send", args(json!({ "to": to, "amount": 1_000_000 })))
    .await;
  let plan_id = planned["structuredContent"]["id"]
    .as_str()
    .unwrap()
    .to_string();
  assert!(app_ni.plan(&plan_id).is_some(), "the plan lives in the app");

  // a confirm waits for the user, who approves it in the app
  let confirming = tokio::spawn({
    let mcp = mcp.clone();
    let plan_id = plan_id.clone();
    async move {
      mcp
        .call("confirm", args(json!({ "planId": plan_id })))
        .await
    }
  });
  let (request, answer) = questions.recv().await.unwrap();
  assert_eq!(request.agent, "claude");
  assert_eq!(request.plan.id, plan_id);
  assert_eq!(request.tool, "plan_send");
  tokio::time::sleep(Duration::from_millis(200)).await;
  assert!(!confirming.is_finished(), "it waits for the user");
  answer.send(Approval::Approved).unwrap();
  let confirmed = confirming.await.unwrap();
  assert_eq!(
    confirmed["structuredContent"]["result"], "confirmed",
    "{confirmed}"
  );
  assert_eq!(
    confirmed["structuredContent"]["operation"]["txids"][0],
    plan_id.as_str()
  );

  // the user says no
  let planned = mcp
    .call("plan_send", args(json!({ "to": to, "amount": 5_000 })))
    .await;
  let plan_id = planned["structuredContent"]["id"]
    .as_str()
    .unwrap()
    .to_string();
  let confirming = tokio::spawn({
    let mcp = mcp.clone();
    let plan_id = plan_id.clone();
    async move {
      mcp
        .call("confirm", args(json!({ "planId": plan_id })))
        .await
    }
  });
  let (_, answer) = questions.recv().await.unwrap();
  answer
    .send(Approval::Denied {
      reason: "the user said no".into(),
    })
    .unwrap();
  let denied = confirming.await.unwrap();
  assert_eq!(denied["structuredContent"]["result"], "denied");
  assert!(app_ni.plan(&plan_id).is_none(), "a denied plan is dropped");

  // errors come back as tool errors, and the raw protocol answers what it doesn't know
  let wrong = mcp.call("lookup_tx", Map::new()).await;
  assert_eq!(wrong["isError"], true);
  let client = bridge::Client::connect(&home, "claude").await.unwrap();
  let result = client.call("addresses", Map::new()).await.unwrap();
  assert_eq!(
    ToolResult::from_call_result(&result).value["receive"],
    wallet().receive(0).address
  );

  // Release the open connection first. On Windows it keeps a named pipe instance alive.
  drop(client);
  // the app stops: back to local
  listening.shutdown().await;
  tokio::time::sleep(Duration::from_millis(100)).await;
  let local = tokio::time::timeout(Duration::from_secs(10), mcp.call("status", Map::new()))
    .await
    .expect("MCP should fall back to local calls after the listener stops");
  assert_eq!(local["structuredContent"]["handledBy"], "local");
  std::fs::remove_dir_all(home).unwrap();
}
