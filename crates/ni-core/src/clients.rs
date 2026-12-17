// Small clients for the servers a wallet talks to, as ni-wallet has them: ord's JSON API and /content (ours, or any
// Litecoin ord gateway), a mempool-style (esplora) API to send with, Litecoin Core's JSON-RPC, a mirror's /ni/api,
// the playground's faucet, and a netview's JSON (netview.rs). Not found is None, not an error: "spent" or "not indexed
// yet" is an answer the caller handles. Errors name the server, never a login.

use {
  crate::{
    error::{Error, Result},
    http::{Http, Request, Response},
  },
  ni_protocol::Op,
  serde::{Deserialize, Serialize, de::DeserializeOwned},
  serde_json::{Value, json},
  std::{
    io::Read,
    sync::{
      Arc,
      atomic::{AtomicU64, Ordering},
    },
  },
};

pub(crate) fn encode(segment: &str) -> String {
  segment
    .bytes()
    .map(|b| match b {
      b'A'..=b'Z'
      | b'a'..=b'z'
      | b'0'..=b'9'
      | b'-'
      | b'_'
      | b'.'
      | b'!'
      | b'~'
      | b'*'
      | b'\''
      | b'('
      | b')' => (b as char).to_string(),
      _ => format!("%{b:02X}"),
    })
    .collect()
}

fn base(url: &str) -> String {
  url.trim_end_matches('/').into()
}

fn parse<T: DeserializeOwned>(url: &str, response: &Response) -> Result<T> {
  serde_json::from_slice(&response.body).map_err(|err| Error::BadReply {
    url: url.into(),
    reason: format!("not the JSON expected ({err})"),
  })
}

fn http_error(url: &str, response: &Response) -> Error {
  Error::Http {
    url: url.into(),
    status: response.status,
    body: response.text(),
  }
}

/// A GET for JSON: None on 404.
async fn get_json<T: DeserializeOwned>(http: &dyn Http, url: String) -> Result<Option<T>> {
  let response = http
    .send(Request::get(&url).header("Accept", "application/json"))
    .await?;
  match response.status {
    404 => Ok(None),
    _ if response.ok() => parse(&url, &response).map(Some),
    _ => Err(http_error(&url, &response)),
  }
}

/// A GET for text: None on 404.
async fn get_text(http: &dyn Http, url: String) -> Result<Option<String>> {
  let response = http.send(Request::get(&url)).await?;
  match response.status {
    404 => Ok(None),
    _ if response.ok() => Ok(Some(response.text().trim().into())),
    _ => Err(http_error(&url, &response)),
  }
}

// --- ord ---

/// An output, as ord's /output and /outputs describe it.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct OrdOutput {
  pub address: Option<String>,
  #[serde(default)]
  pub confirmations: u32,
  pub indexed: bool,
  #[serde(default)]
  pub inscriptions: Option<Vec<String>>,
  pub outpoint: String,
  #[serde(default)]
  pub runes: Option<serde_json::Map<String, Value>>,
  /// the script it pays to, as hex
  #[serde(default)]
  pub script_pubkey: Option<String>,
  pub spent: bool,
  pub value: u64,
}

impl OrdOutput {
  /// No inscriptions and no runes: money. An index with runes says `"runes": {}` for none; one without them says
  /// null, which is not knowing, and a coin whose runes aren't known is never money (spending it could burn them).
  /// Inscriptions likewise: ord says null when it has no inscription index, and a coin that may hold one is never
  /// money either (spending it as a fee would give the inscription to a miner).
  pub fn is_cardinal(&self) -> bool {
    self.inscriptions.as_ref().is_some_and(Vec::is_empty)
      && self.runes.as_ref().is_some_and(|r| r.is_empty())
  }
}

/// A rune's mint terms, as ord has them. Amounts are numbers as ord sent them (they can pass 64 bits).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RuneTerms {
  #[serde(default)]
  pub amount: Option<serde_json::Number>,
  #[serde(default)]
  pub cap: Option<serde_json::Number>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RuneEntry {
  pub spaced_rune: String,
  #[serde(default)]
  pub symbol: Option<char>,
  #[serde(default)]
  pub divisibility: u8,
  #[serde(default)]
  pub mints: Option<serde_json::Number>,
  #[serde(default)]
  pub terms: Option<RuneTerms>,
  /// the transaction that etched it
  #[serde(default)]
  pub etching: Option<String>,
}

/// GET /rune/<rune>: ord's entry for a rune, its id (`<block>:<tx>`), and whether a mint in the next block counts
/// (its terms are open and its cap isn't reached).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RuneInfo {
  pub id: String,
  pub mintable: bool,
  pub entry: RuneEntry,
}

/// One rune of ord's /runes list: its id (`<block>:<tx>`) and its entry, amounts in its smallest unit.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RunesPage {
  pub entries: Vec<(String, RuneListing)>,
  #[serde(default)]
  pub more: bool,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RuneListing {
  pub block: u64,
  #[serde(default)]
  pub burned: u128,
  #[serde(default)]
  pub divisibility: u8,
  pub etching: String,
  #[serde(default)]
  pub mints: u128,
  pub number: u64,
  #[serde(default)]
  pub premine: u128,
  pub spaced_rune: String,
  #[serde(default)]
  pub symbol: Option<char>,
  #[serde(default)]
  pub terms: Option<RuneListingTerms>,
  pub timestamp: u64,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RuneListingTerms {
  #[serde(default)]
  pub amount: Option<u128>,
  #[serde(default)]
  pub cap: Option<u128>,
}

/// What an address holds of one rune: its name, the amount as ord writes it (divisibility applied), its symbol.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RuneHeld {
  pub rune: String,
  pub amount: String,
  pub symbol: Option<char>,
}

/// An LTC-20 token, as the mirror counts them (/ni/api/ltc20, the way ord20-indexer does): amounts as exact decimal
/// text, `lim` 0 for no limit per mint.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ltc20Token {
  pub tick: String,
  /// its deploy inscription
  pub id: String,
  pub number: i64,
  pub height: u32,
  pub time: u64,
  pub max: String,
  pub lim: String,
  pub dec: u8,
  pub minted: String,
  pub holders: i64,
  pub transfers: u64,
  pub mints: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ltc20Page {
  pub tokens: Vec<Ltc20Token>,
  #[serde(default)]
  pub more: bool,
}

/// What an address holds of one LTC-20 token: available to send, and written into transfers not yet sent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ltc20Held {
  pub tick: String,
  pub available: String,
  pub transferable: String,
  pub total: String,
}

/// An LTC-20 transfer inscribed and not sent yet, as the mirror keeps it (/ni/api/ltc20-transfer/<txid:vout>): what it
/// carries and from whom, on the output it was made on. The first spend of that output sends it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Ltc20Waiting {
  /// `txid:vout`, the transfer inscription's genesis output
  pub outpoint: String,
  pub inscription: String,
  pub number: i64,
  pub tick: String,
  pub amount: String,
  pub sender: String,
}

