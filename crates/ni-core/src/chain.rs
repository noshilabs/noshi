// What the wallet asks of the chain, through whichever servers a network has: ord for coins, inscriptions and
// content; Litecoin Core (RPC) or an esplora API to send with and to see where a transaction is; a mirror's /ni/api
// for names; the playground's faucet; a netview for the network view (netview.rs). A node knows more (spends in the
// mempool, young coinbases), so it is asked first when there is one.

use {
  crate::{
    clients::{Content, Esplora, NameInfo, Netview, NiApi, Ord, OrdOutput, Playground, Rpc},
    config::RpcAuth,
    effect::{Held, Spent, Thing},
    error::{Error, Result},
    http::Http,
    network::{Endpoints, Network},
    site::Version,
    tx::{Location, MAX_FEE_RATE, MIN_FEE_RATE, Utxo},
  },
  bitcoin::{Amount, OutPoint, ScriptBuf, TxOut},
  futures::{StreamExt, stream},
  ni_protocol::{Op, is_inscription_id},
  std::{collections::HashMap, sync::Arc},
};

/// Coinbase outputs can be spent 100 blocks after they are mined.
pub const COINBASE_MATURITY: u32 = 100;
/// How many contents are read at once.
const CONCURRENCY: usize = 8;

/// Where a transaction is.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
  Unknown,
  Mempool,
  Block(u32),
}

/// Where a commit output stands: the block it is in (None in the mempool) and the tip, read at one moment.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CommitStatus {
  pub height: Option<u32>,
  pub tip: u32,
}

/// A coin of the wallet as ord and the node see it.
#[derive(Clone, Debug, PartialEq)]
pub struct Listed {
  pub output: OrdOutput,
  /// a coinbase younger than 100 blocks (only a node can tell)
  pub maturing: bool,
}

pub struct Chain {
  pub network: Network,
  pub ord: Option<Ord>,
  pub rpc: Option<Rpc>,
  pub esplora: Option<Esplora>,
  pub ni: Option<NiApi>,
  pub playground: Option<Playground>,
  pub netview: Option<Netview>,
  /// where single coins' runes are asked, when `ord` has no rune index (Endpoints::runes)
  pub runes: Option<Ord>,
  /// a Bitcoin mirror's ord and /ni/api, for Bitcoin's files (Endpoints::bitcoin): looking only
  pub bitcoin: Option<(Ord, NiApi)>,
  fee_rate: Option<f64>,
}

impl Chain {
  pub fn new(
    network: Network,
    endpoints: &Endpoints,
    rpc_auth: Option<&RpcAuth>,
    http: Arc<dyn Http>,
  ) -> Result<Self> {
    let login = rpc_auth.map(RpcAuth::login).transpose()?;
    Ok(Self {
      network,
      ord: endpoints
        .ord
        .as_deref()
        .map(|url| Ord::new(url, http.clone())),
      rpc: endpoints
        .rpc
        .as_deref()
        .map(|url| Rpc::new(url, login, http.clone())),
      esplora: endpoints
        .esplora
        .as_deref()
        .map(|url| Esplora::new(url, http.clone())),
      ni: endpoints
        .indexer
        .as_deref()
        .map(|url| NiApi::new(url, http.clone())),
      playground: endpoints
        .faucet
        .as_deref()
        .map(|url| Playground::new(url, http.clone())),
      netview: endpoints
        .netview
        .as_deref()
        .map(|url| Netview::new(url, http.clone())),
      runes: endpoints
        .runes
        .as_deref()
        .map(|url| Ord::new(url, http.clone())),
      bitcoin: endpoints
        .bitcoin
        .as_deref()
        .map(|url| (Ord::new(url, http.clone()), NiApi::new(url, http.clone()))),
      fee_rate: endpoints.fee_rate,
    })
  }

  pub fn ord(&self) -> Result<&Ord> {
    self.ord.as_ref().ok_or_else(|| {
      Error::Setup(format!(
        "No ord server for {}: set one (an ord with --index-addresses and --index-runes, like a New Internet mirror)",
        self.network
      ))
    })
  }

