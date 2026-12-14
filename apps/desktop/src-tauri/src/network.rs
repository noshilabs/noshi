// The Network screen ("Litecoin, live"): ni-core's network view of the network in use (ni_core::netview: netview's
// JSON, and where the wallet's transactions are in it), and its updates on `ni://event` while the screen shows it.
//
// network() is what the screen calls when it opens. For WATCH_MS after each call the screen's own loop (follow.rs,
// watch_network) reads the view again on every new block, and every NETWORK_EVERY_MS between blocks, and sends it as
// a `network` event when something in it changed, naming the parts that did. Nobody looking, nothing read: the screen calls network() again
// (once a minute is enough) for as long as it stays open.

use {
  crate::{desktop::Desktop, error::Result, shapes::Event},
  ni_core::{
    netview::{LIVE_BLOCKS, NetworkView, PARTS},
    ni::Ni,
  },
};

/// How long a network() call keeps the updates coming, and how often the view is read between blocks (ms).
pub const WATCH_MS: u64 = 2 * 60_000;
pub const NETWORK_EVERY_MS: u64 = 5_000;

/// The Network screen as the follower sees it: until when it counts as open, when the view was read last, and the
/// view the interface has.
#[derive(Default)]
pub struct Watch {
  until: u64,
  read_at: u64,
  last: Option<NetworkView>,
}

impl Watch {
  /// Another network (or other servers): the next round reads and sends it whole.
  pub(crate) fn forget(&mut self) {
    self.read_at = 0;
    self.last = None;
  }
}

impl Desktop {
  /// The network view, and its updates on `ni://event` for the next WATCH_MS.
  pub async fn network(&self) -> Result<NetworkView> {
    let now = self.now_ms();
    self.state.lock().expect("not poisoned").network.until = now + WATCH_MS;
    let view = self.ni().network_view(LIVE_BLOCKS).await?;
    let mut state = self.state.lock().expect("not poisoned");
    state.network.read_at = now;
    state.network.last = Some(view.clone());
    Ok(view)
  }

  /// While the Network screen is open: the view again on a new block or every NETWORK_EVERY_MS, sent when it changed.
  pub(crate) async fn follow_network(&self, ni: &Ni, new_block: bool) {
    let now = self.now_ms();
    let due = {
      let state = self.state.lock().expect("not poisoned");
      now < state.network.until && (new_block || now >= state.network.read_at + NETWORK_EVERY_MS)
    };
    if !due {
      return;
    }
    // it fails only on a network without any server; the screen's own call says so
    let Ok(view) = ni.network_view(LIVE_BLOCKS).await else {
      return;
    };
    let changed = {
      let mut state = self.state.lock().expect("not poisoned");
      state.network.read_at = now;
      let changed = match &state.network.last {
        Some(last) => view.changed_from(last),
        None => PARTS.to_vec(),
      };
      state.network.last = Some(view.clone());
      changed
    };
    if !changed.is_empty() {
      self.emit(Event::Network {
        network: Box::new(view),
        changed: changed.into_iter().map(String::from).collect(),
      });
    }
  }
}
