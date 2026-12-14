// noshi network: "Litecoin, live" in a terminal (ni-core's netview.rs): the node, its mempool and fees, the newest blocks
// with what happened on The New Internet in each, ord and the NI index, and where the wallet's transactions that
// aren't final yet are. From the network's netview when it has one (the playground's), otherwise from its node,
// esplora and ord; what none of them tells shows as unknown, never as a guess. --json prints the view whole.

use {
  crate::{
    ctx::Ctx,
    out::{Done, Fail, escaped},
  },
  ni_core::{
    netview::{Block, LIVE_BLOCKS, MAX_BLOCKS, NetworkView, Source},
    plan::format_lit,
    store::iso_time,
  },
};

pub async fn show(ctx: &Ctx, blocks: Option<usize>) -> Result<Done, Fail> {
  let count = blocks.unwrap_or(LIVE_BLOCKS);
  if !(1..=MAX_BLOCKS).contains(&count) {
    return Err(Fail::new(format!("--blocks is 1 to {MAX_BLOCKS}")));
  }
  let ni = ctx.ni()?;
  let view = ni.network_view(count).await?;
  Ok(Done::new(
    lines(ctx, &view),
    serde_json::to_value(&view).expect("JSON"),
  ))
}

fn n(value: impl Into<u64>) -> String {
  format_lit(value.into())
}

fn plural(count: impl Into<u64>, word: &str) -> String {
  let count = count.into();
  format!("{} {word}{}", n(count), if count == 1 { "" } else { "s" })
}