  pub fn ni(&self) -> Result<&NiApi> {
    self.ni.as_ref().ok_or_else(|| {
      Error::Setup(format!(
        "No indexer for {}: set one (a mirror's URL, which serves /ni/api)",
        self.network
      ))
    })
  }

  /// The Bitcoin mirror, for Bitcoin's files.
  pub fn bitcoin(&self) -> Result<(&Ord, &NiApi)> {
    self
      .bitcoin
      .as_ref()
      .map(|(ord, api)| (ord, api))
      .ok_or_else(|| {
        Error::Setup(format!(
          "No Bitcoin mirror for {}: set one (our ord fork on Bitcoin, with --index-ni) to list Bitcoin's files",
          self.network
        ))
      })
  }

  fn sender(&self) -> Result<()> {
    if self.rpc.is_none() && self.esplora.is_none() {
      return Err(Error::Setup(format!(
        "Nothing to send with on {}: set rpc (a node) or esplora (a mempool-style API)",
        self.network
      )));
    }
    Ok(())
  }

  /// The fee rate to plan with: the configured one, else the node's estimate for 6 blocks, else the API's half-hour
  /// estimate, else 1; rounded up, 1 to 1,000 litoshis/vB.
  pub async fn fee_rate(&self) -> Result<f64> {
    if let Some(rate) = self.fee_rate {
      return Ok(rate);
    }
    let estimate = self.estimate().await?;
    Ok(
      estimate
        .unwrap_or(1.0)
        .ceil()
        .clamp(MIN_FEE_RATE, MAX_FEE_RATE),
    )
  }

  /// The network's own estimate, whatever rate is configured: the node's for 6 blocks, else the API's half-hour one.
  pub async fn estimate(&self) -> Result<Option<f64>> {
    match (&self.rpc, &self.esplora) {
      (Some(rpc), _) => rpc.estimate_smart_fee(6).await,
      (None, Some(esplora)) => esplora.fee_rate().await,
      (None, None) => Ok(None),
    }
  }

  /// The chain's height.
  pub async fn tip(&self) -> Result<u32> {
    if let Some(rpc) = &self.rpc {
      return rpc.get_block_count().await;
    }
    if let Some(esplora) = &self.esplora {
      return esplora.tip_height().await;
    }
    self
      .ord()?
      .blockheight()
      .await?
      .ok_or_else(|| Error::BadReply {
        url: self.ord().map(|o| o.base().to_string()).unwrap_or_default(),
        reason: "no blocks yet".into(),
      })
  }

  /// An address's outputs of a kind on a gateway without an address index (ordinalslite.com has none): any esplora
  /// lists what is unspent there, and the gateway's /output says what each holds. One the gateway hasn't read yet
  /// is left out, since nobody can say what is in it; and a gateway that can't tell inscriptions or runes is never
  /// taken at its word that an output is money.
  async fn listed_by_esplora(
    &self,
    ord: &Ord,
    address: &str,
    kind: &str,
  ) -> Result<Vec<OrdOutput>> {
    let Some(esplora) = &self.esplora else {
      return Err(Error::Setup(format!(
        "{} lists no outputs for {address}: it needs --index-addresses, or an esplora API to list them with",
        ord.base()
      )));
    };
    let mut outputs = Vec::new();
    for utxo in esplora.utxos(address).await? {
      let Some(output) = ord.output(&format!("{}:{}", utxo.txid, utxo.vout)).await? else {
        continue;
      };
      let (Some(inscriptions), Some(runes)) = (&output.inscriptions, &output.runes) else {
        return Err(Error::Setup(format!(
          "{} can't tell coins from inscribed outputs: it needs an inscription index and --index-runes",
          ord.base()
        )));
      };
      if match kind {
        "cardinal" => inscriptions.is_empty() && runes.is_empty(),
        "inscribed" => !inscriptions.is_empty(),
        "runic" => !runes.is_empty(),
        _ => true,
      } {
        outputs.push(output);
      }
    }
    Ok(outputs)
  }