/// An inscription, as ord's /inscription describes it.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct OrdInscription {
  pub id: String,
  pub address: Option<String>,
  /// `<txid>:<vout>:<offset>`
  pub satpoint: String,
  pub value: Option<u64>,
  pub height: u32,
  pub number: i64,
  /// when its block was made, seconds since 1970
  #[serde(default)]
  pub timestamp: Option<u64>,
  #[serde(default)]
  pub content_type: Option<String>,
  #[serde(default)]
  pub parents: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Child {
  pub id: String,
  pub height: u32,
}

/// One page of an inscription's children, oldest first (100 a page).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct ChildPage {
  pub children: Vec<Child>,
  pub more: bool,
}

/// A block as ord's /r/blockinfo describes it: its header, and its node's getblockstats (fee rates in lit/vB, fees and
/// the subsidy in litoshis). Its total_size and total_weight leave out the coinbase, so they are not the block's.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct BlockInfo {
  pub hash: String,
  pub height: u32,
  #[serde(default)]
  pub previous_block: Option<String>,
  pub timestamp: u64,
  #[serde(default)]
  pub median_time: Option<u64>,
  pub transaction_count: u64,
  pub min_fee_rate: u64,
  pub max_fee_rate: u64,
  pub average_fee_rate: u64,
  /// the 10th, 25th, 50th, 75th and 90th percentiles
  pub feerate_percentiles: Vec<u64>,
  pub total_fee: u64,
  pub subsidy: u64,
}

/// One page of a block's inscription ids (100 a page).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct InscriptionPage {
  pub ids: Vec<String>,
  pub more: bool,
}

/// An inscription's content as ord served it.
#[derive(Clone, Debug, PartialEq)]
pub struct Content {
  pub content_type: Option<String>,
  /// the Content-Encoding it came with (br or gzip, when the inscription has one)
  pub encoding: Option<String>,
  pub raw: Vec<u8>,
}

impl Content {
  /// The bytes as a browser shows them (br and gzip decoded): what a site's files are compared by.
  pub fn bytes(&self) -> Result<Vec<u8>> {
    let mut out = Vec::new();
    let bad = |err: std::io::Error| Error::invalid(format!("content that doesn't decode: {err}"));
    match self.encoding.as_deref() {
      None | Some("identity") => return Ok(self.raw.clone()),
      Some("br") => {
        brotli::Decompressor::new(self.raw.as_slice(), 4096)
          .read_to_end(&mut out)
          .map_err(bad)?;
      }
      Some("gzip") => {
        flate2::read::GzDecoder::new(self.raw.as_slice())
          .read_to_end(&mut out)
          .map_err(bad)?;
      }
      Some(other) => return Err(Error::invalid(format!("content encoded as {other}"))),
    }
    Ok(out)
  }

  /// The NI op it carries, decoded as strictly as ni-protocol says, so it is an op here only when it is one for
  /// every indexer.
  pub fn op(&self) -> Option<Op> {
    ni_protocol::inscription_op(
      &self.raw,
      self.content_type.as_deref()?,
      self.encoding.as_deref().map(str::as_bytes),
      false,
    )
  }
}

/// ord's JSON API and /content. Listing an address's outputs needs `--index-addresses`; cardinal outputs need
/// `--index-runes` too.
#[derive(Clone)]
pub struct Ord {
  base: String,
  http: Arc<dyn Http>,
}

impl Ord {
  pub fn new(url: &str, http: Arc<dyn Http>) -> Self {
    Self {
      base: base(url),
      http,
    }
  }

  pub fn base(&self) -> &str {
    &self.base
  }

  /// Server status: height, index flags.
  pub async fn status(&self) -> Result<Option<Value>> {
    get_json(&*self.http, format!("{}/status", self.base)).await
  }

  /// The index's block height (None before the first block).
  pub async fn blockheight(&self) -> Result<Option<u32>> {
    let url = format!("{}/blockheight", self.base);
    match get_text(&*self.http, url.clone()).await? {
      None => Ok(None),
      Some(text) => text.parse().map(Some).map_err(|_| Error::BadReply {
        url,
        reason: format!("\"{text}\" is not a height"),
      }),
    }
  }

  /// An address's outputs; `kind` is any, cardinal, inscribed or runic.
  pub async fn outputs(&self, address: &str, kind: &str) -> Result<Option<Vec<OrdOutput>>> {
    let url = format!(
      "{}/outputs/{}?type={}",
      self.base,
      encode(address),
      encode(kind)
    );
    get_json(&*self.http, url).await
  }

  /// One output, `<txid>:<vout>`.
  pub async fn output(&self, outpoint: &str) -> Result<Option<OrdOutput>> {
    // the colon as it is, not %3A: the rune server's route (infra/README.md) takes only <txid>:<vout>
    let (txid, vout) = outpoint.split_once(':').unwrap_or((outpoint, ""));
    let url = format!("{}/output/{}:{}", self.base, encode(txid), encode(vout));
    get_json(&*self.http, url).await
  }

  /// A rune by its name (with or without spacers) or id.
  pub async fn rune(&self, rune: &str) -> Result<Option<RuneInfo>> {
    get_json(&*self.http, format!("{}/rune/{}", self.base, encode(rune))).await
  }

  /// Every rune etched, fifty a page, the newest first (ord's /runes/<page>, from 0). An ord without a rune index
  /// lists none.
  pub async fn runes(&self, page: u32) -> Result<Option<RunesPage>> {
    get_json(&*self.http, format!("{}/runes/{page}", self.base)).await
  }

  /// What an address holds of each rune, as ord's /address/<address> says; None when ord has no rune index (it
  /// says `null`), so nobody can say.
  pub async fn address_runes(&self, address: &str) -> Result<Option<Vec<RuneHeld>>> {
    #[derive(Deserialize)]
    struct Address {
      #[serde(default)]
      runes_balances: Option<Vec<(String, String, Option<char>)>>,
    }
    let held: Option<Address> = get_json(
      &*self.http,
      format!("{}/address/{}", self.base, encode(address)),
    )
    .await?;
    Ok(held.and_then(|held| held.runes_balances).map(|balances| {
      balances
        .into_iter()
        .map(|(rune, amount, symbol)| RuneHeld {
          rune,
          amount,
          symbol,
        })
        .collect()
    }))
  }

  pub async fn inscription(&self, id: &str) -> Result<Option<OrdInscription>> {
    get_json(
      &*self.http,
      format!("{}/inscription/{}", self.base, encode(id)),
    )
    .await
  }

  /// An inscription that only the mirror's `--proxy` knows: another chain's (Bitcoin's on our mirrors, PROTOCOL.md's
  /// `set`), as the recursive endpoint describes it (ord's own page isn't proxied). For looking at only: it is never
  /// a coin of this chain, so nothing that spends or checks the wallet's coins asks this.
  pub async fn inscription_elsewhere(&self, id: &str) -> Result<Option<OrdInscription>> {
    get_json(
      &*self.http,
      format!("{}/r/inscription/{}", self.base, encode(id)),
    )
    .await
  }