/// A fee rate as people read it: 0.997, 5, 12.5.
fn rate(lit_per_vb: f64) -> String {
  let text = format!("{lit_per_vb:.3}");
  text.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn row(label: &str, text: impl AsRef<str>) -> String {
  format!("{label:<11}{}", text.as_ref())
}

fn lines(ctx: &Ctx, view: &NetworkView) -> Vec<String> {
  let style = ctx.style;
  let unknown = |path: &str| {
    view
      .unknown
      .iter()
      .any(|p| p == path || path.starts_with(&format!("{p}.")))
  };
  let mut out = vec![row(
    "Network",
    format!(
      "{}, read from {}",
      view.network,
      match view.source {
        Source::Netview => "its netview",
        Source::Servers => "its servers",
      }
    ),
  )];

  // the node
  let node = &view.node;
  let mut parts = Vec::new();
  match node.state.as_deref() {
    Some("synced") => parts.push(style.green("synced")),
    Some("syncing") => parts.push(style.amber(&format!(
      "syncing, {}% verified",
      node.sync.map_or_else(|| "?".into(), rate)
    ))),
    Some("starting") => parts.push(style.amber(&format!(
      "starting: {}",
      escaped(node.message.as_deref().unwrap_or("not ready"))
    ))),
    Some(state) => parts.push(style.amber(&escaped(state))),
    None => parts.push("state unknown".into()),
  }
  match (node.height, node.headers) {
    (Some(height), Some(headers)) if headers > height => {
      parts.push(format!("block {} of {}", n(height), n(headers)))
    }
    (Some(height), _) => parts.push(format!("block {}", n(height))),
    (None, _) => parts.push("height unknown".into()),
  }
  parts.extend(node.version.as_deref().map(escaped));
  parts.extend(node.peers.map(|peers| plural(peers, "peer")));
  if let Some(mweb) = &node.mweb {
    parts.push(if mweb.active {
      "MWEB active".into()
    } else {
      "MWEB not active".into()
    });
  }
  out.push(row("Node", parts.join(", ")));

  // the mempool and fees
  let mempool = &view.mempool;
  out.push(row(
    "Mempool",
    match (mempool.txs, mempool.vsize) {
      (Some(txs), Some(vsize)) => {
        let mut text = format!("{} waiting, {} vB", plural(txs, "transaction"), n(vsize));
        if let Some(blocks) = mempool.blocks {
          text += &format!(" ({} blocks)", rate(blocks));
        }
        if let Some(fees) = mempool.total_fee {
          text += &format!(", {} litoshis in fees", n(fees));
        }
        text
      }
      _ => "unknown".into(),
    },
  ));
  let mut fees = Vec::new();
  if let Some(next) = &mempool.next {
    match (&next.fee_range, next.median_fee) {
      (Some(range), Some(median)) if range.len() == 2 => fees.push(format!(
        "next block {} to {} lit/vB (median {})",
        rate(range[0]),
        rate(range[1]),
        rate(median)
      )),
      _ => fees.push("next block: any fee".into()),
    }
  }
  if let Some(estimates) = &mempool.estimates {
    let said = ["1", "3", "6"]
      .iter()
      .map(|blocks| {
        let estimate = estimates.get(*blocks).copied().flatten();
        format!(
          "{} {}",
          if *blocks == "1" {
            "1 block".to_string()
          } else {
            format!("{blocks} blocks")
          },
          estimate.map_or_else(|| "none".into(), rate)
        )
      })
      .collect::<Vec<_>>();
    fees.push(format!("estimates {}", said.join(", ")));
  }
  if let Some(floor) = mempool.min_fee {
    fees.push(format!("lowest accepted {} lit/vB", rate(floor)));
  }
  out.push(row(
    "Fees",
    if fees.is_empty() {
      "unknown".into()
    } else {
      fees.join("; ")
    },
  ));

  // the indexes
  let index = &view.index;
  let behind = |lag: Option<u32>| match lag {
    Some(0) => ", up to date".to_string(),
    Some(lag) => format!(", {} behind", plural(lag, "block")),
    None => String::new(),
  };
  out.push(row(
    "ord",
    if index.ord.up {
      format!(
        "block {}{}{}",
        index.ord.height.map_or_else(|| "?".into(), n),
        behind(index.ord.lag),
        index
          .ord
          .inscriptions
          .map(|i| format!(", {}", plural(i, "inscription")))
          .unwrap_or_default()
      )
    } else if unknown("index") {
      "unknown".into()
    } else {
      "not answering (or not set)".into()
    },
  ));
  let ni = &index.ni;
  let counted = [
    (ni.names, "name"),
    (ni.sites, "site"),
    (ni.rings, "webring"),
  ]
  .iter()
  .filter_map(|(count, word)| count.map(|c| plural(c, word)))
  .collect::<Vec<_>>();
  out.push(row(
    "NI index",
    if ni.up {
      format!(
        "block {}{}{}",
        ni.height.map_or_else(|| "?".into(), n),
        behind(ni.lag),
        if counted.is_empty() {
          String::new()
        } else {
          format!(", {}", counted.join(", "))
        }
      )
    } else if unknown("index") {
      "unknown".into()
    } else {
      "not running here: blocks count inscriptions only".into()
    },
  ));

  // the blocks
  let mweb_since = node
    .mweb
    .as_ref()
    .filter(|mweb| mweb.active)
    .and_then(|mweb| mweb.since);
  match &view.blocks {
    None => out.push(row("Blocks", "unknown")),
    Some(blocks) if blocks.is_empty() => out.push(row("Blocks", "none yet")),
    Some(blocks) => {
      out.push(row("Blocks", "newest first"));
      for block in blocks {
        out.extend(block_lines(ctx, block, mweb_since));
      }
    }
  }

  // the wallet's own
  if !view.ours.is_empty() {
    out.push(row("Yours", "transactions that aren't final yet"));
    for ours in &view.ours {
      let place = match (ours.place.as_str(), ours.height) {
        ("mempool", _) => "in the mempool".to_string(),
        ("block", Some(height)) => format!("in block {}", n(height)),
        _ => "not seen by any server here".into(),
      };
      let state = serde_json::to_value(ours.state)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default();
      out.push(format!(
        "  {}  {} {}, {place}",
        ours.txid,
        ours.kind.as_str(),
        style.state(&state)
      ));
    }
  }

  if !view.unknown.is_empty() {
    out.push(row(
      "Unknown",
      format!("{}: no server here tells them", grouped(&view.unknown)),
    ));
  }
  // problems quote what servers answered
  for problem in &view.problems {
    out.push(row("Problem", style.amber(&escaped(problem))));
  }
  out
}

/// "node.peers, node.uptime, blocks[].size, mempool" → "node (peers, uptime); blocks (size); mempool (all of it)"
fn grouped(paths: &[String]) -> String {
  let mut parts: Vec<(&str, Vec<&str>)> = Vec::new();
  for path in paths {
    let (part, field) = match path.split_once('.') {
      Some((part, field)) => (part.trim_end_matches("[]"), Some(field)),
      None => (path.as_str(), None),
    };
    match parts.iter_mut().find(|(p, _)| *p == part) {
      Some((_, fields)) => fields.extend(field),
      None => parts.push((part, field.into_iter().collect())),
    }
  }
  let grouped = parts
    .iter()
    .map(|(part, fields)| match fields.is_empty() {
      true => format!("{part} (all of it)"),
      false => format!("{part} ({})", fields.join(", ")),
    })
    .collect::<Vec<_>>()
    .join("; ");
  escaped(&grouped)
}

/// A block's lines; `mweb_since` is where MWEB became active, from when every block has a HogEx.
fn block_lines(ctx: &Ctx, block: &Block, mweb_since: Option<u32>) -> Vec<String> {
  let style = ctx.style;
  let time = iso_time(block.time * 1000);
  let mut head = format!("  {:>9}  {}", n(block.height), &time[..time.len().min(16)]);
  if let Some(txs) = block.txs {
    head += &format!("  {}", plural(txs, "tx"));
  }
  // a block of only its coinbase, and with MWEB its HogEx (which every block then has), is empty: no fees to tell
  let hogex = block.mweb.is_some() || mweb_since.is_some_and(|since| block.height >= since);
  if let Some(fees) = &block.fees
    && let Some(median) = fees.median
    && block.txs.is_some_and(|txs| txs > 1 + u64::from(hogex))
  {
    head += &format!(", median fee {median} lit/vB");
  }
  let mut lines = Vec::new();
  match &block.ni {
    None => {}
    Some(ni) if ni.error => head += ", its inscriptions couldn't be read",
    Some(ni) if ni.pending => head += ", not indexed yet",
    Some(ni) => {
      if let Some(count) = ni.inscriptions {
        head += &format!(
          ", {}{}",
          plural(count, "inscription"),
          if ni.inscriptions_more { "+" } else { "" }
        );
      }
      for op in &ni.ops {
        let words = op.words();
        lines.push(format!(
          "             {}",
          if op.counts() {
            words
          } else {
            style.dim(&words)
          }
        ));
      }
      if ni.more > 0 {
        lines.push(format!(
          "             {}",
          style.dim(&format!(
            "and {} more not read",
            plural(ni.more, "inscription")
          ))
        ));
      }
    }
  }
  if !block.ours.is_empty() {
    head += &format!(
      ", {}",
      style.green(&format!(
        "{} of yours",
        plural(block.ours.len() as u64, "transaction")
      ))
    );
  }
  lines.insert(0, head);
  lines
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    ni_core::netview::{BlockFees, BlockMweb},
    serde_json::json,
    std::path::PathBuf,
  };

  fn ctx() -> Ctx {
    Ctx::bare(PathBuf::new())
  }

  fn block(height: u32, txs: u64, mweb: bool) -> Block {
    Block {
      height,
      hash: "ab".repeat(32),
      prev: None,
      time: 1_793_472_398,
      mediantime: None,
      txs: Some(txs),
      size: None,
      weight: None,
      fees: Some(BlockFees {
        min: 0,
        max: 0,
        median: Some(0),
        percentiles: None,
        avg: 0,
        total: 0,
      }),
      subsidy: None,
      mweb: mweb.then_some(BlockMweb {
        kernels: 0,
        inputs: 0,
        outputs: 0,
        pool: None,
        change: None,
      }),
      ni: None,
      ours: Vec::new(),
    }
  }

  #[test]
  fn an_empty_block_has_no_fees_to_tell() {
    let ctx = ctx();
    let fees = |block: &Block, since| block_lines(&ctx, block, since)[0].contains("median fee");
    // the coinbase alone; with MWEB, the coinbase and its HogEx
    assert!(!fees(&block(10, 1, false), None));
    assert!(!fees(&block(10, 2, true), None));
    assert!(
      !fees(&block(10, 2, false), Some(5)),
      "MWEB active since block 5: every block has a HogEx"
    );
    assert!(fees(&block(10, 2, false), None));
    assert!(fees(&block(10, 2, false), Some(11)));
    assert!(fees(&block(10, 3, true), None));
  }

  #[test]
  fn server_text_never_drives_the_terminal() {
    let view = serde_json::from_value::<NetworkView>(json!({
      "network": "regtest", "source": "netview",
      "node": { "state": "\u{1b}[2Jsynced?", "version": "Litecoin\u{7} Core\u{202e}", "height": 5 },
      "mempool": {}, "blocks": null, "index": {}, "ours": [], "unknown": ["mempool.\u{1b}[31m"],
      "problems": ["netview: answered HTTP 500: \u{1b}]0;owned\u{7}"]
    }))
    .unwrap();
    let text = lines(&ctx(), &view).join("\n");
    assert!(
      !text.chars().any(|c| c.is_control() && c != '\n'),
      "{text:?}"
    );
    for shown in [
      "\\u{1b}[2Jsynced?",
      "Litecoin\\u{7} Core\\u{202e}",
      "\\u{1b}]0;owned\\u{7}",
      "mempool (\\u{1b}[31m)",
    ] {
      assert!(text.contains(shown), "{shown}: {text}");
    }
  }
}
