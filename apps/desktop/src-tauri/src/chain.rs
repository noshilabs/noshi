// The chain as the status bar sees it: the tip, what ord and the NI index have read, each server's answer and
// latency, fee rates; and search over what the wallet knows. Lookups that only change with a block are kept until the
// next one (Cache); inscriptions' contents and their hashes never change, so those are kept for good.

use {
  crate::{
    desktop::Desktop,
    error::{AppError, Result},
    shapes::{
      ChainStatus, CheckEndpointRequest, EndpointStatus, FeeEstimates, SearchRequest, SearchResult,
    },
  },
  ni_core::{
    MIN_FEE_RATE, Network,
    clients::{Esplora, NameInfo, NiApi, Ord, Playground, Rpc},
    http::Request,
    ni::Ni,
    plan::OpState,
    site::Version,
    store::iso_time,
  },
  serde_json::Value,
  std::{collections::HashMap, time::Instant},
};

/// What the app looked up at one chain tip.
#[derive(Default)]
pub struct Cache {
  pub tip: Option<u32>,
  pub versions: HashMap<String, Vec<Version>>,
  pub names: HashMap<String, Option<NameInfo>>,
  pub owner: Option<Value>,
  /// inscriptions' sha256 by id: they never change
  pub hashes: HashMap<String, String>,
  /// ord's JSON for an inscription (number, height, timestamp, content type and length) once it is in a block
  pub meta: HashMap<String, Value>,
  pub block_seconds: Option<u32>,
  /// every webring with its members, as the browser lists them (each member's site asked once a block)
  pub webrings: Option<Vec<ni_core::browse::Webring>>,
}

/// Seconds to RFC 3339.
pub fn iso_seconds(seconds: u64) -> String {
  iso_time(seconds * 1000)
}

pub fn in_flight(state: OpState) -> bool {
  matches!(
    state,
    OpState::Planned
      | OpState::Signed
      | OpState::Committed
      | OpState::Revealed
      | OpState::Confirmed
  )
}

impl Desktop {
  /// Forgets what was looked up at an older tip.
  pub(crate) fn at_tip(&self, tip: u32) {
    let mut state = self.state.lock().expect("not poisoned");
    if state.cache.tip != Some(tip) {
      let cache = &mut state.cache;
      cache.tip = Some(tip);
      cache.versions.clear();
      cache.names.clear();
      cache.owner = None;
      cache.webrings = None;
    }
  }

  /// The tip the follower last saw, else the chain's.
  pub(crate) async fn tip(&self, ni: &Ni) -> Result<u32> {
    if let Some((tip, _)) = self.state.lock().expect("not poisoned").tip.clone() {
      return Ok(tip);
    }
    let tip = ni.chain().tip().await?;
    self.at_tip(tip);
    Ok(tip)
  }

  async fn get_json(&self, url: String) -> Option<Value> {
    let response = self
      .http
      .send(Request::get(url).header("Accept", "application/json"))
      .await
      .ok()?;
    if !response.ok() {
      return None;
    }
    serde_json::from_slice(&response.body).ok()
  }

  async fn get_text(&self, url: String) -> Option<String> {
    let response = self.http.send(Request::get(url)).await.ok()?;
    response.ok().then(|| response.text())
  }

  /// When block `height` was made: the node's header, else esplora's block, else ord's.
  pub(crate) async fn block_time(&self, ni: &Ni, height: u32) -> Option<String> {
    let chain = ni.chain();
    if let Some(rpc) = &chain.rpc
      && let Ok(hash) = rpc
        .call::<String>("getblockhash", serde_json::json!([height]))
        .await
      && let Ok(header) = rpc
        .call::<Value>("getblockheader", serde_json::json!([hash]))
        .await
      && let Some(time) = header["time"].as_u64()
    {
      return Some(iso_seconds(time));
    }
    if let Some(esplora) = &chain.esplora
      && let Some(hash) = self
        .get_text(format!("{}/block-height/{height}", esplora.base()))
        .await
      && let Some(block) = self
        .get_json(format!("{}/block/{}", esplora.base(), hash.trim()))
        .await
      && let Some(time) = block["timestamp"].as_u64()
    {
      return Some(iso_seconds(time));
    }
    if let Some(ord) = &chain.ord
      && let Some(block) = self
        .get_json(format!("{}/r/blockinfo/{height}", ord.base()))
        .await
      && let Some(time) = block["timestamp"].as_u64()
    {
      return Some(iso_seconds(time));
    }
    None
  }