  /// An inscription as the recursive endpoint describes it (/r/inscription/<id>), every gateway's: its delegate, which
  /// POST /inscriptions doesn't say, among the rest.
  pub async fn recursive(&self, id: &str) -> Result<Option<Value>> {
    get_json(
      &*self.http,
      format!("{}/r/inscription/{}", self.base, encode(id)),
    )
    .await
  }

  /// One page of children with their heights (/r/children/<id>/inscriptions/<page>).
  /// An inscription's JSON as ord sends it (an id or a number), for the explorer lookups.
  pub async fn inscription_json(&self, id: &str) -> Result<Option<Value>> {
    get_json(
      &*self.http,
      format!("{}/inscription/{}", self.base, encode(id)),
    )
    .await
  }

  pub async fn children(&self, id: &str, page: u32) -> Result<ChildPage> {
    let url = format!(
      "{}/r/children/{}/inscriptions/{page}",
      self.base,
      encode(id)
    );
    get_json(&*self.http, url.clone())
      .await?
      .ok_or_else(|| Error::BadReply {
        url,
        reason: "no children page".into(),
      })
  }

  /// The hash of the block at `height` on ord's chain; None when ord hasn't read that far.
  pub async fn block_hash(&self, height: u32) -> Result<Option<String>> {
    get_json(&*self.http, format!("{}/r/blockhash/{height}", self.base)).await
  }

  /// A block by height or hash; None when ord doesn't have it.
  pub async fn block_info(&self, block: &str) -> Result<Option<BlockInfo>> {
    get_json(
      &*self.http,
      format!("{}/r/blockinfo/{}", self.base, encode(block)),
    )
    .await
  }

  /// One page of the inscriptions made in the block at `height`, oldest first.
  pub async fn block_inscriptions(
    &self,
    height: u32,
    page: u32,
  ) -> Result<Option<InscriptionPage>> {
    get_json(
      &*self.http,
      format!("{}/inscriptions/block/{height}/{page}", self.base),
    )
    .await
  }

  /// Up to 100 inscriptions at once, in the order asked, as /inscription describes each (POST /inscriptions).
  pub async fn inscriptions(&self, ids: &[String]) -> Result<Vec<Value>> {
    let url = format!("{}/inscriptions", self.base);
    let body = serde_json::to_vec(ids).expect("JSON");
    let response = self
      .http
      .send(Request::post(&url, "application/json", body).header("Accept", "application/json"))
      .await?;
    if !response.ok() {
      return Err(http_error(&url, &response));
    }
    parse(&url, &response)
  }

  /// Raw content, or None when there is no such inscription. It asks for br and gzip as they are, so an op is
  /// decoded by ni-protocol's rules and not by the HTTP stack's.
  pub async fn content(&self, id: &str) -> Result<Option<Content>> {
    let url = format!("{}/content/{}", self.base, encode(id));
    let response = self
      .http
      .send(Request::get(&url).header("Accept-Encoding", "br, gzip"))
      .await?;
    if response.status == 404 {
      return Ok(None);
    }
    if !response.ok() {
      return Err(http_error(&url, &response));
    }
    Ok(Some(Content {
      content_type: response.header("content-type").map(Into::into),
      encoding: response.header("content-encoding").map(Into::into),
      raw: response.body,
    }))
  }

  /// A GET of ord's recursive endpoints (/r/…) as it answered, for pages that ask for them.
  pub async fn raw(&self, path_and_query: &str) -> Result<(u16, Option<String>, Vec<u8>)> {
    raw_get(&*self.http, &format!("{}{path_and_query}", self.base)).await
  }
}

// --- esplora ---

/// A transaction's place: in a block, or not yet.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct TxStatus {
  pub confirmed: bool,
  #[serde(default)]
  pub block_height: Option<u32>,
}

/// An unspent output as an esplora lists it at an address. It knows nothing of inscriptions or runes.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct AddressUtxo {
  pub txid: String,
  pub vout: u32,
  pub value: u64,
}

/// A mempool-style API (our electrs on mainnet, litecoinspace.org/api, the playground's /api): it stands in for a
/// node to send with. It has no testmempoolaccept: its node checks a transaction when it is sent.
#[derive(Clone)]
pub struct Esplora {
  base: String,
  http: Arc<dyn Http>,
}

impl Esplora {
  pub fn new(url: &str, http: Arc<dyn Http>) -> Self {
    Self {
      base: base(url),
      http,
    }
  }

  pub fn base(&self) -> &str {
    &self.base
  }

  /// Sends a signed transaction; its txid.
  pub async fn broadcast(&self, hex: &str) -> Result<String> {
    let url = format!("{}/tx", self.base);
    let response = self
      .http
      .send(Request::post(&url, "text/plain", hex.as_bytes().to_vec()))
      .await?;
    let text = response.text().trim().to_string();
    if !response.ok() {
      return Err(Error::Rejected {
        what: "transaction".into(),
        reason: text.chars().take(200).collect(),
      });
    }
    Ok(text)
  }

  /// An address's unspent outputs, the mempool's included; none for an address it has never seen.
  pub async fn utxos(&self, address: &str) -> Result<Vec<AddressUtxo>> {
    Ok(
      get_json(
        &*self.http,
        format!("{}/address/{}/utxo", self.base, encode(address)),
      )
      .await?
      .unwrap_or_default(),
    )
  }

  /// A transaction's status; None for one it doesn't know.
  pub async fn tx_status(&self, txid: &str) -> Result<Option<TxStatus>> {
    let url = format!("{}/tx/{}", self.base, encode(txid));
    let status: Option<TxStatus> = get_json(&*self.http, format!("{url}/status")).await?;
    if !matches!(&status, Some(s) if !s.confirmed) {
      return Ok(status);
    }
    // Some electrs servers also answer "confirmed: false" for a nonexistent txid.
    // A batch may skip broadcasting a signed step only if the transaction actually exists.
    #[derive(Deserialize)]
    struct Seen {
      txid: String,
      status: TxStatus,
    }
    let Some(tx) = get_json::<Seen>(&*self.http, url.clone()).await? else {
      return Ok(None);
    };
    if tx.txid != txid || (tx.status.confirmed && tx.status.block_height.is_none()) {
      return Err(Error::BadReply {
        url,
        reason: "invalid transaction or height".into(),
      });
    }
    Ok(Some(tx.status))
  }

  pub async fn tip_height(&self) -> Result<u32> {
    let url = format!("{}/blocks/tip/height", self.base);
    let text = get_text(&*self.http, url.clone())
      .await?
      .ok_or_else(|| Error::BadReply {
        url: url.clone(),
        reason: "not found".into(),
      })?;
    text.parse().map_err(|_| Error::BadReply {
      url,
      reason: format!("\"{text}\" is not a height"),
    })
  }