  /// Every output at `address` (`kind`: any, cardinal, inscribed or runic): ord's own list where it has an address
  /// index, else an esplora's unspent outputs checked one by one against ord (listed_by_esplora). Checked with the
  /// node when there is one: gone in the mempool is left out, and a young coinbase is marked.
  pub async fn listed(&self, address: &str, kind: &str) -> Result<Vec<Listed>> {
    let ord = self.ord()?;
    let outputs = ord.outputs(address, kind).await.map_err(|err| match err {
      Error::Http { status: 400, .. } if kind == "cardinal" => Error::Setup(format!(
        "{} can't tell coins from inscribed outputs: it needs --index-runes",
        ord.base()
      )),
      other => other,
    })?;
    let outputs = match outputs {
      Some(outputs) => outputs,
      None => self.listed_by_esplora(ord, address, kind).await?,
    };
    let mut out = Vec::new();
    for output in outputs {
      if !output.indexed || output.spent || output.address.as_deref() != Some(address) {
        continue;
      }
      let mut maturing = false;
      if let Some(rpc) = &self.rpc {
        let (txid, vout) = split_outpoint(&output.outpoint)?;
        let Some(live) = rpc.get_tx_out(&txid, vout).await? else {
          continue;
        };
        maturing = live.coinbase && live.confirmations < COINBASE_MATURITY;
      }
      out.push(Listed { output, maturing });
    }
    Ok(out)
  }

  /// A coin an app's transaction spends, as the chain has it, for the judge (app.rs, `Context::fact`): its value and
  /// script, the inscriptions on it and where in it each sits, and its runes. None when no index has the coin, or it
  /// is spent: an earlier transaction of the same bundle makes it, or it is no coin the wallet could sign for. An
  /// error when something about it can't be known: the index is behind it, the rune index can't vouch for it, or it
  /// isn't in a block yet (a coin seen only in the mempool can still vanish, and with it what the wallet signed).
  pub async fn fact(&self, outpoint: OutPoint) -> Result<Option<Spent>> {
    let key = outpoint.to_string();
    let Some(output) = self.ord()?.output(&key).await? else {
      return Ok(None);
    };
    if output.spent {
      return Ok(None);
    }
    let unknown = |why: &str| Err(Error::Setup(format!("Can't check the coin {key}: {why}")));
    if !output.indexed {
      return unknown("the index hasn't reached it yet");
    }
    if output.confirmations == 0 {
      return unknown("it isn't in a block yet");
    }
    let script = output
      .script_pubkey
      .as_deref()
      .and_then(|hex| ScriptBuf::from_hex(hex).ok())
      .ok_or_else(|| Error::bug("ord sent no script for a coin"))?;
    // runes from the rune index where the mirror has none; the same coin, or nothing is said of it
    let runes = match &self.runes {
      Some(index) => match index.output(&key).await? {
        Some(checked) if checked.indexed && !checked.spent && checked.value == output.value => {
          checked.runes
        }
        _ => return unknown("the rune index can't vouch for it"),
      },
      None => output.runes.clone(),
    };
    let Some(runes) = runes else {
      return unknown("which runes it holds isn't known");
    };
    let mut things = Vec::new();
    for id in output.inscriptions.iter().flatten() {
      let inscription = self
        .ord()?
        .inscription(id)
        .await?
        .ok_or_else(|| Error::bug("ord lists an inscription it can't show"))?;
      let offset = inscription
        .satpoint
        .strip_prefix(&format!("{key}:"))
        .and_then(|offset| offset.parse().ok());
      let Some(offset) = offset else {
        return unknown("an inscription on it is somewhere else by now");
      };
      things.push(Thing {
        id: id.clone(),
        offset,
      });
    }
    let mut held = Vec::new();
    for (rune, pile) in runes {
      let amount = pile["amount"]
        .as_u64()
        .map(u128::from)
        .or_else(|| {
          pile["amount"]
            .as_str()
            .and_then(|amount| amount.parse().ok())
        })
        .or_else(|| {
          pile["amount"]
            .as_f64()
            .filter(|a| a.fract() == 0.0 && *a >= 0.0)
            .map(|a| a as u128)
        });
      let Some(amount) = amount else {
        return unknown("a rune's amount on it can't be read");
      };
      held.push(Held { rune, amount });
    }
    held.sort();
    Ok(Some(Spent {
      outpoint,
      output: TxOut {
        value: Amount::from_sat(output.value),
        script_pubkey: script,
      },
      things,
      runes: held,
    }))
  }