  /// ord's JSON for an inscription in a block (kept: it doesn't change once it is in one).
  pub(crate) async fn inscription_meta(&self, ni: &Ni, id: &str) -> Option<Value> {
    if let Some(meta) = self.state.lock().expect("not poisoned").cache.meta.get(id) {
      return Some(meta.clone());
    }
    let ord = ni.chain().ord.as_ref()?;
    let meta = self
      .get_json(format!("{}/inscription/{id}", ord.base()))
      .await?;
    if meta["height"].as_u64().is_some() {
      self
        .state
        .lock()
        .expect("not poisoned")
        .cache
        .meta
        .insert(id.into(), meta.clone());
    }
    Some(meta)
  }

  pub async fn fee_estimates(&self, ni: &Ni) -> FeeEstimates {
    let normal = ni.chain().fee_rate().await.unwrap_or(MIN_FEE_RATE);
    let mut fees = FeeEstimates {
      slow: normal,
      normal,
      fast: normal,
      minimum: MIN_FEE_RATE,
    };
    if ni.endpoints().fee_rate.is_none()
      && let Some(rpc) = &ni.chain().rpc
    {
      if let Ok(Some(fast)) = rpc.estimate_smart_fee(2).await {
        fees.fast = fast.ceil().max(normal);
      }
      if let Ok(Some(slow)) = rpc.estimate_smart_fee(12).await {
        fees.slow = slow.ceil().clamp(MIN_FEE_RATE, normal);
      }
    }
    fees
  }

  /// Seconds between blocks: 150 on Litecoin, the playground's own (it mines on a timer).
  async fn block_seconds(&self, ni: &Ni) -> u32 {
    if ni.network() != Network::Playground {
      return 150;
    }
    if let Some(seconds) = self.state.lock().expect("not poisoned").cache.block_seconds {
      return seconds;
    }
    let seconds = match &ni.chain().playground {
      Some(playground) => playground
        .settings()
        .await
        .ok()
        .and_then(|s| s.block_interval)
        .map_or(150, |s| s as u32),
      None => 150,
    };
    self.state.lock().expect("not poisoned").cache.block_seconds = Some(seconds);
    seconds
  }

  pub async fn status(&self) -> Result<ChainStatus> {
    let ni = self.ni();
    let endpoints = ni.endpoints().clone();
    let auth = self.rpc_login(ni.network());
    let mut checks = Vec::new();
    for (role, url) in [
      ("ord", &endpoints.ord),
      ("esplora", &endpoints.esplora),
      ("rpc", &endpoints.rpc),
      ("indexer", &endpoints.indexer),
      ("faucet", &endpoints.faucet),
    ] {
      if let Some(url) = url {
        checks.push(self.probe(role, url, auth.clone()));
      }
    }
    let endpoints = futures::future::join_all(checks).await;
    let tip = ni.chain().tip().await.ok();
    let indexed = endpoints
      .iter()
      .filter(|e| e.role == "ord" || e.role == "indexer")
      .filter_map(|e| e.height)
      .min();
    let height = tip.unwrap_or(0);
    let tip_at = match (tip, self.state.lock().expect("not poisoned").tip.clone()) {
      (Some(tip), Some((seen, at))) if seen == tip => Some(at),
      _ => None,
    };
    let tip_at = match (tip_at, tip) {
      (Some(at), _) => at,
      (None, Some(tip)) => self
        .block_time(&ni, tip)
        .await
        .unwrap_or_else(|| self.now()),
      (None, None) => self.now(),
    };
    let in_flight = ni
      .operations()
      .map(|ops| ops.iter().filter(|o| in_flight(o.state)).count())
      .unwrap_or(0);
    Ok(ChainStatus {
      network: ni.network().as_str().into(),
      height,
      indexed_height: indexed.unwrap_or(height),
      tip_at,
      block_seconds: self.block_seconds(&ni).await,
      sync: match (tip, indexed) {
        (None, _) => "offline",
        (Some(tip), Some(indexed)) if indexed < tip => "syncing",
        _ => "synced",
      },
      endpoints,
      in_flight,
      fees: self.fee_estimates(&ni).await,
      version: env!("CARGO_PKG_VERSION").into(),
      tip_address: ni.tip_address(),
    })
  }

  /// The node's login for a network, from the environment (never from a file the app writes).
  fn rpc_login(&self, network: Network) -> Option<(String, String)> {
    let store = ni_core::store::FsStore::new(&self.home);
    ni_core::config::Config::load(&store, |name| (self.env)(name), Some(network))
      .ok()?
      .rpc_auth?
      .login()
      .ok()
  }