  /// The fee estimate to plan with, in litoshis/vB: a mempool API's half-hour fee (litecoinspace.org's), else a bare
  /// esplora's estimate for 6 blocks (`/fee-estimates`, which electrs asks of its node, as `Chain::fee_rate` asks one
  /// directly; our mainnet coin server's), else None.
  pub async fn fee_rate(&self) -> Result<Option<f64>> {
    if let Some(fees) = self.recommended().await? {
      return Ok(fees["halfHourFee"].as_f64());
    }
    let estimates: Option<Value> =
      get_json(&*self.http, format!("{}/fee-estimates", self.base)).await?;
    Ok(estimates.and_then(|estimates| estimates["6"].as_f64()))
  }

  /// Its fee recommendations in litoshis/vB: fastestFee, halfHourFee, hourFee, economyFee, minimumFee.
  pub async fn recommended(&self) -> Result<Option<Value>> {
    get_json(&*self.http, format!("{}/v1/fees/recommended", self.base)).await
  }

  /// The mempool: count, vsize, total_fee (litoshis) and fee_histogram; None for an API without it.
  pub async fn mempool(&self) -> Result<Option<Value>> {
    get_json(&*self.http, format!("{}/mempool", self.base)).await
  }

  /// Ten blocks, newest first, from `height` down (from the tip without one): id, height, previousblockhash,
  /// timestamp, mediantime, tx_count, size, weight. None for an API without it.
  pub async fn blocks(&self, height: Option<u32>) -> Result<Option<Vec<Value>>> {
    let from = height.map(|h| format!("/{h}")).unwrap_or_default();
    get_json(&*self.http, format!("{}/blocks{from}", self.base)).await
  }
}

// --- Litecoin Core ---

/// testmempoolaccept's verdict on one transaction.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Verdict {
  pub allowed: bool,
  #[serde(default, rename = "reject-reason")]
  pub reject_reason: Option<String>,
  #[serde(default)]
  pub vsize: Option<u64>,
}

/// gettxout: an unspent output (spends in the mempool count).
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct TxOutInfo {
  pub confirmations: u32,
  #[serde(default)]
  pub coinbase: bool,
}

pub(crate) fn base64(bytes: &[u8]) -> String {
  const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let mut out = String::new();
  for chunk in bytes.chunks(3) {
    let n = chunk.iter().fold(0u32, |n, b| n << 8 | u32::from(*b)) << (8 * (3 - chunk.len()));
    for i in 0..4 {
      if i <= chunk.len() {
        out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
      } else {
        out.push('=');
      }
    }
  }
  out
}

/// Litecoin Core's JSON-RPC (0.21). Its testmempoolaccept takes one transaction per call, so a commit and the reveal
/// that spends it can't be tested together: test the commit, send it, then test the reveal.
#[derive(Clone)]
pub struct Rpc {
  url: String,
  http: Arc<dyn Http>,
  authorization: Option<String>,
  next: Arc<AtomicU64>,
}

impl Rpc {
  pub fn new(url: &str, login: Option<(String, String)>, http: Arc<dyn Http>) -> Self {
    Self {
      url: base(url),
      http,
      authorization: login.map(|(user, password)| {
        format!("Basic {}", base64(format!("{user}:{password}").as_bytes()))
      }),
      next: Arc::new(AtomicU64::new(0)),
    }
  }

  pub fn url(&self) -> &str {
    &self.url
  }

  pub async fn call<T: DeserializeOwned>(&self, method: &str, params: Value) -> Result<T> {
    let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
    let body = json!({ "jsonrpc": "1.0", "id": id, "method": method, "params": params });
    let mut request = Request::post(
      &self.url,
      "application/json",
      serde_json::to_vec(&body).expect("JSON"),
    );
    if let Some(authorization) = &self.authorization {
      request = request.header("Authorization", authorization);
    }
    let response = self.http.send(request).await?;
    // Core answers RPC errors with HTTP 500 and a JSON body, so read the body before judging the status
    let Ok(reply) = serde_json::from_slice::<Value>(&response.body) else {
      return Err(Error::Rpc {
        method: method.into(),
        code: i64::from(response.status),
        message: format!(
          "HTTP {}{}",
          response.status,
          if response.status == 401 {
            " (check NI_RPC_USER and NI_RPC_PASS)"
          } else {
            ""
          }
        ),
      });
    };
    if !reply["error"].is_null() {
      return Err(Error::Rpc {
        method: method.into(),
        code: reply["error"]["code"].as_i64().unwrap_or_default(),
        message: reply["error"]["message"]
          .as_str()
          .unwrap_or("unknown error")
          .into(),
      });
    }
    if !response.ok() {
      return Err(http_error(&self.url, &response));
    }
    serde_json::from_value(reply["result"].clone()).map_err(|err| Error::BadReply {
      url: self.url.clone(),
      reason: format!("{method}: {err}"),
    })
  }

  pub async fn get_block_count(&self) -> Result<u32> {
    self.call("getblockcount", json!([])).await
  }

  /// estimatesmartfee in litoshis/vB (feerate is LTC/kvB: 0.00001 LTC/kvB = 1 litoshi/vB).
  pub async fn estimate_smart_fee(&self, blocks: u32) -> Result<Option<f64>> {
    let reply = self
      .call::<Value>("estimatesmartfee", json!([blocks]))
      .await?;
    Ok(
      reply["feerate"]
        .as_f64()
        .map(|rate| (rate * 1e5 * 1000.0).round() / 1000.0),
    )
  }

  pub async fn test_mempool_accept(&self, hex: &str) -> Result<Verdict> {
    let mut verdicts = self
      .call::<Vec<Verdict>>("testmempoolaccept", json!([[hex]]))
      .await?;
    verdicts.pop().ok_or_else(|| Error::BadReply {
      url: self.url.clone(),
      reason: "testmempoolaccept: no verdict".into(),
    })
  }

  pub async fn send_raw_transaction(&self, hex: &str) -> Result<String> {
    self.call("sendrawtransaction", json!([hex])).await
  }

  /// An unspent output; None when it is spent (in the mempool too) or unknown.
  pub async fn get_tx_out(&self, txid: &str, vout: u32) -> Result<Option<TxOutInfo>> {
    self.call("gettxout", json!([txid, vout, true])).await
  }

  /// A transaction's confirmations (0 in the mempool), None when the node doesn't know it (needs txindex).
  pub async fn confirmations(&self, txid: &str) -> Result<Option<u32>> {
    match self
      .call::<Value>("getrawtransaction", json!([txid, true]))
      .await
    {
      Ok(tx) => Ok(Some(tx["confirmations"].as_u64().unwrap_or(0) as u32)),
      // -5: no such mempool or blockchain transaction
      Err(Error::Rpc { code: -5, .. }) => Ok(None),
      Err(err) => Err(err),
    }
  }

  /// Mines blocks to an address (regtest).
  pub async fn generate_to_address(&self, blocks: u32, address: &str) -> Result<Vec<String>> {
    self
      .call("generatetoaddress", json!([blocks, address]))
      .await
  }
}