  /// `fact` for each of `outpoints`, each asked once: what noshi gathers before it judges an app's transactions
  /// (app.rs `spends` lists them), so that the judge, which doesn't wait, is handed the chain's answers.
  pub async fn facts(&self, outpoints: &[OutPoint]) -> Result<HashMap<OutPoint, Option<Spent>>> {
    let mut facts = HashMap::new();
    for outpoint in outpoints {
      if !facts.contains_key(outpoint) {
        facts.insert(*outpoint, self.fact(*outpoint).await?);
      }
    }
    Ok(facts)
  }

  /// Spendable money at `addresses`: outputs ord lists as cardinal (no inscriptions, no runes), indexed, unspent and
  /// mature. Belt and braces: the cardinal filter is ord's, and checked again here. Where `ord` has no rune index
  /// (mainnet's mirror), each coin is asked of the rune server too, and a coin it can't vouch for isn't counted.
  pub async fn coins(&self, addresses: &[String]) -> Result<Vec<Utxo>> {
    let mut coins = Vec::new();
    for address in addresses {
      for mut listed in self.listed(address, "cardinal").await? {
        if let Some(runes) = &self.runes {
          match runes.output(&listed.output.outpoint).await? {
            Some(checked)
              if checked.indexed && !checked.spent && checked.value == listed.output.value =>
            {
              listed.output.runes = checked.runes;
              // what either index knows is on it: a rune server without inscriptions (null) takes nothing away
              if let Some(more) = checked.inscriptions {
                let held = listed.output.inscriptions.get_or_insert_with(Vec::new);
                for id in more {
                  if !held.contains(&id) {
                    held.push(id);
                  }
                }
              }
            }
            _ => continue,
          }
        }
        if listed.maturing || !listed.output.is_cardinal() {
          continue;
        }
        let (txid, vout) = split_outpoint(&listed.output.outpoint)?;
        coins.push(Utxo {
          txid: txid
            .parse()
            .map_err(|_| Error::bug("ord sent a bad txid"))?,
          vout,
          value: listed.output.value,
          address: address.clone(),
        });
      }
    }
    Ok(coins)
  }

  /// Sends a signed transaction: with a node, testmempoolaccept first; else through the esplora API.
  pub async fn broadcast(&self, hex: &str, what: &str) -> Result<String> {
    self.sender()?;
    if let Some(rpc) = &self.rpc {
      let verdict = rpc.test_mempool_accept(hex).await?;
      if !verdict.allowed {
        return Err(Error::Rejected {
          what: what.into(),
          reason: verdict.reject_reason.unwrap_or_else(|| "unknown".into()),
        });
      }
      return rpc.send_raw_transaction(hex).await;
    }
    let esplora = self.esplora.as_ref().expect("checked by sender");
    esplora.broadcast(hex).await.map_err(|err| match err {
      Error::Rejected { reason, .. } => Error::Rejected {
        what: what.into(),
        reason,
      },
      other => other,
    })
  }

  /// Where a transaction is. A node without -txindex only knows its mempool, so the others are asked after it.
  pub async fn place(&self, txid: &str) -> Result<Place> {
    if let Some(rpc) = &self.rpc {
      loop {
        let tip = rpc.get_block_count().await?;
        let confirmations = rpc.confirmations(txid).await?;
        // confirmations count from the tip of that moment: read again if a block came in between
        if rpc.get_block_count().await? != tip {
          continue;
        }
        match confirmations {
          None => break,
          Some(0) => return Ok(Place::Mempool),
          Some(n) => return Ok(Place::Block(tip + 1 - n)),
        }
      }
    }
    if let Some(esplora) = &self.esplora {
      return Ok(match esplora.tx_status(txid).await? {
        None => Place::Unknown,
        Some(status) => match (status.confirmed, status.block_height) {
          (true, Some(height)) => Place::Block(height),
          _ => Place::Mempool,
        },
      });
    }
    // ord only knows mined transactions, through their outputs
    let Some(ord) = &self.ord else {
      return Ok(Place::Unknown);
    };
    match ord.output(&format!("{txid}:0")).await? {
      Some(output) if output.confirmations > 0 => {
        Ok(Place::Block(self.tip().await? + 1 - output.confirmations))
      }
      _ => Ok(Place::Unknown),
    }
  }