  /// One server, asked for its height.
  async fn probe(&self, role: &str, url: &str, login: Option<(String, String)>) -> EndpointStatus {
    let started = Instant::now();
    let http = self.http.clone();
    let height = match role {
      "ord" => Ord::new(url, http).blockheight().await,
      "esplora" => Esplora::new(url, http).tip_height().await.map(Some),
      "rpc" => Rpc::new(url, login, http).get_block_count().await.map(Some),
      "indexer" => NiApi::new(url, http)
        .status()
        .await
        .map(|s| s.and_then(|s| s["height"].as_u64()).map(|h| h as u32)),
      "faucet" => Playground::new(url, http)
        .settings()
        .await
        .map(|s| s.height),
      _ => Err(ni_core::Error::Invalid(format!(
        "Unknown server role \"{role}\""
      ))),
    };
    let latency = started.elapsed().as_millis() as u64;
    match height {
      Ok(height) => EndpointStatus {
        role: role.into(),
        url: url.into(),
        ok: true,
        height,
        latency_ms: Some(latency),
        error: None,
      },
      Err(err) => EndpointStatus {
        role: role.into(),
        url: url.into(),
        ok: false,
        height: None,
        latency_ms: None,
        error: Some(err.to_string()),
      },
    }
  }

  pub async fn check_endpoint(&self, req: CheckEndpointRequest) -> Result<EndpointStatus> {
    if !["ord", "esplora", "rpc", "indexer", "faucet"].contains(&req.role.as_str()) {
      return Err(AppError::invalid(format!(
        "Unknown server role \"{}\"",
        req.role
      )));
    }
    let url = match ni_core::network::check_url(&req.role, &req.url) {
      Ok(url) => url,
      Err(err) => {
        return Ok(EndpointStatus {
          role: req.role,
          url: req.url,
          ok: false,
          height: None,
          latency_ms: None,
          error: Some(err.to_string()),
        });
      }
    };
    let login = self.rpc_login(self.network_in_use());
    Ok(self.probe(&req.role, &url, login).await)
  }

  pub async fn search(&self, req: SearchRequest) -> Result<Vec<SearchResult>> {
    let query = req.query.trim().to_lowercase();
    let limit = req.limit.unwrap_or(20);
    if query.is_empty() {
      return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let has = |text: &str| text.to_lowercase().contains(&query);
    if let Ok(names) = self.names().await {
      for name in names.iter().filter(|n| has(&n.name)) {
        out.push(SearchResult {
          kind: "name",
          id: name.name.clone(),
          title: name.name.clone(),
          detail: format!("Your name · {}", name.state),
        });
      }
    }
    if let Ok(sites) = self.site_entries() {
      for site in sites.iter().filter(|s| has(&s.title)) {
        out.push(SearchResult {
          kind: "site",
          id: site.id.clone(),
          title: site.title.clone(),
          detail: site.path.display().to_string(),
        });
      }
    }
    let ni = self.ni();
    if let Ok(ops) = ni.operations() {
      for op in ops.iter().rev().filter(|o| {
        o.id.starts_with(&query)
          || o.txids.iter().any(|t| t.starts_with(&query))
          || o.name.as_deref().is_some_and(has)
      }) {
        out.push(SearchResult {
          kind: "operation",
          id: op.id.clone(),
          title: crate::activity::title(op),
          detail: format!("{:?}", op.state).to_lowercase(),
        });
      }
    }
    if ni_protocol::is_inscription_id(&query) {
      out.push(SearchResult {
        kind: "inscription",
        id: query.clone(),
        title: query.clone(),
        detail: "An inscription".into(),
      });
    } else if query.len() == 64 && query.bytes().all(|b| b.is_ascii_hexdigit()) {
      out.push(SearchResult {
        kind: "txid",
        id: query.clone(),
        title: query.clone(),
        detail: "A transaction".into(),
      });
    } else if ni_core::address::is_address(&query, ni.network()) {
      out.push(SearchResult {
        kind: "address",
        id: query.clone(),
        title: query.clone(),
        detail: "An address".into(),
      });
    } else if let Some(name) = ni_protocol::normalize_name(&query)
      && !out.iter().any(|r| r.kind == "name" && r.id == name)
      && let Ok(lookup) = self
        .lookup_name(crate::shapes::NameRequest { name: name.clone() })
        .await
    {
      out.push(SearchResult {
        kind: "name",
        id: name.clone(),
        title: name,
        detail: lookup.state.into(),
      });
    }
    out.truncate(limit);
    Ok(out)
  }
}