// --- a mirror's /ni/api ---

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct NameRegistration {
  pub id: String,
  #[serde(default)]
  pub owner: Option<String>,
  #[serde(default)]
  pub height: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct NameSet {
  pub id: String,
  pub site: String,
  #[serde(default)]
  pub records: Option<serde_json::Map<String, Value>>,
}

/// GET /ni/api/name/<name>: the registration (the name's first inscription) and its newest set.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct NameInfo {
  pub name: String,
  pub registration: NameRegistration,
  #[serde(default)]
  pub set: Option<NameSet>,
}

/// A guestbook's rules: its owner's newest `guestbook` op (`id`), or the defaults when there is none.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GuestbookRules {
  #[serde(default)]
  pub id: Option<String>,
  /// anyone, names or nobody
  pub signers: String,
  /// signs' ids, and names whose every sign is hidden
  #[serde(default)]
  pub hide: Vec<String>,
}

impl Default for GuestbookRules {
  fn default() -> Self {
    Self {
      id: None,
      signers: "anyone".into(),
      hide: Vec::new(),
    }
  }
}

/// A guestbook entry: a valid `sign` its rules let through.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GuestbookEntry {
  pub id: String,
  pub height: u32,
  /// its block's timestamp, Unix seconds
  #[serde(default)]
  pub time: Option<u64>,
  /// the signer's name when the sign proves it; None: anonymous
  #[serde(default)]
  pub name: Option<String>,
  pub message: String,
}

/// GET /ni/api/guestbook/<name or root>: a site's guestbook as its owner's rules leave it, newest first (PROTOCOL.md,
/// Resolution).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Guestbook {
  /// the site's root
  pub site: String,
  /// the name asked for; None when asked by root
  #[serde(default)]
  pub name: Option<String>,
  #[serde(default)]
  pub rules: GuestbookRules,
  pub entries: Vec<GuestbookEntry>,
  /// the entries the rules let through, and those they leave out
  #[serde(default)]
  pub count: u64,
  #[serde(default)]
  pub hidden: u64,
  /// there are older entries: ask again with `before` the last one's id
  #[serde(default)]
  pub more: bool,
}

/// GET /ni/api/site/<root>[?v=n|?h=height]: a site's versions in blocks, oldest first, and the one a pin selects.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteInfo {
  pub root: String,
  /// who holds the root
  #[serde(default)]
  pub owner: Option<String>,
  /// the names pointing at it
  #[serde(default)]
  pub names: Vec<String>,
  pub versions: Vec<SiteVersionBrief>,
  #[serde(default)]
  pub version: Option<SiteVersionInfo>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteVersionBrief {
  /// the commit's id
  pub id: String,
  pub number: u64,
  pub height: u32,
  #[serde(default)]
  pub message: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteVersionInfo {
  pub id: String,
  pub number: u64,
  pub height: u32,
  #[serde(default)]
  pub message: Option<String>,
  #[serde(default)]
  pub parent: Option<String>,
  /// the webrings this version lists
  #[serde(default)]
  pub rings: Vec<String>,
  /// path → inscription id, absolute
  pub tree: std::collections::BTreeMap<String, String>,
}

/// GET /ni/api/ring/<id or number>: a webring's newest title, every member as its newest list has it and whether it
/// lists the ring back (`sites`), and the sites asking to join. Its `members` (the sites in the ring, both listing
/// each other) aren't read: `sites` says the same, and a mirror from before them sent the list there.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RingInfo {
  pub id: String,
  /// its inscription's number: `ring:<number>` is where the browser shows it
  #[serde(default)]
  pub number: Option<i64>,
  #[serde(default)]
  pub height: Option<u32>,
  #[serde(default)]
  pub owner: Option<String>,
  pub title: String,
  #[serde(default)]
  pub sites: Vec<RingMember>,
  /// sites whose newest version lists the ring, which doesn't list them: requests to join, for its owner to add
  #[serde(default)]
  pub asking: Vec<RingAsking>,
}

impl RingInfo {
  /// Read an older mirror's one-way joins as members only for a verified directory child.
  pub fn include_joins(&mut self) {
    let mut roots = std::collections::HashSet::new();
    self
      .sites
      .retain(|s| s.listed && s.site.as_ref().is_some_and(|id| roots.insert(id.clone())));
    for a in self.asking.drain(..) {
      if ni_protocol::is_inscription_id(&a.site) && roots.insert(a.site.clone()) {
        self.sites.push(RingMember {
          member: a.name.unwrap_or_else(|| a.site.clone()),
          site: Some(a.site),
          listed: true,
        });
      }
    }
  }
}

#[derive(Clone, Debug, PartialEq, Deserialize, serde::Serialize)]
pub struct RingMember {
  /// as the ring lists it: a name or a site's root
  pub member: String,
  #[serde(default)]
  pub site: Option<String>,
  /// its site's newest version lists the ring: it is in the ring
  #[serde(default)]
  pub listed: bool,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RingAsking {
  /// the site's root
  pub site: String,
  /// a name pointing at it
  #[serde(default)]
  pub name: Option<String>,
  #[serde(default)]
  pub title: Option<String>,
  /// the height of the version from which on it lists the ring
  #[serde(default)]
  pub since: Option<u32>,
}

/// One webring of GET /ni/api/rings.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RingBrief {
  pub id: String,
  #[serde(default)]
  pub number: Option<i64>,
  #[serde(default)]
  pub height: Option<u32>,
  pub title: String,
  /// how many sites it lists
  #[serde(default)]
  pub members: usize,
  /// the height of its newest member list
  #[serde(default)]
  pub updated: Option<u32>,
}

/// GET /ni/api/site/<root>/rings: the webrings a site's newest version lists, and its neighbors in those it is in.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteRings {
  pub site: String,
  pub rings: Vec<SiteRing>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteRing {
  pub id: String,
  #[serde(default)]
  pub number: Option<i64>,
  pub title: String,
  #[serde(default)]
  pub members: usize,
  /// both list each other
  #[serde(default)]
  pub member: bool,
  #[serde(default)]
  pub prev: Option<String>,
  #[serde(default)]
  pub next: Option<String>,
}