  /// commitStatus: where a commit output stands, or None when it is gone (never sent, dropped, or already spent). An
  /// esplora API only knows transactions, so there it asks ord whether the output is spent.
  pub async fn commit_status(&self, txid: &str, vout: u32) -> Result<Option<CommitStatus>> {
    if let Some(rpc) = &self.rpc {
      loop {
        let tip = rpc.get_block_count().await?;
        let Some(out) = rpc.get_tx_out(txid, vout).await? else {
          return Ok(None);
        };
        if rpc.get_block_count().await? == tip {
          return Ok(Some(CommitStatus {
            height: (out.confirmations > 0).then(|| tip + 1 - out.confirmations),
            tip,
          }));
        }
      }
    }
    let height = match self.place(txid).await? {
      Place::Unknown => return Ok(None),
      Place::Mempool => None,
      Place::Block(height) => Some(height),
    };
    if height.is_some()
      && let Some(ord) = &self.ord
      && ord
        .output(&format!("{txid}:{vout}"))
        .await?
        .is_some_and(|output| output.spent)
    {
      return Ok(None);
    }
    Ok(Some(CommitStatus {
      height,
      tip: self.tip().await?,
    }))
  }

  /// Whether an output can still be spent. A node counts spends in its mempool; ord only mined ones, and None when
  /// it doesn't know the output.
  pub async fn unspent(&self, outpoint: &str) -> Result<Option<bool>> {
    let (txid, vout) = split_outpoint(outpoint)?;
    if let Some(rpc) = &self.rpc {
      return Ok(Some(rpc.get_tx_out(&txid, vout).await?.is_some()));
    }
    Ok(
      self
        .ord()?
        .output(outpoint)
        .await?
        .map(|output| !output.spent),
    )
  }

  /// Where an inscription is now: its output and its sat in it.
  pub async fn locate(&self, id: &str) -> Result<Location> {
    if !is_inscription_id(id) {
      return Err(Error::invalid(format!("{id} is not an inscription id")));
    }
    let ord = self.ord()?;
    let info = ord.inscription(id).await?.ok_or_else(|| {
      Error::invalid(format!(
        "{id} is not on {} yet (not mined, or not indexed yet)",
        ord.base()
      ))
    })?;
    let mut parts = info.satpoint.split(':');
    let (Some(txid), Some(vout), Some(offset)) = (parts.next(), parts.next(), parts.next()) else {
      return Err(Error::BadReply {
        url: ord.base().into(),
        reason: format!("satpoint {}", info.satpoint),
      });
    };
    let (Some(address), Some(value)) = (info.address, info.value) else {
      return Err(Error::invalid(format!("{id} is not in a spendable output")));
    };
    Ok(Location {
      txid: txid
        .parse()
        .map_err(|_| Error::bug("ord sent a bad txid"))?,
      vout: vout
        .parse()
        .map_err(|_| Error::bug("ord sent a bad vout"))?,
      offset: offset
        .parse()
        .map_err(|_| Error::bug("ord sent a bad offset"))?,
      value,
      address,
    })
  }

  /// An inscription's content; an error when ord has none (a missing child would renumber every later version).
  pub async fn content(&self, id: &str) -> Result<Content> {
    let ord = self.ord()?;
    ord
      .content(id)
      .await?
      .ok_or_else(|| Error::invalid(format!("{id} has no content on {}", ord.base())))
  }

  /// The op an inscription carries, if it is a valid one.
  pub async fn op(&self, id: &str) -> Result<Option<Op>> {
    Ok(self.content(id).await?.op())
  }

