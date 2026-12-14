// The app's background work: it follows the chain tip, and on each new block it tells the interface (`block`) and
// moves every operation in flight along (a name's reveal goes out once its commit is in a block; then confirmed, then
// final), telling the interface about each one that changed (`operation`); and it looks at agents' requests waiting,
// on a new block or after a spend, for ones gone out of date (`request`). It also locks the wallet after the idle
// time set in Settings. While the Network screen is open, a loop of its own sends the network view when it changes
// (`network`, network.rs): reading the view asks many servers, and a slow one must never hold up an operation (a
// name's reveal has a window of blocks).

use {
  crate::{chain::in_flight, desktop::Desktop, shapes::Event},
  ni_core::{Network, plan::OpState},
  std::{collections::HashMap, sync::Arc, time::Duration},
};

/// What the follower has seen: the network, and each operation's state.
#[derive(Default)]
pub struct Seen {
  network: Option<Network>,
  operations: HashMap<String, OpState>,
}

impl Desktop {
  pub async fn follow(self: Arc<Self>, every: Duration) {
    let mut seen = Seen::default();
    loop {
      self.follow_once(&mut seen).await;
      tokio::time::sleep(every).await;
    }
  }

  /// One look at the chain.
  pub async fn follow_once(&self, seen: &mut Seen) {
    self.lock_if_idle();
    let ni = self.ni();
    if seen.network != Some(ni.network()) {
      seen.network = Some(ni.network());
      seen.operations = ni
        .operations()
        .unwrap_or_default()
        .into_iter()
        .map(|op| (op.id, op.state))
        .collect();
    }
    let known = self.state.lock().expect("not poisoned").tip.clone();
    let mut look = self.take_requests_changed();
    if let Ok(tip) = ni.chain().tip().await
      && known.as_ref().map(|(height, _)| *height) != Some(tip)
    {
      look = true;
      let at = self
        .block_time(&ni, tip)
        .await
        .unwrap_or_else(|| self.now());
      self.state.lock().expect("not poisoned").tip = Some((tip, at.clone()));
      self.at_tip(tip);
      self.emit(Event::Block { height: tip, at });
      for op in ni.operations().unwrap_or_default() {
        if !in_flight(op.state) {
          continue;
        }
        // one that can't move now (a server down, a node refusing) is tried again at the next block
        let Ok(moved) = ni.advance(&op.id).await else {
          continue;
        };
        if seen.operations.insert(moved.id.clone(), moved.state) != Some(moved.state) {
          self.record_step(&moved, Some(tip));
          self.emit(Event::Operation {
            operation: self.ui_operation(moved),
          });
        }
      }
    }
    // operations made elsewhere (the `ni` CLI, an agent through it) show up too
    for op in ni.operations().unwrap_or_default() {
      if seen.operations.insert(op.id.clone(), op.state) != Some(op.state) {
        self.emit(Event::Operation {
          operation: self.ui_operation(op),
        });
      }
    }
    // agents' requests waiting: out of date once a coin they spend is gone or their site moved on (agents.rs)
    if look {
      self.check_requests().await;
    }
  }

  /// The Network screen's loop, beside the one that moves operations along.
  pub async fn watch_network(self: Arc<Self>, every: Duration) {
    let mut tip = None;
    loop {
      self.network_once(&mut tip).await;
      tokio::time::sleep(every).await;
    }
  }

  /// One look for the Network screen: the view again while it is open, on a new block (the follower's tip, which
  /// `tip` saw last) or every NETWORK_EVERY_MS.
  pub async fn network_once(&self, tip: &mut Option<u32>) {
    let now = self
      .state
      .lock()
      .expect("not poisoned")
      .tip
      .as_ref()
      .map(|(height, _)| *height);
    let new_block = now != *tip;
    *tip = now;
    self.follow_network(&self.ni(), new_block).await;
  }
}