/// One line of GET /ni/api/new: a new site, a site's next version, or a webring made or changed.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum FeedItem {
  Site(FeedVersion),
  Version(FeedVersion),
  Ring(FeedRing),
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct FeedVersion {
  pub id: String,
  pub height: u32,
  /// the block's timestamp, Unix seconds
  pub time: u64,
  pub site: String,
  pub version: u64,
  #[serde(default)]
  pub message: Option<String>,
  /// the names pointing at the site
  #[serde(default)]
  pub names: Vec<String>,
  #[serde(default)]
  pub title: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct FeedRing {
  pub id: String,
  pub height: u32,
  pub time: u64,
  pub ring: String,
  #[serde(default)]
  pub update: bool,
  pub title: String,
  #[serde(default)]
  pub members: usize,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Feed {
  pub items: Vec<FeedItem>,
  #[serde(default)]
  pub more: bool,
}

/// One file of GET /ni/api/files: an inscription with a body of its own, as the mirror shelves it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FileEntry {
  pub id: String,
  pub number: i64,
  pub height: u32,
  /// the block's timestamp, Unix seconds
  pub time: u64,
  /// its content type as the mirror keeps it: no parameters, lowercase (`op` for a protocol's message)
  #[serde(rename = "type")]
  pub media: String,
  /// what the type is for, as the mirror sorts it: image, code, font, audio, video, model, document, archive,
  /// program, text, data, op or other
  pub kind: String,
  /// its body as inscribed
  pub bytes: u64,
}

/// A name, as the mirror lists them (/ni/api/names): the name, its registration, and when.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NameEntry {
  pub name: String,
  pub id: String,
  pub number: i64,
  pub height: u32,
  pub time: u64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NamePage {
  pub names: Vec<NameEntry>,
  #[serde(default)]
  pub more: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FilePage {
  pub files: Vec<FileEntry>,
  #[serde(default)]
  pub more: bool,
}

/// How many files there are of a type.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FileType {
  #[serde(rename = "type")]
  pub media: String,
  pub count: u64,
}

/// One kind of GET /ni/api/files/types: how many files it has, and the fullest of its types.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FileShelf {
  pub kind: String,
  pub count: u64,
  pub types: Vec<FileType>,
}

/// GET /ni/api/random: a site with a version and a name.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RandomSite {
  pub site: String,
  pub name: String,
  #[serde(default)]
  pub names: Vec<String>,
  #[serde(default)]
  pub version: u64,
  #[serde(default)]
  pub height: u32,
}