  async fn version_of(&self, id: &str, height: u32) -> Result<Option<Version>> {
    Ok(match self.op(id).await? {
      Some(op @ Op::Commit { .. }) => Some(Version {
        id: id.into(),
        height,
        number: None,
        op,
      }),
      _ => None,
    })
  }

  /// HEAD, the newest valid commit among a root's children, with few requests (ni-protocol's fetchVersion): the last
  /// children page is found by doubling then bisecting, and children are read newest first until a commit.
  pub async fn head(&self, root: &str) -> Result<Option<Version>> {
    let ord = self.ord()?;
    let first = ord.children(root, 0).await?;
    let (mut n, mut page) = (0, first);
    if page.more {
      // past the last page: more is false and children empty
      let mut low = 0;
      let mut high = None;
      let mut probe = 1;
      let mut found = None;
      while high.is_none() {
        let candidate = ord.children(root, probe).await?;
        if !candidate.more && !candidate.children.is_empty() {
          found = Some((probe, candidate));
          break;
        }
        if candidate.more {
          low = probe;
          page = candidate;
        } else {
          high = Some(probe);
        }
        probe *= 2;
      }
      if found.is_none() {
        let mut high = high.expect("set when the loop ends without a page");
        while high - low > 1 {
          let middle = (low + high) / 2;
          let candidate = ord.children(root, middle).await?;
          if !candidate.more && !candidate.children.is_empty() {
            found = Some((middle, candidate));
            break;
          }
          if candidate.more {
            low = middle;
            page = candidate;
          } else {
            high = middle;
          }
        }
      }
      // without a last page found, children were added between requests: `low` is still a full page of them
      (n, page) = found.unwrap_or((low, page));
    }
    loop {
      for child in page.children.iter().rev() {
        if let Some(version) = self.version_of(&child.id, child.height).await? {
          return Ok(Some(version));
        }
      }
      if n == 0 {
        return Ok(None);
      }
      n -= 1;
      page = ord.children(root, n).await?;
    }
  }

  /// Every version of a site, numbered from 1 (ni-protocol's fetchVersions).
  pub async fn versions(&self, root: &str) -> Result<Vec<Version>> {
    let ord = self.ord()?;
    let mut children = Vec::new();
    for page in 0.. {
      let next = ord.children(root, page).await?;
      children.extend(next.children);
      if !next.more {
        break;
      }
    }
    let read = stream::iter(children)
      .map(|child| async move { self.version_of(&child.id, child.height).await })
      .buffered(CONCURRENCY)
      .collect::<Vec<_>>()
      .await;
    let mut versions = Vec::new();
    for version in read {
      if let Some(mut version) = version? {
        version.number = Some(versions.len() as u64 + 1);
        versions.push(version);
      }
    }
    Ok(versions)
  }

  /// The bytes of many inscriptions (decoded, as a browser shows them), CONCURRENCY at a time.
  pub async fn contents(&self, ids: &[String]) -> Result<Vec<Content>> {
    // owned ids: a closure that takes a reference makes the future not Send for every lifetime, which async
    // callers (the app's commands, agents' tools) need
    stream::iter(ids.to_vec())
      .map(|id| async move { self.content(&id).await })
      .buffered(CONCURRENCY)
      .collect::<Vec<_>>()
      .await
      .into_iter()
      .collect()
  }

  /// A name as the mirror resolves it; None when it is not registered.
  pub async fn name(&self, name: &str) -> Result<Option<NameInfo>> {
    self.ni()?.name(name).await
  }
}

/// `<txid>:<vout>`.
pub fn split_outpoint(outpoint: &str) -> Result<(String, u32)> {
  let bad = || Error::invalid(format!("\"{outpoint}\" is not an outpoint (<txid>:<vout>)"));
  let (txid, vout) = outpoint.split_once(':').ok_or_else(bad)?;
  if txid.len() != 64 || !txid.bytes().all(|b| b.is_ascii_hexdigit()) {
    return Err(bad());
  }
  Ok((txid.to_ascii_lowercase(), vout.parse().map_err(|_| bad())?))
}