/// GET /ni/api/search: names by prefix then substring, then sites by their title, the words of their description and
/// their keywords (PROTOCOL.md, Search), then ring titles.
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct SearchHits {
  #[serde(default)]
  pub names: Vec<NameHit>,
  #[serde(default)]
  pub sites: Vec<SiteHit>,
  #[serde(default)]
  pub rings: Vec<RingHit>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct NameHit {
  pub name: String,
  #[serde(default)]
  pub site: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct SiteHit {
  pub site: String,
  #[serde(default)]
  pub names: Vec<String>,
  /// its front page's <title>; None for a site found by its description that has none
  #[serde(default)]
  pub title: Option<String>,
  #[serde(default)]
  pub description: Option<String>,
  #[serde(default)]
  pub version: u64,
  /// what holds the words: title, description or keywords
  #[serde(default, rename = "match")]
  pub matched: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct RingHit {
  pub id: String,
  #[serde(default)]
  pub number: Option<i64>,
  pub title: String,
  #[serde(default)]
  pub members: usize,
}

/// GET /ni/api/owner/<address>: what an address holds (the mirror needs ord's address index).
#[derive(Clone, Debug, Default, PartialEq, Deserialize)]
pub struct OwnerInfo {
  pub address: String,
  #[serde(default)]
  pub names: Vec<OwnedName>,
  #[serde(default)]
  pub sites: Vec<String>,
  #[serde(default)]
  pub rings: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct OwnedName {
  pub name: String,
  #[serde(default)]
  pub id: Option<String>,
}

/// A mirror's NI API: our ord fork, or ni-indexer next to any ord.
#[derive(Clone)]
pub struct NiApi {
  base: String,
  http: Arc<dyn Http>,
}

impl NiApi {
  pub fn new(url: &str, http: Arc<dyn Http>) -> Self {
    Self {
      base: base(url),
      http,
    }
  }

  pub fn base(&self) -> &str {
    &self.base
  }

  pub async fn status(&self) -> Result<Option<Value>> {
    get_json(&*self.http, format!("{}/ni/api/status", self.base)).await
  }

  pub async fn name(&self, name: &str) -> Result<Option<NameInfo>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/name/{}", self.base, encode(name)),
    )
    .await
  }

  /// The same answer as the mirror sent it, fields it may add included (`noshi name show` prints it whole).
  pub async fn name_json(&self, name: &str) -> Result<Option<Value>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/name/{}", self.base, encode(name)),
    )
    .await
  }

  /// A site with its versions; `pin` is `?v=<n>` or `?h=<height>`, or empty for HEAD.
  pub async fn site(&self, root: &str, pin: &str) -> Result<Option<Value>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/site/{}{pin}", self.base, encode(root)),
    )
    .await
  }

  pub async fn ring(&self, id: &str) -> Result<Option<Value>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/ring/{}", self.base, encode(id)),
    )
    .await
  }

  pub async fn owner(&self, address: &str) -> Result<Option<Value>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/owner/{}", self.base, encode(address)),
    )
    .await
  }

  /// A site's guestbook, by a name pointing at it or its root id: `limit` entries (the mirror's 100 when None),
  /// older than the sign `before` when given. None when the mirror knows no such site, or lists no guestbooks.
  pub async fn guestbook(
    &self,
    site: &str,
    limit: Option<u32>,
    before: Option<&str>,
  ) -> Result<Option<Guestbook>> {
    let query = limit
      .map(|limit| format!("limit={limit}"))
      .into_iter()
      .chain(before.map(|before| format!("before={}", encode(before))))
      .collect::<Vec<_>>();
    let query = if query.is_empty() {
      String::new()
    } else {
      format!("?{}", query.join("&"))
    };
    get_json(
      &*self.http,
      format!("{}/ni/api/guestbook/{}{query}", self.base, encode(site)),
    )
    .await
  }

  // What a browser asks (packages/indexer/README.md, API). A mirror from before these answers 404: None.

  /// A site and its versions, typed; `pin` as for site().
  pub async fn site_info(&self, root: &str, pin: &str) -> Result<Option<SiteInfo>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/site/{}{pin}", self.base, encode(root)),
    )
    .await
  }

  pub async fn ring_info(&self, id: &str) -> Result<Option<RingInfo>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/ring/{}", self.base, encode(id)),
    )
    .await
  }

  pub async fn owner_info(&self, address: &str) -> Result<Option<OwnerInfo>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/owner/{}", self.base, encode(address)),
    )
    .await
  }

  /// What's new, newest first: `before` an item's id or a height.
  pub async fn feed(&self, before: Option<&str>, limit: Option<u32>) -> Result<Option<Feed>> {
    let query = [
      limit.map(|limit| format!("limit={limit}")),
      before.map(|before| format!("before={}", encode(before))),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join("&");
    let query = if query.is_empty() {
      String::new()
    } else {
      format!("?{query}")
    };
    get_json(&*self.http, format!("{}/ni/api/new{query}", self.base)).await
  }

  /// The network's files, newest first: all of them, or `of` a kind (`image`) or a type (`image/gif`); `before` a
  /// file's id.
  pub async fn files(
    &self,
    of: Option<&str>,
    before: Option<&str>,
    limit: u32,
  ) -> Result<Option<FilePage>> {
    let query = [
      Some(format!("limit={limit}")),
      of.map(|of| format!("type={}", encode(of))),
      before.map(|before| format!("before={}", encode(before))),
    ]
    .into_iter()
    .flatten()
    .collect::<Vec<_>>()
    .join("&");
    get_json(&*self.http, format!("{}/ni/api/files?{query}", self.base)).await
  }

  /// The network's names, newest first: `before` a registration's id.
  pub async fn names(&self, before: Option<&str>, limit: u32) -> Result<Option<NamePage>> {
    let mut query = format!("limit={limit}");
    if let Some(before) = before {
      query.push_str(&format!("&before={}", encode(before)));
    }
    get_json(&*self.http, format!("{}/ni/api/names?{query}", self.base)).await
  }

  /// LTC-20 tokens, the newest deploy first, older than the tick `before`; None from a mirror that doesn't count them.
  pub async fn ltc20_tokens(&self, before: Option<&str>, limit: u32) -> Result<Option<Ltc20Page>> {
    let mut query = format!("limit={limit}");
    if let Some(before) = before {
      query.push_str(&format!("&before={}", encode(before)));
    }
    get_json(&*self.http, format!("{}/ni/api/ltc20?{query}", self.base)).await
  }

  /// One LTC-20 token by its tick (any case); None when nobody deployed it, or from a mirror that doesn't count them
  /// (ltc20_tokens tells the two apart).
  pub async fn ltc20_token(&self, tick: &str) -> Result<Option<Ltc20Token>> {
    let token: Option<Option<Ltc20Token>> = get_json(
      &*self.http,
      format!(
        "{}/ni/api/ltc20/{}",
        self.base,
        encode(&tick.to_lowercase())
      ),
    )
    .await?;
    Ok(token.flatten())
  }

  /// What an address holds of each LTC-20 token; None from a mirror that doesn't count them.
  pub async fn ltc20_balances(&self, address: &str) -> Result<Option<Vec<Ltc20Held>>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/ltc20-balances/{}", self.base, encode(address)),
    )
    .await
  }

  /// The LTC-20 transfer waiting on an output (`txid:vout`, checked by the caller); None when none waits there, or
  /// from a mirror that doesn't count LTC-20 (ltc20_tokens tells the two apart).
  pub async fn ltc20_transfer(&self, outpoint: &str) -> Result<Option<Ltc20Waiting>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/ltc20-transfer/{outpoint}", self.base),
    )
    .await
  }

  /// The LTC-20 transfers inscribed at an address and not sent yet, as the mirror counts them (at most `limit`, 1 to
  /// 1,000); None from a mirror that doesn't count LTC-20.
  pub async fn ltc20_transfers(
    &self,
    address: &str,
    limit: u32,
  ) -> Result<Option<Vec<Ltc20Waiting>>> {
    get_json(
      &*self.http,
      format!(
        "{}/ni/api/ltc20-transfers/{}?limit={}",
        self.base,
        encode(address),
        limit.clamp(1, 1000)
      ),
    )
    .await
  }

  /// How many files there are of each type that has any.
  pub async fn file_types(&self) -> Result<Option<Vec<FileShelf>>> {
    #[derive(Deserialize)]
    struct Shelves {
      kinds: Vec<FileShelf>,
    }
    Ok(
      get_json::<Shelves>(&*self.http, format!("{}/ni/api/files/types", self.base))
        .await?
        .map(|shelves| shelves.kinds),
    )
  }

  /// Every webring, newest first: page after page (the mirror's are 1,000 at most), up to 10,000.
  pub async fn rings(&self) -> Result<Option<Vec<RingBrief>>> {
    #[derive(Deserialize)]
    struct Rings {
      rings: Vec<RingBrief>,
      #[serde(default)]
      more: bool,
    }
    let mut out = Vec::<RingBrief>::new();
    loop {
      let before = out
        .last()
        .map(|r| format!("&before={}", encode(&r.id)))
        .unwrap_or_default();
      let url = format!("{}/ni/api/rings?limit=1000{before}", self.base);
      let Some(page) = get_json::<Rings>(&*self.http, url).await? else {
        return Ok((!out.is_empty()).then_some(out));
      };
      let done = !page.more || page.rings.is_empty() || out.len() >= 10_000;
      out.extend(page.rings);
      if done {
        return Ok(Some(out));
      }
    }
  }

  pub async fn site_rings(&self, root: &str) -> Result<Option<SiteRings>> {
    get_json(
      &*self.http,
      format!("{}/ni/api/site/{}/rings", self.base, encode(root)),
    )
    .await
  }

  /// A random site with a version and a name, none of `not` (names or roots); None when there is none.
  pub async fn random(&self, not: &[String]) -> Result<Option<RandomSite>> {
    let not = not.iter().map(|n| encode(n)).collect::<Vec<_>>().join(",");
    let query = if not.is_empty() {
      String::new()
    } else {
      format!("?not={not}")
    };
    get_json(&*self.http, format!("{}/ni/api/random{query}", self.base)).await
  }

  pub async fn search(&self, q: &str, limit: Option<u32>) -> Result<Option<SearchHits>> {
    let limit = limit.map(|l| format!("&limit={l}")).unwrap_or_default();
    get_json(
      &*self.http,
      format!("{}/ni/api/search?q={}{limit}", self.base, encode(q)),
    )
    .await
  }

  /// Any GET under the mirror's /ni/api/ or ord's /r/ as it answered, for pages that ask for it themselves (a site's
  /// guestbook): the status, the content type and the body.
  pub async fn raw(&self, path_and_query: &str) -> Result<(u16, Option<String>, Vec<u8>)> {
    raw_get(&*self.http, &format!("{}{path_and_query}", self.base)).await
  }
}

/// A GET as it came back: the status, the content type and the body.
pub(crate) async fn raw_get(http: &dyn Http, url: &str) -> Result<(u16, Option<String>, Vec<u8>)> {
  let response = http.send(Request::get(url)).await?;
  let content_type = response.header("content-type").map(String::from);
  Ok((response.status, content_type, response.body))
}

// --- netview ---

/// A netview's JSON API ("Litecoin, live", packages/netview): `/api` where it runs on its own, `/api/network` where the
/// playground mounts it. netview.rs reads it.
#[derive(Clone)]
pub struct Netview {
  base: String,
  http: Arc<dyn Http>,
}

impl Netview {
  pub fn new(url: &str, http: Arc<dyn Http>) -> Self {
    Self {
      base: base(url),
      http,
    }
  }

  pub fn base(&self) -> &str {
    &self.base
  }

  /// One of its answers (`node`, `mempool`, `blocks?count=8`, `index`); None on 404, where there is no netview.
  pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<Option<T>> {
    get_json(&*self.http, format!("{}/{path}", self.base)).await
  }
}

// --- the price ---

/// About what one LTC costs in US dollars, from a public price source (CoinGecko's simple price), or None when it
/// doesn't answer: a figure is shown or left out, never guessed. Asked as `ni-build`, with nothing about the wallet.
pub async fn ltc_usd(http: &dyn Http) -> Option<f64> {
  let url = "https://api.coingecko.com/api/v3/simple/price?ids=litecoin&vs_currencies=usd";
  let request = Request::get(url)
    .header("Accept", "application/json")
    .header("User-Agent", "ni-build");
  let response = http.send(request).await.ok().filter(Response::ok)?;
  serde_json::from_slice::<Value>(&response.body).ok()?["litecoin"]["usd"]
    .as_f64()
    .filter(|usd| usd.is_finite() && *usd > 0.0)
}

// --- the playground ---

#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct FaucetSettings {
  pub address: String,
  pub amount: u64,
  pub cooldown: u64,
}

/// GET <api>/playground.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaygroundSettings {
  pub network: String,
  #[serde(default)]
  pub height: Option<u32>,
  pub faucet: FaucetSettings,
  /// the inscription whose children are this chain's featured neighborhoods: the playground's chain is made anew
  /// when it is reseeded, so only its own API knows the id
  #[serde(default)]
  pub directory: Option<String>,
  #[serde(default)]
  pub block_interval: Option<u64>,
}

/// Play coins from the faucet.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct Drip {
  pub txid: String,
  pub address: String,
  pub amount: u64,
}

/// The public playground's API: its settings and the faucet (packages/playground).
#[derive(Clone)]
pub struct Playground {
  base: String,
  http: Arc<dyn Http>,
}

impl Playground {
  pub fn new(url: &str, http: Arc<dyn Http>) -> Self {
    Self {
      base: base(url),
      http,
    }
  }

  pub async fn settings(&self) -> Result<PlaygroundSettings> {
    let url = format!("{}/playground", self.base);
    get_json(&*self.http, url.clone())
      .await?
      .ok_or_else(|| Error::BadReply {
        url,
        reason: "not a playground".into(),
      })
  }

  /// Asks the faucet for play coins (once per address, and per visitor, an hour).
  pub async fn drip(&self, address: &str) -> Result<Drip> {
    let url = format!("{}/faucet", self.base);
    let body = serde_json::to_vec(&json!({ "address": address })).expect("JSON");
    let response = self
      .http
      .send(Request::post(&url, "application/json", body))
      .await?;
    if response.ok() {
      return parse(&url, &response);
    }
    let said = serde_json::from_slice::<Value>(&response.body)
      .ok()
      .and_then(|v| v["error"].as_str().map(String::from))
      .unwrap_or_else(|| format!("HTTP {}", response.status));
    Err(match (response.status, response.header("retry-after")) {
      (429, Some(seconds)) => Error::Invalid(format!(
        "The faucet says: {said} (try again in {seconds} seconds)"
      )),
      _ => Error::Invalid(format!("The faucet says: {said}")),
    })
  }
}

#[cfg(test)]
mod tests {
  use {super::*, std::collections::HashMap};

  /// GETs answered from a map by URL; anything else is a 404, as electrs answers a path it hasn't got.
  struct Paths(HashMap<String, Value>);

  #[async_trait::async_trait]
  impl Http for Paths {
    async fn send(&self, request: Request) -> Result<Response> {
      Ok(match self.0.get(&request.url) {
        Some(body) => Response {
          status: 200,
          headers: vec![("content-type".into(), "application/json".into())],
          body: serde_json::to_vec(body).unwrap(),
        },
        None => Response {
          status: 404,
          headers: vec![],
          body: b"Invalid path".to_vec(),
        },
      })
    }
  }

  #[tokio::test]
  async fn distinguish_missing_from_mempool_before_resuming_a_batch() {
    let check = |tx: Option<Value>| {
      let mut paths = HashMap::from([(
        "https://coins.test/tx/abc/status".into(),
        json!({"confirmed": false}),
      )]);
      if let Some(value) = tx {
        paths.insert("https://coins.test/tx/abc".into(), value);
      }
      Esplora::new("https://coins.test", Arc::new(Paths(paths)))
    };
    assert!(check(None).tx_status("abc").await.unwrap().is_none());
    let present = check(Some(json!({"txid":"abc","status":{"confirmed":false}})));
    assert!(!present.tx_status("abc").await.unwrap().unwrap().confirmed);
    let mined = check(Some(
      json!({"txid":"abc","status":{"confirmed":true,"block_height":12}}),
    ));
    assert_eq!(
      mined.tx_status("abc").await.unwrap().unwrap().block_height,
      Some(12)
    );
    let wrong = check(Some(json!({"txid":"def","status":{"confirmed":false}})));
    assert!(wrong.tx_status("abc").await.is_err());
  }

  #[tokio::test]
  async fn fee_rate_from_a_mempool_api_or_a_bare_esplora() {
    let esplora = |paths: Vec<(&str, Value)>| {
      let paths = paths
        .into_iter()
        .map(|(path, body)| (format!("https://coins.test/api{path}"), body))
        .collect();
      Esplora::new("https://coins.test/api", Arc::new(Paths(paths)))
    };
    // litecoinspace.org: its half-hour fee, and /fee-estimates isn't asked
    let mempool = esplora(vec![
      (
        "/v1/fees/recommended",
        json!({ "fastestFee": 3, "halfHourFee": 2, "hourFee": 1 }),
      ),
      ("/fee-estimates", json!({ "6": 9.0 })),
    ]);
    assert_eq!(mempool.fee_rate().await.unwrap(), Some(2.0));
    // our electrs: no /v1/fees/recommended, so its node's estimate for 6 blocks
    let electrs = esplora(vec![(
      "/fee-estimates",
      json!({ "1": 4.2, "6": 1.5, "144": 1.0 }),
    )]);
    assert_eq!(electrs.fee_rate().await.unwrap(), Some(1.5));
    // neither: None, and the chain plans at its floor
    assert_eq!(esplora(vec![]).fee_rate().await.unwrap(), None);
    assert_eq!(
      esplora(vec![("/fee-estimates", json!({}))])
        .fee_rate()
        .await
        .unwrap(),
      None
    );
  }

  #[test]
  fn helpers() {
    assert_eq!(base64(b"rt:secret"), "cnQ6c2VjcmV0");
    assert_eq!(base64(b"a"), "YQ==");
    assert_eq!(base64(b"ab"), "YWI=");
    assert_eq!(encode("alice.ltc"), "alice.ltc");
    assert_eq!(encode("a b/c"), "a%20b%2Fc");
    let output = |inscriptions: Option<Vec<String>>, runes: Value| OrdOutput {
      address: None,
      confirmations: 1,
      indexed: true,
      inscriptions,
      outpoint: String::new(),
      runes: runes.as_object().cloned(),
      script_pubkey: None,
      spent: false,
      value: 1,
    };
    assert!(
      !output(None, Value::Null).is_cardinal(),
      "runes not known: not money"
    );
    assert!(
      !output(None, json!({})).is_cardinal(),
      "inscriptions not known: not money"
    );
    assert!(output(Some(vec![]), json!({})).is_cardinal());
    assert!(!output(Some(vec!["x".into()]), json!({})).is_cardinal());
    assert!(!output(None, json!({ "UNCOMMON•GOODS": { "amount": 1 } })).is_cardinal());
  }
}
