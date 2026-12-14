// The Market from the wallet's side: a client of its public HTTP API, and plans to buy a thing, put one up for sale
// and stop a sale that go through confirm, the agents' allowances and approvals like every other spend. The Market's
// own server is private; this knows only what it answers.
//
//   GET  /api/market                           { chain, network, rate, most, cosigner }
//   GET  /api/things?kind=&collection=&sort=   { things }: what is for sale, the cheapest first (sort=new: newest)
//   GET  /api/thing?id=                        one thing, with what it sold for
//   GET  /api/holdings?address=a,b             { things, lots, ltc20 } at up to eight addresses
//   POST /api/quote/buy   { id, purse }                  { psbts, intent, price, network, total, seller, market }
//   POST /api/buy         { id, psbts }                  { txid }
//   POST /api/quote/sell  { id, price, seller }          { psbts, intent, price, payout, market, rate }
//   POST /api/sell        { id, price, seller, psbts }
//   POST /api/quote/stop  { id }                         { terms, listing, boxed, address }
//   POST /api/stop        { id, request }                { stopped }
//   POST /api/ltc20/quote/list   { outpoint, price, seller }                  { psbts, intent, price, payout, market, rate }
//   POST /api/ltc20/list         { outpoint, price, seller, psbts }           { listed, listing }
//   POST /api/ltc20/quote/buy    { tick, spend, want, outpoints, purse }      { psbts, intent, listings, price, network, total, amount }
//   POST /api/ltc20/buy          { outpoints, psbts }                         { txid }
//   POST /api/ltc20/quote/cancel { outpoint }                                 { psbts, intent, fee, tick, amount }
//   POST /api/ltc20/cancel       { outpoint, psbts }                          { txid }
//   POST /api/quote/sell-lot     { outpoint, price, seller }                  { psbts, intent, price, payout, market, rate }
//   POST /api/sell-lot           { outpoint, price, seller, psbts }           { listed, listing }
//   POST /api/quote/swap         { rune, spend, want, lots, purse }           { psbts, intent, lots, price, network, total, amount }
//   POST /api/swap               { lots, psbts }                              { txid }
//
// PSBTs go both ways in base64, a stop request in hex. A refusal is { error } with a 4xx; 502, 503 and 504 are a
// Market that isn't answering.
//
// Nothing the Market says is taken on its word. A purchase is judged (app.rs) against what the person asked: the
// thing they named, found through the wallet's own index, for the price they gave and a network fee the judge holds
// to MOST_FEE, with nothing else of the wallet's leaving. A sale is judged against their price less the Market's own
// published rate, to the Market's own published co-signer. Confirm signs only what was judged, after judging it again
// against the chain as it is then (asks.rs, app_sign), and only then hands it to the Market. The Market's network fee
// is its own: a market plan takes no fee rate, postage, destination or tip.
//
// LTC-20 trades as UniSat and Magic Eden trade BRC-20. A transfer inscribed (`noshi ltc20 transfer`) is listed by the
// seller's signature alone over its coin and the payout, SIGHASH_SINGLE|ANYONECANPAY (plan_market_list sees a transfer
// waiting and lists it so; moving one into a sale box would send its tokens there). A listing ends only when its coin
// is spent: plan_market_stop sends the transfer back to its own address, a transaction with a fee, which the plan
// says. A purchase takes up to 20 listings in one transaction (plan_market_sweep), each checked against the index
// (asks.rs, ltc20_refusal) and landing on the output that comes to the wallet.
//
// Runes trade as lots, as Magic Eden trades them: a lot is one coin of the wallet's holding one rune and nothing else,
// named by its outpoint and sold whole, co-signed as a thing is (plan_market_list sees the outpoint). A swap buys up
// to 20 lots of one rune in one purchase, the cheapest first or the lots named (plan_market_swap); the judge follows
// the runes by the runestone and refuses a purchase that brings any other amount than the one planned.
//
// A thing that waits in its sale box after a purchase that died (asks.rs, boxed_coins) comes home by
// plan_market_home: a spend of the box by the wallet's key alone, or the way back it signed, when the Market is gone.
//
// Where the Market is: NI_MARKET, or the network's `market` key in config.json; unset, nothing talks to a Market. Its
// origin (scheme://host[:port]) is the app its sales are kept under in apps.json, as noshi's frame keeps them, so a
// sale put up from either can be stopped from the other.

use {
  crate::{
    address::script_for,
    addresses::inscription_address,
    asks::MOST_FEE,
    clients::{Ltc20Waiting, encode},
    config::CONFIG,
    cosign::{Cosigned, place, sign_out},
    error::{Error, Result},
    http::{Request, Response},
    journal::{self, OperationRecord},
    keys::Wallet,
    network::{Network, check_url},
    ni::{Ni, Options, PLAN_LIFETIME_MS, Prepared, not_a_name, shown},
    partial::read,
    plan::{
      Fees, InputKind, Money, OpState, Operation, OutputKind, Plan, PlanKind, PlanTx, TxInput,
      TxOutput, TxRole, format_lit, format_ltc, grouped,
    },
    store::{Store, iso_time, read_json},
  },
  base64::{Engine, engine::general_purpose::STANDARD as BASE64},
  bitcoin::{
    Amount, OutPoint, ScriptBuf, Sequence, Transaction, TxIn, TxOut, Txid, Witness, XOnlyPublicKey,
    absolute::LockTime,
    consensus::encode::{deserialize_hex, serialize_hex},
    hashes::{Hash, sha256},
    transaction::Version,
  },
  ni_protocol::{is_inscription_id, normalize_name},
  serde::Serialize,
  serde_json::{Value, json},
  std::{collections::HashMap, sync::Mutex},
};

/// The most addresses the Market reads holdings at in one ask.
pub const HOLDINGS_ADDRESSES: usize = 8;
/// A key spend's witness, in weight units: the count, and one 64-byte signature with its length.
const KEY_SPEND: usize = 66;
/// A spend of a sale box by its script, in weight units: the count, two signatures (each with a sighash byte at
/// most), the 70-byte multi_a(2) script and the 33-byte control block of a one-leaf tree, each with its length.
const BOX_SPEND: usize = 1 + 2 * 66 + 71 + 34;

/// What a market plan's confirm sends, kept beside the plan (an agent's plan is only the Plan).
#[derive(Clone, Debug)]
pub(crate) struct Pending {
  origin: String,
  /// the thing, by the id the Market was asked about
  id: String,
  /// the look whose sign it is (asks.rs); a stop has none
  ask: Option<String>,
  doing: Doing,
  expires_ms: u64,
}

#[derive(Clone, Debug)]
enum Doing {
  Buy,
  Sell {
    price: u64,
    seller: Value,
  },
  Stop {
    terms: String,
    listing: String,
  },
  /// an LTC-20 transfer listed: its coin, its price and who is paid
  ListLtc20 {
    outpoint: String,
    price: u64,
    seller: Value,
  },
  /// LTC-20 listings bought, by their transfers' coins
  BuyLtc20 {
    outpoints: Vec<String>,
  },
  /// an LTC-20 listing ended by its transfer's coin back to its own address, which the Market sends
  CancelLtc20 {
    outpoint: String,
  },
  /// a lot of runes put up: its coin, its price and who is paid
  SellLot {
    outpoint: String,
    price: u64,
    seller: Value,
  },
  /// lots of runes bought, by their coins
  Swap {
    lots: Vec<String>,
  },
  /// a thing brought home from its sale box by the wallet itself: the transaction, signed already when it is the way
  /// back kept from the sale; else the box's coin and the key it is signed with
  Home {
    tx: Transaction,
    spent: TxOut,
    signed: bool,
    address: String,
    cosigner: XOnlyPublicKey,
  },
}

/// An LTC-20 purchase as asked: of `tick`, for at most `spend` litoshis (the price; the network's part comes on top),
/// the cheapest listings first until `want` tokens, or the listings named (`listings`, their transfers' coins). With
/// `exact`, the price must be `spend` itself.
#[derive(Clone, Debug, Default)]
pub struct Sweep {
  pub tick: String,
  pub spend: u64,
  pub want: Option<String>,
  pub listings: Vec<String>,
  pub exact: bool,
}

/// A purchase of runes as asked: of `rune`, for at most `spend` litoshis (the price; the network's part comes on top),
/// the cheapest lots first until `want` (in the rune's own units, "12.5"), or the lots named (`lots`, their coins).
/// With `exact`, the price must be `spend` itself.
#[derive(Clone, Debug, Default)]
pub struct Swap {
  pub rune: String,
  pub spend: u64,
  pub want: Option<String>,
  pub lots: Vec<String>,
  pub exact: bool,
}

/// What a purchase puts into the outputs at `carries` beyond the coins it brings that aren't the wallet's: a thing or
/// a lot that went into its sale box paid that move's fee out of its own coin, and the purchase puts it back, so it
/// arrives as it was. The Market counts it with the network's part.
fn refill(wallet: &Wallet, described: &PlanTx) -> u64 {
  let carried = described
    .outputs
    .iter()
    .filter(|output| output.kind == OutputKind::Postage)
    .map(|output| output.value)
    .sum::<u64>();
  let brought = described
    .inputs
    .iter()
    .filter(|input| wallet.owns(&input.address).is_none())
    .map(|input| input.value)
    .sum::<u64>();
  carried.saturating_sub(brought)
}

/// A transaction's vsize once each of its inputs is signed by a key: the count, and one 64-byte signature with its
/// length, each (an LTC-20 listing's coin is spent by its seller's key, as the wallet's own are).
fn key_spend_vsize(tx: &Transaction) -> usize {
  (tx.base_size() * 4 + 2 + KEY_SPEND * tx.input.len()).div_ceil(4)
}

/// An amount of LTC a token, for the sheet: the price over the amount, rounded to a litoshi; None for no amount.
fn each(price: u64, amount: &str) -> Option<String> {
  let amount = amount.parse::<f64>().ok().filter(|amount| *amount > 0.0)?;
  Some(format_ltc((price as f64 / amount).round() as u64))
}

/// Market plans waiting for their confirm, by plan id.
pub(crate) type Waiting = Mutex<HashMap<String, Pending>>;

/// What the Market says of itself, once it is known to be on the wallet's chain.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketInfo {
  pub origin: String,
  pub network: String,
  /// its fee, in hundredths of a percent of the price (200 is 2%)
  pub rate: u64,
  /// the most it may ever set its rate to
  pub most: u64,
  /// the x-only key that co-signs every sale box
  pub cosigner: String,
}

/// The Market a network's wallet talks to, as its origin: NI_MARKET, or the network's `market` key in config.json.
/// None when neither names one.
pub fn origin(store: &dyn Store, network: Network) -> Result<Option<String>> {
  let named = match std::env::var("NI_MARKET")
    .ok()
    .filter(|url| !url.trim().is_empty())
  {
    Some(url) => Some(url),
    None => read_json::<Value>(store, CONFIG)?.and_then(|saved| {
      saved["networks"][network.as_str()]["market"]
        .as_str()
        .map(String::from)
    }),
  };
  named.map(|url| origin_of(&url)).transpose()
}

/// A URL's origin as a browser has it: scheme://host[:port], lowercased, without the scheme's own port.
pub fn origin_of(url: &str) -> Result<String> {
  let url = check_url("market", url)?;
  let (scheme, rest) = url.split_once("://").expect("check_url keeps the scheme");
  let scheme = scheme.to_ascii_lowercase();
  let host = rest
    .split(['/', '?', '#'])
    .next()
    .unwrap_or_default()
    .to_ascii_lowercase();
  let host = match (scheme.as_str(), host.rsplit_once(':')) {
    ("https", Some((bare, "443"))) | ("http", Some((bare, "80"))) => bare.to_string(),
    _ => host,
  };
  Ok(format!("{scheme}://{host}"))
}

/// What the Market answered: its JSON object, or its refusal in its own words.
fn answer(url: &str, response: &Response) -> Result<Value> {
  if matches!(response.status, 502..=504) {
    return Err(Error::Unreachable {
      url: url.into(),
      reason: "the Market isn't answering".into(),
    });
  }
  // the Market answers its own refusals with a 400: a 404 is a route it hasn't got (an older Market)
  if response.status == 404 {
    return Err(Error::not_found(format!(
      "{url} isn't there: this Market doesn't answer that"
    )));
  }
  let said = serde_json::from_slice::<Value>(&response.body).ok();
  if response.ok() {
    return said
      .filter(Value::is_object)
      .ok_or_else(|| Error::BadReply {
        url: url.into(),
        reason: "not the JSON expected".into(),
      });
  }
  match said.as_ref().and_then(|said| said["error"].as_str()) {
    Some(why) if (400..500).contains(&response.status) => {
      Err(Error::invalid(format!("The Market says: {}", plain(why))))
    }
    _ => Err(Error::Http {
      url: url.into(),
      status: response.status,
      body: response.text(),
    }),
  }
}

/// Text from the Market as an error may carry it: no control characters, no turning around, not too long.
fn plain(text: &str) -> String {
  text
    .chars()
    .filter(|c| !c.is_control() && !matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
    .take(300)
    .collect()
}

fn bad_reply(url: &str, what: &str) -> Error {
  Error::BadReply {
    url: url.into(),
    reason: format!("no {what} in it"),
  }
}

/// The PSBTs of a quote, from base64.
fn psbts_of(url: &str, said: &Value) -> Result<Vec<Vec<u8>>> {
  let list = said["psbts"]
    .as_array()
    .filter(|list| !list.is_empty())
    .ok_or_else(|| bad_reply(url, "transactions"))?;
  list
    .iter()
    .map(|psbt| {
      psbt
        .as_str()
        .and_then(|text| BASE64.decode(text.trim()).ok())
        .ok_or_else(|| bad_reply(url, "transactions in base64"))
    })
    .collect()
}

/// The name a judged thing goes by, when it is a name's registration (asks.rs labels each from the chain).
fn named(view: &Value, id: &str) -> Option<String> {
  view["things"]
    .as_array()?
    .iter()
    .find(|thing| thing["id"] == id)
    .and_then(|thing| thing["label"].as_str())
    .filter(|label| *label != id && normalize_name(label).as_deref() == Some(*label))
    .map(String::from)
}

fn encoded(psbts: &[Vec<u8>]) -> Vec<String> {
  psbts.iter().map(|psbt| BASE64.encode(psbt)).collect()
}

/// Litoshis a vbyte, to the hundredth.
fn rate(fee: u64, vsize: usize) -> f64 {
  (fee as f64 / vsize.max(1) as f64 * 100.0).round() / 100.0
}

/// A market plan takes the Market's fee: none of the options that shape the wallet's own transactions. Coins only
/// for a purchase, where they are the purse.
fn plain_options(options: &Options, coins: bool) -> Result<()> {
  let what = if options.fee_rate.is_some() {
    "a fee rate"
  } else if options.postage.is_some() {
    "postage"
  } else if options.destination.is_some() {
    "a destination"
  } else if options.tip.is_some() {
    "a tip"
  } else if !coins
    && options
      .coins
      .as_ref()
      .is_some_and(|coins| !coins.is_empty())
  {
    "coins"
  } else {
    return Ok(());
  };
  Err(Error::invalid(format!(
    "The Market lays out its own transactions and their network fee: leave out {what}"
  )))
}

/// Why a wallet isn't ready to buy, as app_purse says it.
fn short_of(short: Option<&str>, price: u64) -> Error {
  Error::invalid(match short {
    Some("coins") => format!(
      "A purchase takes three coins of money, two small ones in front: set them aside with `noshi market ready {}`",
      format_ltc(price)
    ),
    Some("confirming") => {
      "Some of this wallet's money is still being confirmed: it is ready to buy in a few minutes"
        .into()
    }
    Some("held") => {
      "Some of this wallet's money is held for a purchase just signed: try again in a few minutes"
        .into()
    }
    _ => format!(
      "This wallet doesn't have enough confirmed money for {} LTC and the network fee (up to {} litoshis)",
      format_ltc(price),
      format_lit(MOST_FEE)
    ),
  })
}

impl Ni {
  /// The Market's origin, or what to do about there being none.
  fn market(&self) -> Result<String> {
    origin(self.store(), self.network())?.ok_or_else(|| {
      Error::Setup(format!(
        "No Market is set for {}: noshi config set market <url> (or NI_MARKET)",
        self.network()
      ))
    })
  }

  async fn market_get(&self, origin: &str, path: &str) -> Result<Value> {
    let url = format!("{origin}{path}");
    let response = self
      .http()
      .send(Request::get(&url).header("Accept", "application/json"))
      .await?;
    answer(&url, &response)
  }

  async fn market_post(&self, origin: &str, path: &str, body: &Value) -> Result<Value> {
    let url = format!("{origin}{path}");
    let body = serde_json::to_vec(body).expect("JSON values serialize");
    let response = self
      .http()
      .send(Request::post(&url, "application/json", body).header("Accept", "application/json"))
      .await?;
    answer(&url, &response)
  }

  /// What the Market says of itself: refused when it is on another chain or network than the wallet.
  pub async fn market_info(&self) -> Result<MarketInfo> {
    let origin = self.market()?;
    let url = format!("{origin}/api/market");
    let said = self.market_get(&origin, "/api/market").await?;
    let chain = said["chain"].as_str().unwrap_or_default();
    let network = said["network"].as_str().unwrap_or_default();
    if chain != "litecoin" || network != self.network().chain() {
      return Err(Error::invalid(format!(
        "The Market at {origin} is on {} {}, not Litecoin {}",
        plain(chain),
        plain(network),
        self.network()
      )));
    }
    let number = |key: &str| said[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (rate, most) = (number("rate")?, number("most")?);
    let cosigner = said["cosigner"]
      .as_str()
      .filter(|key| key.parse::<XOnlyPublicKey>().is_ok())
      .ok_or_else(|| bad_reply(&url, "co-signer"))?;
    if rate > most {
      return Err(Error::BadReply {
        url,
        reason: format!("its rate {rate} is over its own most, {most}"),
      });
    }
    Ok(MarketInfo {
      origin,
      network: network.into(),
      rate,
      most,
      cosigner: cosigner.into(),
    })
  }

  /// What is for sale: of a kind (domain or file) or in a collection, the cheapest first or the newest.
  pub async fn market_things(
    &self,
    kind: Option<&str>,
    collection: Option<&str>,
    newest: bool,
  ) -> Result<Value> {
    if let Some(kind) = kind.filter(|kind| !matches!(*kind, "all" | "domain" | "file")) {
      return Err(Error::invalid(format!(
        "A kind is domain, file or all, not {kind}"
      )));
    }
    let origin = self.market()?;
    let mut query = vec![format!("kind={}", encode(kind.unwrap_or("all")))];
    if let Some(collection) = collection {
      query.push(format!("collection={}", encode(collection)));
    }
    if newest {
      query.push("sort=new".into());
    }
    let path = format!("/api/things?{}", query.join("&"));
    let said = self.market_get(&origin, &path).await?;
    let things = said["things"]
      .as_array()
      .ok_or_else(|| bad_reply(&format!("{origin}{path}"), "things"))?;
    Ok(json!({ "market": origin, "network": self.network(), "things": things }))
  }

  /// One thing as the Market knows it, by its id or a name, with what it sold for.
  pub async fn market_thing(&self, thing: &str) -> Result<Value> {
    let origin = self.market()?;
    let path = format!("/api/thing?id={}", encode(thing.trim()));
    let mut said = self.market_get(&origin, &path).await?;
    said["market"] = origin.into();
    Ok(said)
  }

  /// What the Market sees at addresses: `addresses`, or this wallet's own (its two accounts, and wherever its things
  /// are), eight at most.
  pub async fn market_holdings(&self, addresses: &[String]) -> Result<Value> {
    let origin = self.market()?;
    let mut asked = Vec::new();
    if addresses.is_empty() {
      let holdings = self.app_holdings().await?;
      for at in holdings
        .accounts
        .iter()
        .map(|account| account.address.clone())
        .chain(holdings.things_at)
      {
        if !asked.contains(&at) {
          asked.push(at);
        }
      }
    } else {
      for address in addresses {
        script_for(address, self.network())?;
        asked.push(address.clone());
      }
    }
    if asked.len() > HOLDINGS_ADDRESSES {
      if !addresses.is_empty() {
        return Err(Error::invalid(format!(
          "The Market reads {HOLDINGS_ADDRESSES} addresses at a time"
        )));
      }
      asked.truncate(HOLDINGS_ADDRESSES);
    }
    let list = asked
      .iter()
      .map(|address| encode(address))
      .collect::<Vec<String>>();
    let path = format!("/api/holdings?address={}", list.join(","));
    let said = self.market_get(&origin, &path).await?;
    Ok(
      json!({ "market": origin, "network": self.network(), "addresses": asked,
      "things": said["things"], "lots": said["lots"], "ltc20": said["ltc20"] }),
    )
  }

  /// The thing a person names: an inscription id as it is, or a name's registration through the wallet's own index,
  /// never the Market's word for which inscription a name is. With what to call it.
  async fn market_thing_id(&self, thing: &str) -> Result<(String, Option<String>)> {
    let thing = thing.trim();
    if is_inscription_id(thing) {
      return Ok((thing.into(), None));
    }
    let name = normalize_name(thing).ok_or_else(|| not_a_name(thing))?;
    let info = self
      .chain()
      .name(&name)
      .await?
      .ok_or_else(|| Error::not_found(format!("{name} is not registered")))?;
    Ok((info.registration.id, Some(name)))
  }

  /// The coins a purchase pays with: those named (`options.coins`, picked by hand as any plan's coins may be, or a
  /// request planned again for its approval), each the wallet's own money, in a block and not held for a purchase
  /// already signed, the two small ones first when `front` (a thing's or LTC-20 purchase puts them in front); else
  /// the wallet's purse for `price` (asks.rs, app_purse), its two small ones left out without `front`, kept for the
  /// purchases that need them. Its front, its funds, where what is bought goes, and the change.
  async fn paying(
    &self,
    wallet: &Wallet,
    options: &Options,
    price: u64,
    front: bool,
  ) -> Result<(Vec<String>, Vec<String>, String, String)> {
    let Some(coins) = options.coins.as_ref().filter(|coins| !coins.is_empty()) else {
      let purse = self.app_purse(price).await?;
      if !purse.ready {
        return Err(short_of(purse.short, price));
      }
      return Ok(match front {
        true => (purse.front, purse.funds, purse.to, purse.change),
        false => (Vec::new(), purse.funds, purse.to, purse.change),
      });
    };
    if front && coins.len() < 3 {
      return Err(Error::invalid(
        "A purchase takes three coins at least: two small ones to go in front, then money to pay with",
      ));
    }
    self.discover(wallet).await?;
    let mine = self.coins().await?;
    for outpoint in coins {
      let money = mine
        .iter()
        .find(|coin| coin.outpoint == *outpoint)
        .filter(|coin| {
          coin.inscriptions.is_empty()
            && !coin.runes
            && !coin.maturing
            && !coin.held
            && coin.confirmations > 0
        });
      if money.is_none() {
        return Err(Error::invalid(format!(
          "{outpoint} is not a coin of this wallet's money to buy with (it holds inscriptions or runes, is spent, is \
           held for a purchase, or isn't in a block yet)"
        )));
      }
    }
    let (front, funds) = match front {
      true => (coins[..2].to_vec(), coins[2..].to_vec()),
      false => (Vec::new(), coins.clone()),
    };
    Ok((
      front,
      funds,
      inscription_address(wallet),
      self.change_address(wallet)?,
    ))
  }

  /// A transaction of a market plan as a plan shows it: each coin in, the wallet's own money as coins and anything
  /// else as what it holds; each output, the one at `carries` (where the thing goes) as postage, the wallet's own as
  /// change and any other as a payment. `made` are the outputs of the transactions before it, which the chain hasn't
  /// seen. Its vsize is reckoned for the signatures to come, and its fee is everything in less everything out.
  async fn described(
    &self,
    wallet: &Wallet,
    tx: &Transaction,
    made: &HashMap<OutPoint, TxOut>,
    carries: &str,
  ) -> Result<PlanTx> {
    let network = self.network();
    let from_chain = tx
      .input
      .iter()
      .map(|input| input.previous_output)
      .filter(|outpoint| !made.contains_key(outpoint))
      .collect::<Vec<OutPoint>>();
    let facts = self.chain().facts(&from_chain).await?;
    let mut weight = tx.base_size() * 4 + 2;
    let mut inputs = Vec::new();
    for input in &tx.input {
      let outpoint = input.previous_output;
      let fact = facts.get(&outpoint).and_then(Option::as_ref);
      let output = match (made.get(&outpoint), fact) {
        (Some(output), _) => output.clone(),
        (None, Some(fact)) => fact.output.clone(),
        (None, None) => return Err(Error::Stale(format!("the coin {outpoint} was spent"))),
      };
      let address = shown(&output.script_pubkey, network);
      let own = wallet.owns(&address).is_some();
      let holds = fact.is_some_and(|fact| !fact.things.is_empty() || !fact.runes.is_empty());
      weight += if own { KEY_SPEND } else { BOX_SPEND };
      inputs.push(TxInput {
        outpoint: outpoint.to_string(),
        value: output.value.to_sat(),
        address,
        kind: if own && !holds {
          InputKind::Coin
        } else {
          InputKind::Parent
        },
      });
    }
    let outputs = tx
      .output
      .iter()
      .map(|output| {
        let address = shown(&output.script_pubkey, network);
        let kind = if address == carries {
          OutputKind::Postage
        } else if wallet.owns(&address).is_some() {
          OutputKind::Change
        } else {
          OutputKind::Payment
        };
        TxOutput {
          address,
          value: output.value.to_sat(),
          kind,
        }
      })
      .collect::<Vec<TxOutput>>();
    let spent = inputs.iter().map(|input| input.value).sum::<u64>();
    let paid = outputs.iter().map(|output| output.value).sum::<u64>();
    let fee = spent
      .checked_sub(paid)
      .ok_or_else(|| Error::Refused("it pays out more than it spends".into()))?;
    Ok(PlanTx {
      role: TxRole::Send,
      txid: tx.compute_txid().to_string(),
      vsize: weight.div_ceil(4),
      fee,
      inputs,
      outputs,
    })
  }

  /// A market plan, kept for its confirm with what that sends.
  #[allow(clippy::too_many_arguments)]
  fn keep_market(
    &self,
    kind: PlanKind,
    id: String,
    summary: Vec<String>,
    txs: Vec<PlanTx>,
    fees: Fees,
    fee_rate: f64,
    name: Option<String>,
    picked_by_hand: bool,
    pending: Pending,
  ) -> Plan {
    let now = self.now();
    // a purchase, or an end that moves something, is done once it is in a block; a sale put up or stopped by request
    // is done once the Market has it
    let followed = kind == PlanKind::MarketBuy || (kind == PlanKind::MarketStop && !txs.is_empty());
    let plan = Plan {
      id: id.clone(),
      kind,
      network: self.network(),
      summary,
      fee_rate,
      inscriptions: Vec::new(),
      reused: Vec::new(),
      txs,
      fees,
      payments: Vec::new(),
      blocks: u32::from(followed),
      expires_at: Some(iso_time(now + PLAN_LIFETIME_MS)),
      picked_by_hand: picked_by_hand.then_some(true),
      account: self.account(),
    };
    {
      let mut waiting = self.market.lock().expect("not poisoned");
      waiting.retain(|_, pending| pending.expires_ms > now);
      waiting.insert(id, pending);
    }
    self.keep(Prepared {
      plan,
      steps: Vec::new(),
      checks: Vec::new(),
      expires_ms: now + PLAN_LIFETIME_MS,
      name,
      site: None,
      site_state: None,
      message: None,
    })
  }

  /// Plans buying `thing` (an inscription id or a name) on the Market for `price` litoshis: the purchase the Market
  /// lays out for the wallet's coins (two small ones in front, then money; `options.coins` names them, in that
  /// order), judged against the thing and the price asked. The Market's network fee is added, never more than
  /// MOST_FEE. Refused when the Market asks another price. An LTC-20 transfer is bought as LTC-20, by its listing
  /// (plan_market_sweep).
  pub async fn plan_market_buy(&self, thing: &str, price: u64, options: &Options) -> Result<Plan> {
    plain_options(options, true)?;
    if price == 0 {
      return Err(Error::invalid("A price is more than nothing"));
    }
    // an LTC-20 transfer is bought as LTC-20: its listing, checked against the index
    if let Some(waiting) = self.market_transfer(thing).await {
      let sweep = Sweep {
        tick: waiting.tick,
        spend: price,
        want: None,
        listings: vec![waiting.outpoint],
        exact: true,
      };
      return self.plan_market_sweep(&sweep, options).await;
    }
    // a lot of runes, by its coin, is bought as a swap of that lot alone
    if let Ok(outpoint) = thing.trim().parse::<OutPoint>() {
      let rune = self.lot_rune(outpoint).await?;
      let swap = Swap {
        rune,
        spend: price,
        want: None,
        lots: vec![outpoint.to_string()],
        exact: true,
      };
      return self.plan_market_swap(&swap, options).await;
    }
    let info = self.market_info().await?;
    let origin = info.origin.clone();
    let (id, name) = self.market_thing_id(thing).await?;
    let wallet = self.planner()?;
    let (front, funds, to, change) = self.paying(&wallet, options, price, true).await?;
    let url = format!("{origin}/api/quote/buy");
    let quote = self
      .market_post(
        &origin,
        "/api/quote/buy",
        &json!({ "id": id, "purse": { "front": front, "funds": funds, "to": to, "change": change } }),
      )
      .await?;
    let number = |key: &str| quote[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (asked, network, total) = (number("price")?, number("network")?, number("total")?);
    let (seller, market) = (number("seller")?, number("market")?);
    let label = name.clone().unwrap_or_else(|| id.clone());
    if asked != price {
      return Err(Error::invalid(format!(
        "The Market asks {} LTC for {label}, not {} LTC: nothing was signed. Plan it again at its price if you agree",
        format_ltc(asked),
        format_ltc(price)
      )));
    }
    if seller.checked_add(market) != Some(price) || price.checked_add(network) != Some(total) {
      return Err(Error::Refused(format!(
        "the Market's quote doesn't add up: {seller} and {market} for a price of {price}, {total} with {network} for the network"
      )));
    }
    let psbts = psbts_of(&url, &quote)?;
    // the purchase as the person asked for it, not as the Market says it
    let intent = json!({ "buy": { "get": [id], "pay": total } });
    let look = self.app_look(&origin, psbts.clone(), intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "buy" || look.view["amount"].as_u64() != Some(total) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    let name = name.or_else(|| named(&look.view, &id));
    let label = name.clone().unwrap_or_else(|| id.clone());
    // the seller's move into its sale box goes first; the purchase, the last, is the wallet's half
    let mut txs = Vec::new();
    for psbt in &psbts {
      txs.push(read(psbt)?.tx);
    }
    let (purchase, before) = txs.split_last().expect("one at least");
    let mut made = HashMap::new();
    for tx in before {
      let txid = tx.compute_txid();
      for (vout, output) in tx.output.iter().enumerate() {
        made.insert(OutPoint::new(txid, vout as u32), output.clone());
      }
    }
    let described = self.described(&wallet, purchase, &made, &to).await?;
    let refill = refill(&wallet, &described);
    if described.fee.checked_add(refill) != Some(network) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(format!(
        "the purchase gives the network {} litoshis and puts back {refill} into the thing's coin, not the {} the \
         Market quoted",
        described.fee, network
      )));
    }
    let fee_rate = rate(described.fee, described.vsize);
    let mut summary = vec![
      format!("Buy {label} on the Market for {} LTC", format_ltc(price)),
      format!("  market    {origin}"),
      format!("  thing     {id}, to {to}"),
    ];
    for payment in look.view["payments"].as_array().into_iter().flatten() {
      summary.push(format!(
        "  pays      {} LTC to {}",
        format_ltc(payment["amount"].as_u64().unwrap_or(0)),
        payment["to"].as_str().unwrap_or("?")
      ));
    }
    summary.push(format!(
      "  price     {} LTC to the seller, {} LTC to the Market (as the Market says)",
      format_ltc(seller),
      format_ltc(market)
    ));
    summary.push(format!(
      "  fee       {} litoshis ({} vB at about {fee_rate} lit/vB, the Market's)",
      format_lit(described.fee),
      described.vsize
    ));
    if refill > 0 {
      summary.push(format!(
        "  refill    {} litoshis back into the thing's coin, what its move into the sale box took out",
        format_lit(refill)
      ));
    }
    summary.push(format!("  total     {} litoshis", format_lit(total)));
    let fees = Fees {
      network: described.fee,
      postage: refill,
      payment: price,
      total,
      ..Fees::default()
    };
    let pending = Pending {
      origin,
      id: id.clone(),
      ask: Some(look.id),
      doing: Doing::Buy,
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    let picked = options
      .coins
      .as_ref()
      .is_some_and(|coins| !coins.is_empty());
    Ok(self.keep_market(
      PlanKind::MarketBuy,
      described.txid.clone(),
      summary,
      vec![described],
      fees,
      fee_rate,
      name,
      picked,
      pending,
    ))
  }

  /// Plans putting `thing` (an inscription of this wallet's, or a name it holds) up for sale on the Market at
  /// `price` litoshis: the move into a sale box the wallet can still leave alone, the terms and the way back, judged
  /// against the price less the Market's own rate, to its own co-signer. Nothing moves until it sells: the Market
  /// sends the move with the purchase, and the move's network fee comes out of the thing's own coin then. An LTC-20
  /// transfer waiting to be sent is listed as LTC-20 instead, by the seller's signature alone (plan_market_list_ltc20):
  /// a sale box would send its tokens to the box.
  pub async fn plan_market_list(&self, thing: &str, price: u64, options: &Options) -> Result<Plan> {
    plain_options(options, false)?;
    if price == 0 {
      return Err(Error::invalid("A price is more than nothing"));
    }
    let info = self.market_info().await?;
    if let Some(waiting) = self.market_transfer(thing).await {
      return self
        .plan_market_list_ltc20(&info, thing.trim(), waiting, price)
        .await;
    }
    if let Ok(outpoint) = thing.trim().parse::<OutPoint>() {
      return self.plan_market_list_lot(&info, outpoint, price).await;
    }
    let origin = info.origin.clone();
    let (id, name) = self.market_thing_id(thing).await?;
    let coin = self.chain().locate(&id).await?;
    // a parent an etching's held reveal spends stays where it is until the reveal goes
    self.kept_for_etching(&coin.outpoint().to_string(), name.as_deref().unwrap_or(&id))?;
    let seller = self.app_seller(Some(&id)).await?;
    let seller = json!({ "key": seller.key, "to": seller.to });
    let url = format!("{origin}/api/quote/sell");
    let quote = self
      .market_post(
        &origin,
        "/api/quote/sell",
        &json!({ "id": id, "price": price, "seller": seller }),
      )
      .await?;
    let number = |key: &str| quote[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (asked, payout, market, rate_said) = (
      number("price")?,
      number("payout")?,
      number("market")?,
      number("rate")?,
    );
    // its fee is its published rate of the price, rounded down or at most up
    let most = (u128::from(price) * u128::from(info.rate)).div_ceil(10_000);
    if asked != price
      || payout.checked_add(market) != Some(price)
      || rate_said != info.rate
      || u128::from(market) > most
    {
      return Err(Error::Refused(format!(
        "the Market's quote isn't its published terms: {payout} to you and {market} to it for {asked}, at a rate of {rate_said} (it publishes {})",
        info.rate
      )));
    }
    let psbts = psbts_of(&url, &quote)?;
    if psbts.len() != 3 {
      return Err(Error::Refused(
        "a sale is three transactions: the move, the terms and the way back".into(),
      ));
    }
    let intent = json!({ "sell": { "give": [id], "receive": payout, "cosigner": info.cosigner } });
    let look = self.app_look(&origin, psbts.clone(), intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "sell" || look.view["amount"].as_u64() != Some(payout) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    let name = name.or_else(|| named(&look.view, &id));
    let label = name.clone().unwrap_or_else(|| id.clone());
    let wallet = self.planner()?;
    let moves = read(&psbts[0])?.tx;
    let terms = read(&psbts[1])?.tx.compute_txid();
    // the sale box: worked out from the wallet's own key for the thing's coin and the Market's co-signer
    let cosigner = info
      .cosigner
      .parse::<XOnlyPublicKey>()
      .map_err(|_| bad_reply(&url, "co-signer"))?;
    let facts = self.chain().facts(&[coin.outpoint()]).await?;
    let box_address = facts
      .get(&coin.outpoint())
      .and_then(Option::as_ref)
      .and_then(|fact| place(&wallet, &fact.output, cosigner))
      .map(|cosigned| shown(&cosigned.script(), self.network()))
      .ok_or_else(|| Error::invalid(format!("{label} is not in this wallet")))?;
    let described = self
      .described(&wallet, &moves, &HashMap::new(), &box_address)
      .await?;
    let fee_rate = rate(described.fee, described.vsize);
    let summary = vec![
      format!(
        "Put {label} up for sale on the Market at {} LTC",
        format_ltc(price)
      ),
      format!("  market    {origin}"),
      format!("  thing     {id}"),
      format!(
        "  you get   {} LTC at {} when it sells (the Market keeps {} LTC, its fee)",
        format_ltc(payout),
        seller["to"].as_str().unwrap_or("?"),
        format_ltc(market)
      ),
      format!(
        "  moves     when it sells: into a sale box of your key and the Market's, {box_address}"
      ),
      "  until     it sells, or you stop it: noshi market stop <thing>".into(),
      format!(
        "  fee       {} litoshis, out of the thing's own coin when it sells",
        format_lit(described.fee)
      ),
      "  total     0 litoshis now".into(),
    ];
    // nothing leaves the wallet's money: the move's fee is the thing's coin's
    let fees = Fees {
      network: described.fee,
      ..Fees::default()
    };
    let pending = Pending {
      origin,
      id,
      ask: Some(look.id),
      doing: Doing::Sell { price, seller },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    Ok(self.keep_market(
      PlanKind::MarketList,
      terms.to_string(),
      summary,
      vec![described],
      fees,
      fee_rate,
      name,
      false,
      pending,
    ))
  }

  /// Plans ending a sale this wallet put up on the Market: a request signed by the thing's key that the Market sign
  /// no purchase of it from here on. Nothing moves and nothing is paid, unless the thing waits in its sale box after
  /// a purchase that died: then the Market sends it home by the way back the wallet signed, out of its own coin. An
  /// LTC-20 listing ends by its transfer's coin spent back to itself, with a fee (plan_market_cancel_ltc20).
  pub async fn plan_market_stop(&self, thing: &str, options: &Options) -> Result<Plan> {
    plain_options(options, false)?;
    let info = self.market_info().await?;
    if let Some(waiting) = self.market_transfer(thing).await {
      return self
        .plan_market_cancel_ltc20(&info, thing.trim(), waiting)
        .await;
    }
    let origin = info.origin.clone();
    // a lot of runes is named by its coin, as the Market names it
    let (id, name) = match thing.trim().parse::<OutPoint>() {
      Ok(outpoint) => (outpoint.to_string(), None),
      Err(_) => self.market_thing_id(thing).await?,
    };
    let label = name.clone().unwrap_or_else(|| id.clone());
    let url = format!("{origin}/api/quote/stop");
    let quote = self
      .market_post(&origin, "/api/quote/stop", &json!({ "id": id }))
      .await?;
    let terms = quote["terms"]
      .as_str()
      .and_then(|terms| terms.parse::<Txid>().ok())
      .ok_or_else(|| bad_reply(&url, "terms"))?
      .to_string();
    // the listing's id, which the request names beside the terms (cosign.rs, withdrawal)
    let listing = quote["listing"]
      .as_str()
      .filter(|listing| listing.len() == 64 && listing.bytes().all(|byte| byte.is_ascii_hexdigit()))
      .ok_or_else(|| bad_reply(&url, "listing"))?
      .to_string();
    if !self.put_up(&origin, &terms)? {
      return Err(Error::not_found(format!(
        "This wallet didn't put {label} up for sale on {origin}"
      )));
    }
    let boxed = quote["boxed"] == true;
    let summary = vec![
      format!("Stop selling {label} on the Market"),
      format!("  market    {origin}"),
      format!("  thing     {id}"),
      format!("  signs     a request that the Market sign no purchase of it, for the terms {terms}"),
      match boxed {
        true => "  moves     it waits in its sale box after a purchase that didn't go through: the Market sends it \
                 home by the way back you signed, its fee out of the thing's own coin (or `noshi market home` \
                 takes it yourself)"
          .into(),
        false => "  moves     nothing; to end it for certain, move the thing: that spends the coin its sale needs"
          .into(),
      },
      "  total     0 litoshis from your money".into(),
    ];
    // a plan id of its own, apart from the sale's: the terms' txid is the sale's
    let tag = sha256::Hash::hash(b"ni/market/stop").to_byte_array();
    let id_of_stop = sha256::Hash::hash(&[&tag[..], terms.as_bytes()].concat()).to_string();
    let pending = Pending {
      origin,
      id,
      ask: None,
      doing: Doing::Stop { terms, listing },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    Ok(self.keep_market(
      PlanKind::MarketStop,
      id_of_stop,
      summary,
      Vec::new(),
      Fees::default(),
      0.0,
      name,
      false,
      pending,
    ))
  }

  /// The LTC-20 transfer waiting on `thing` (an inscription id), by the index: listed, bought and ended as LTC-20.
  /// None for a name or any other inscription, or from a mirror that doesn't count LTC-20.
  async fn market_transfer(&self, thing: &str) -> Option<Ltc20Waiting> {
    let thing = thing.trim();
    if !is_inscription_id(thing) {
      return None;
    }
    self.ltc20_waiting(thing).await.ok().flatten()
  }

  /// Plans listing the LTC-20 transfer `id` (waiting in this wallet, as `waiting` says) at `price` litoshis: the
  /// seller's signature over the transfer's coin and the payout alone, SIGHASH_SINGLE|ANYONECANPAY, judged against the
  /// price less the Market's published rate and against the index (app.rs, asks.rs). Nothing moves and nothing is paid
  /// until it sells; the buyer pays the network then.
  async fn plan_market_list_ltc20(
    &self,
    info: &MarketInfo,
    id: &str,
    waiting: Ltc20Waiting,
    price: u64,
  ) -> Result<Plan> {
    let origin = info.origin.clone();
    let wallet = self.planner()?;
    let at = self.chain().locate(id).await?.address;
    if wallet.owns(&at).is_none() {
      self.wallet_addresses(&wallet)?;
      if wallet.owns(&at).is_none() {
        return Err(Error::invalid(format!("{id} is not in this wallet")));
      }
    }
    // a parent an etching's held reveal spends stays where it is until the reveal goes, as a thing's does
    self.kept_for_etching(&waiting.outpoint, id)?;
    let seller = self.app_seller(Some(id)).await?;
    let seller = json!({ "key": seller.key, "to": seller.to });
    let url = format!("{origin}/api/ltc20/quote/list");
    let quote = self
      .market_post(
        &origin,
        "/api/ltc20/quote/list",
        &json!({ "outpoint": waiting.outpoint, "price": price, "seller": seller }),
      )
      .await?;
    let number = |key: &str| quote[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (asked, payout, market, rate_said) = (
      number("price")?,
      number("payout")?,
      number("market")?,
      number("rate")?,
    );
    let most = (u128::from(price) * u128::from(info.rate)).div_ceil(10_000);
    if asked != price
      || payout.checked_add(market) != Some(price)
      || rate_said != info.rate
      || u128::from(market) > most
    {
      return Err(Error::Refused(format!(
        "the Market's quote isn't its published terms: {payout} to you and {market} to it for {asked}, at a rate of {rate_said} (it publishes {})",
        info.rate
      )));
    }
    let psbts = psbts_of(&url, &quote)?;
    if psbts.len() != 1 {
      return Err(Error::Refused(
        "an LTC-20 listing is one transaction to sign".into(),
      ));
    }
    // the listing as the wallet knows the transfer, not as the Market says it
    let amount = grouped(&waiting.amount);
    let intent = json!({ "list": { "give": [id], "receive": payout,
      "ltc20": { "tick": waiting.tick, "amount": waiting.amount } } });
    let look = self.app_look(&origin, psbts, intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "list" || look.view["amount"].as_u64() != Some(payout) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    let mut summary = vec![
      format!(
        "List {amount} {} on the Market for {} LTC",
        waiting.tick,
        format_ltc(price)
      ),
      format!("  market    {origin}"),
      format!(
        "  transfer  #{}, {id}: {amount} {}, at {at}",
        waiting.number, waiting.tick
      ),
      format!(
        "  you get   {} LTC at {} when it sells ({})",
        format_ltc(payout),
        seller["to"].as_str().unwrap_or("?"),
        match market {
          0 => "all of it: the Market takes no fee on this one".into(),
          market => format!("the Market keeps {} LTC, its fee", format_ltc(market)),
        }
      ),
      "  signs     the transfer's coin and your payout alone (SIGHASH_SINGLE|ANYONECANPAY): whoever spends it must \
       pay you that. The signature stays good until the transfer is spent, and the Market keeps it private"
        .into(),
      format!(
        "  until     it sells, or you take it off: `noshi market stop {id}` sends the transfer back to you, for a \
         small network fee"
      ),
      "  total     0 litoshis now: the buyer pays the network".into(),
    ];
    if let Some(each) = each(price, &waiting.amount) {
      summary.insert(
        4,
        format!("  each      about {each} LTC a {}", waiting.tick),
      );
    }
    let tag = sha256::Hash::hash(b"ni/market/ltc20-list").to_byte_array();
    let plan_id = sha256::Hash::hash(
      &[
        &tag[..],
        waiting.outpoint.as_bytes(),
        &price.to_le_bytes(),
        &self.now().to_le_bytes(),
      ]
      .concat(),
    )
    .to_string();
    let pending = Pending {
      origin,
      id: id.into(),
      ask: Some(look.id),
      doing: Doing::ListLtc20 {
        outpoint: waiting.outpoint,
        price,
        seller,
      },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    Ok(self.keep_market(
      PlanKind::MarketList,
      plan_id,
      summary,
      Vec::new(),
      Fees::default(),
      0.0,
      None,
      false,
      pending,
    ))
  }

  /// Plans ending the LTC-20 listing of transfer `id`: the transfer's coin back to its own address, less the network's
  /// fee, no more than a move's (MOST_MOVE_FEE). Spending the coin is what ends such a listing, and the tokens are
  /// the wallet's to use again (available) once it is in a block. The Market sends it.
  async fn plan_market_cancel_ltc20(
    &self,
    info: &MarketInfo,
    id: &str,
    waiting: Ltc20Waiting,
  ) -> Result<Plan> {
    let origin = info.origin.clone();
    let wallet = self.planner()?;
    let at = self.chain().locate(id).await?.address;
    let url = format!("{origin}/api/ltc20/quote/cancel");
    let quote = self
      .market_post(
        &origin,
        "/api/ltc20/quote/cancel",
        &json!({ "outpoint": waiting.outpoint }),
      )
      .await?;
    let fee = quote["fee"]
      .as_u64()
      .ok_or_else(|| bad_reply(&url, "fee"))?;
    let psbts = psbts_of(&url, &quote)?;
    let [psbt] = &psbts[..] else {
      return Err(Error::Refused(
        "ending an LTC-20 listing is one transaction".into(),
      ));
    };
    let intent = json!({ "cancel": { "give": [id], "to": at, "fee": fee,
      "ltc20": { "tick": waiting.tick, "amount": waiting.amount } } });
    let look = self.app_look(&origin, psbts.clone(), intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "cancel" || look.view["fee"].as_u64() != Some(fee) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    let tx = read(psbt)?.tx;
    let mut described = self.described(&wallet, &tx, &HashMap::new(), &at).await?;
    described.vsize = key_spend_vsize(&tx);
    if described.fee != fee {
      self.app_cancel(&look.id);
      return Err(Error::Refused(format!(
        "it gives the network {} litoshis, not the {fee} the Market quoted",
        described.fee
      )));
    }
    let fee_rate = rate(fee, described.vsize);
    let amount = grouped(&waiting.amount);
    let summary = vec![
      format!("Take {amount} {} off the Market", waiting.tick),
      format!("  market    {origin}"),
      format!(
        "  transfer  #{}, {id}: {amount} {}",
        waiting.number, waiting.tick
      ),
      format!(
        "  sends     the transfer back to you, at {at}: spending its coin is what ends the listing, and once it is \
         in a block the {amount} {} are yours to use again",
        waiting.tick
      ),
      format!(
        "  fee       {} litoshis ({} vB at about {fee_rate} lit/vB), out of the transfer's own coin; the Market sends it",
        format_lit(fee),
        described.vsize
      ),
      format!(
        "  total     {} litoshis, from the transfer's coin; nothing else of yours",
        format_lit(fee)
      ),
    ];
    let fees = Fees {
      network: fee,
      total: fee,
      ..Fees::default()
    };
    let pending = Pending {
      origin,
      id: id.into(),
      ask: Some(look.id),
      doing: Doing::CancelLtc20 {
        outpoint: waiting.outpoint,
      },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    Ok(self.keep_market(
      PlanKind::MarketStop,
      described.txid.clone(),
      summary,
      vec![described],
      fees,
      fee_rate,
      None,
      false,
      pending,
    ))
  }

  /// Plans buying LTC-20 on the Market as `sweep` asks: up to 20 listings in one transaction the Market lays out for
  /// the wallet's coins (two small ones in front, then money), judged against the tokens and the total, every
  /// transfer checked against the index and landing on the output that comes to the wallet (app.rs, asks.rs). Refused
  /// when the price is over `spend`, or not `spend` itself when exact. The Market's network fee is added, never more
  /// than MOST_FEE.
  pub async fn plan_market_sweep(&self, sweep: &Sweep, options: &Options) -> Result<Plan> {
    plain_options(options, true)?;
    let tick = sweep.tick.trim().to_lowercase();
    if tick.len() != 4 {
      return Err(Error::invalid(format!(
        "\"{tick}\" is not an LTC-20 tick: it is 4 bytes"
      )));
    }
    if sweep.spend == 0 {
      return Err(Error::invalid(
        "Say the most you'll pay: a price is more than nothing",
      ));
    }
    if let Some(want) = &sweep.want
      && !crate::ltc20::same_amount(want, want)
    {
      return Err(Error::invalid(format!("\"{want}\" is not an amount")));
    }
    if sweep.listings.len() > 20 {
      return Err(Error::invalid("One purchase takes at most 20 listings"));
    }
    let info = self.market_info().await?;
    let origin = info.origin.clone();
    let wallet = self.planner()?;
    let (front, funds, to, change) = self.paying(&wallet, options, sweep.spend, true).await?;
    let url = format!("{origin}/api/ltc20/quote/buy");
    let mut ask = json!({ "tick": tick, "spend": sweep.spend,
      "purse": { "front": front, "funds": funds, "to": to, "change": change } });
    if let Some(want) = &sweep.want {
      ask["want"] = want.as_str().into();
    }
    if !sweep.listings.is_empty() {
      ask["outpoints"] = json!(sweep.listings);
    }
    let quote = self
      .market_post(&origin, "/api/ltc20/quote/buy", &ask)
      .await?;
    let number = |key: &str| quote[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (price, network, total) = (number("price")?, number("network")?, number("total")?);
    let amount = quote["amount"]
      .as_str()
      .ok_or_else(|| bad_reply(&url, "amount"))?
      .to_string();
    let listings = quote["listings"]
      .as_array()
      .ok_or_else(|| bad_reply(&url, "listings"))?
      .iter()
      .filter_map(Value::as_str)
      .map(String::from)
      .collect::<Vec<String>>();
    let get = quote["intent"]["buy"]["get"]
      .as_array()
      .ok_or_else(|| bad_reply(&url, "intent"))?
      .iter()
      .filter_map(Value::as_str)
      .map(String::from)
      .collect::<Vec<String>>();
    if price.checked_add(network) != Some(total) {
      return Err(Error::Refused(format!(
        "the Market's quote doesn't add up: {price} and {network} for the network, {total} together"
      )));
    }
    if price > sweep.spend || (sweep.exact && price != sweep.spend) {
      return Err(Error::invalid(format!(
        "The Market asks {} LTC for it, not {} LTC: nothing was signed. Plan it again at its price if you agree",
        format_ltc(price),
        format_ltc(sweep.spend)
      )));
    }
    if !sweep.listings.is_empty() && {
      let (mut named, mut said) = (sweep.listings.clone(), listings.clone());
      named.sort();
      said.sort();
      named != said
    } {
      return Err(Error::Refused(
        "the Market laid out other listings than the ones named".into(),
      ));
    }
    if get.is_empty() || get.len() != listings.len() {
      return Err(Error::Refused(
        "the Market's purchase doesn't name its transfers".into(),
      ));
    }
    let psbts = psbts_of(&url, &quote)?;
    let [psbt] = &psbts[..] else {
      return Err(Error::Refused(
        "an LTC-20 purchase is one transaction".into(),
      ));
    };
    // the purchase as the wallet will check it: these transfers, of this tick, for this total
    let intent =
      json!({ "buy": { "get": get, "pay": total, "ltc20": { "tick": tick, "amount": amount } } });
    let look = self.app_look(&origin, psbts.clone(), intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "buy" || look.view["amount"].as_u64() != Some(total) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    let tx = read(psbt)?.tx;
    let mut described = self.described(&wallet, &tx, &HashMap::new(), &to).await?;
    described.vsize = key_spend_vsize(&tx);
    if described.fee != network {
      self.app_cancel(&look.id);
      return Err(Error::Refused(format!(
        "the purchase gives the network {} litoshis, not the {network} the Market quoted",
        described.fee
      )));
    }
    let fee_rate = rate(network, described.vsize);
    let labels = look.view["things"]
      .as_array()
      .into_iter()
      .flatten()
      .filter_map(|thing| thing["label"].as_str())
      .collect::<Vec<&str>>();
    let mut summary = vec![
      format!(
        "Buy {} {tick} on the Market for {} LTC ({} listing{})",
        grouped(&amount),
        format_ltc(price),
        listings.len(),
        if listings.len() == 1 { "" } else { "s" }
      ),
      format!("  market    {origin}"),
      format!(
        "  gets      {}, to {to}: each a transfer the index says waits on its seller's coin",
        labels.join(", ")
      ),
    ];
    if let Some(want) = &sweep.want
      && !crate::ltc20::same_amount(want, &amount)
    {
      summary.push(format!(
        "  wanted    {} {tick}: this is what is for sale within {} LTC",
        grouped(want),
        format_ltc(sweep.spend)
      ));
    }
    for payment in look.view["payments"].as_array().into_iter().flatten() {
      summary.push(format!(
        "  pays      {} LTC to {}",
        format_ltc(payment["amount"].as_u64().unwrap_or(0)),
        payment["to"].as_str().unwrap_or("?")
      ));
    }
    summary.push(match each(price, &amount) {
      Some(each) => format!(
        "  price     {} LTC, about {each} LTC a {tick} (to the sellers and the Market, as the Market lays it out)",
        format_ltc(price)
      ),
      None => format!("  price     {} LTC", format_ltc(price)),
    });
    summary.push(format!(
      "  fee       {} litoshis ({} vB at about {fee_rate} lit/vB, the Market's)",
      format_lit(described.fee),
      described.vsize
    ));
    summary.push(format!("  total     {} litoshis", format_lit(total)));
    let fees = Fees {
      network,
      payment: price,
      total,
      ..Fees::default()
    };
    let pending = Pending {
      origin,
      id: get.join(","),
      ask: Some(look.id),
      doing: Doing::BuyLtc20 {
        outpoints: listings,
      },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    let picked = options
      .coins
      .as_ref()
      .is_some_and(|coins| !coins.is_empty());
    Ok(self.keep_market(
      PlanKind::MarketBuy,
      described.txid.clone(),
      summary,
      vec![described],
      fees,
      fee_rate,
      None,
      picked,
      pending,
    ))
  }

  /// The rune of the lot at `outpoint`, by the chain: one rune on a coin holding nothing else.
  async fn lot_rune(&self, outpoint: OutPoint) -> Result<String> {
    let fact = self.chain().fact(outpoint).await?.ok_or_else(|| {
      Error::Stale(format!(
        "the coin {outpoint} was spent (a lot waiting in its sale box is bought with `noshi market swap <rune> <most \
         LTC> --lot {outpoint}`)"
      ))
    })?;
    match (&fact.things[..], &fact.runes[..]) {
      ([], [held]) => Ok(held.rune.clone()),
      _ => Err(Error::invalid(format!(
        "{outpoint} is not a lot of runes: a lot is a coin of one rune and nothing else"
      ))),
    }
  }

  /// Plans putting up a lot of runes: the coin at `outpoint`, the wallet's own, holding one rune and nothing else (no
  /// inscription), sold whole at `price` litoshis and co-signed as a thing is: the move into a sale box, the terms and
  /// the way back, judged against the price less the Market's published rate, to its published co-signer (app.rs).
  /// Nothing moves until it sells; the move's network fee comes out of the lot's own coin then.
  async fn plan_market_list_lot(
    &self,
    info: &MarketInfo,
    outpoint: OutPoint,
    price: u64,
  ) -> Result<Plan> {
    let origin = info.origin.clone();
    self.app_limits()?;
    let wallet = self.planner()?;
    let fact = self
      .chain()
      .fact(outpoint)
      .await?
      .ok_or_else(|| Error::Stale(format!("the coin {outpoint} was spent")))?;
    let at = shown(&fact.output.script_pubkey, self.network());
    if wallet.owns(&at).is_none() {
      self.wallet_addresses(&wallet)?;
    }
    let key = wallet
      .owns(&at)
      .ok_or_else(|| Error::invalid(format!("{outpoint} is not in this wallet")))?;
    let held = match (&fact.things[..], &fact.runes[..]) {
      ([], [held]) => held.clone(),
      ([_, ..], _) => {
        return Err(Error::invalid(format!(
          "{outpoint} holds an inscription: a lot is a coin of one rune and nothing else (`noshi rune send` to \
           yourself makes one)"
        )));
      }
      (_, []) => return Err(Error::invalid(format!("{outpoint} holds no runes"))),
      _ => {
        return Err(Error::invalid(format!(
          "{outpoint} holds more than one rune: a lot is a coin of one rune (`noshi rune send` to yourself makes one)"
        )));
      }
    };
    let divisibility = match self.chain.ord()?.rune(&held.rune).await? {
      Some(rune) => rune.entry.divisibility,
      None => {
        return Err(Error::not_found(format!(
          "No rune {} on this chain",
          held.rune
        )));
      }
    };
    let amount = crate::runes::format_amount(held.amount, divisibility);
    let label = format!("{} {}", grouped(&amount), held.rune);
    let seller = json!({ "key": key.pubkey, "to": wallet.receive(0).address });
    let url = format!("{origin}/api/quote/sell-lot");
    let quote = self
      .market_post(
        &origin,
        "/api/quote/sell-lot",
        &json!({ "outpoint": outpoint.to_string(), "price": price, "seller": seller }),
      )
      .await?;
    let number = |key: &str| quote[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (asked, payout, market, rate_said) = (
      number("price")?,
      number("payout")?,
      number("market")?,
      number("rate")?,
    );
    // its fee is its published rate of the price, rounded down or at most up
    let most = (u128::from(price) * u128::from(info.rate)).div_ceil(10_000);
    if asked != price
      || payout.checked_add(market) != Some(price)
      || rate_said != info.rate
      || u128::from(market) > most
    {
      return Err(Error::Refused(format!(
        "the Market's quote isn't its published terms: {payout} to you and {market} to it for {asked}, at a rate of {rate_said} (it publishes {})",
        info.rate
      )));
    }
    let psbts = psbts_of(&url, &quote)?;
    if psbts.len() != 3 {
      return Err(Error::Refused(
        "a sale is three transactions: the move, the terms and the way back".into(),
      ));
    }
    // the sale as the wallet knows the coin: this rune, this amount, for the price less the Market's fee
    let intent = json!({ "sell": { "give": [],
      "runes": [{ "rune": held.rune, "amount": held.amount.to_string() }],
      "receive": payout, "cosigner": info.cosigner } });
    let look = self.app_look(&origin, psbts.clone(), intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "sell" || look.view["amount"].as_u64() != Some(payout) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    let moves = read(&psbts[0])?.tx;
    let terms = read(&psbts[1])?.tx.compute_txid();
    let cosigner = info
      .cosigner
      .parse::<XOnlyPublicKey>()
      .map_err(|_| bad_reply(&url, "co-signer"))?;
    let box_address = place(&wallet, &fact.output, cosigner)
      .map(|cosigned| shown(&cosigned.script(), self.network()))
      .ok_or_else(|| Error::invalid(format!("{outpoint} is not in this wallet")))?;
    let described = self
      .described(&wallet, &moves, &HashMap::new(), &box_address)
      .await?;
    let fee_rate = rate(described.fee, described.vsize);
    let mut summary = vec![
      format!(
        "Put {label} up for sale on the Market at {} LTC",
        format_ltc(price)
      ),
      format!("  market    {origin}"),
      format!("  lot       {outpoint}: {label}, sold whole"),
      format!(
        "  you get   {} LTC at {} when it sells ({})",
        format_ltc(payout),
        seller["to"].as_str().unwrap_or("?"),
        match market {
          0 => "all of it: the Market takes no fee on this one".into(),
          market => format!("the Market keeps {} LTC, its fee", format_ltc(market)),
        }
      ),
      format!(
        "  moves     when it sells: into a sale box of your key and the Market's, {box_address}"
      ),
      format!("  until     it sells, or you stop it: noshi market stop {outpoint}"),
      format!(
        "  fee       {} litoshis, out of the lot's own coin when it sells",
        format_lit(described.fee)
      ),
      "  total     0 litoshis now".into(),
    ];
    if let Some(each) = each(price, &amount) {
      summary.insert(4, format!("  each      about {each} LTC a {}", held.rune));
    }
    let fees = Fees {
      network: described.fee,
      ..Fees::default()
    };
    let pending = Pending {
      origin,
      id: outpoint.to_string(),
      ask: Some(look.id),
      doing: Doing::SellLot {
        outpoint: outpoint.to_string(),
        price,
        seller,
      },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    Ok(self.keep_market(
      PlanKind::MarketList,
      terms.to_string(),
      summary,
      vec![described],
      fees,
      fee_rate,
      None,
      false,
      pending,
    ))
  }

  /// Plans buying runes on the Market: lots of `swap.rune`, the cheapest first within `swap.spend` (or until
  /// `swap.want`), or the lots named, in one purchase with each seller's move into their box before it. Judged
  /// (app.rs) against the rune and amount the wallet's own index gives for it and the total the Market quoted, with
  /// the network's part checked against the transaction itself.
  pub async fn plan_market_swap(&self, swap: &Swap, options: &Options) -> Result<Plan> {
    plain_options(options, true)?;
    if swap.spend == 0 {
      return Err(Error::invalid(
        "Say the most you'll pay: a price is more than nothing",
      ));
    }
    if swap.lots.len() > 20 {
      return Err(Error::invalid("One purchase takes at most 20 lots"));
    }
    for lot in &swap.lots {
      if lot.parse::<OutPoint>().is_err() {
        return Err(Error::invalid(format!(
          "\"{lot}\" is not a lot: name one by its coin, txid:vout (from the Market)"
        )));
      }
    }
    let ord = self.chain.ord()?;
    let wanted = swap.rune.trim();
    let rune = ord
      .rune(wanted)
      .await?
      .ok_or_else(|| Error::not_found(format!("No rune {wanted} on {}", ord.base())))?;
    let name = rune.entry.spaced_rune.clone();
    let divisibility = rune.entry.divisibility;
    let want = swap
      .want
      .as_deref()
      .map(|want| crate::runes::parse_amount(want, divisibility, &name))
      .transpose()?;
    let info = self.market_info().await?;
    let origin = info.origin.clone();
    let wallet = self.planner()?;
    // a purchase of lots puts no coins in front: the two small ones stay for the purchases that need them
    let (_, funds, to, change) = self.paying(&wallet, options, swap.spend, false).await?;
    let url = format!("{origin}/api/quote/swap");
    let mut ask = json!({ "rune": name, "spend": swap.spend,
      "purse": { "front": [], "funds": funds, "to": to, "change": change } });
    if let Some(want) = want {
      ask["want"] = want.to_string().into();
    }
    if !swap.lots.is_empty() {
      ask["lots"] = json!(swap.lots);
    }
    let quote = self.market_post(&origin, "/api/quote/swap", &ask).await?;
    let number = |key: &str| quote[key].as_u64().ok_or_else(|| bad_reply(&url, key));
    let (price, network, total) = (number("price")?, number("network")?, number("total")?);
    let amount = quote["amount"]
      .as_str()
      .and_then(|amount| amount.parse::<u128>().ok())
      .ok_or_else(|| bad_reply(&url, "amount"))?;
    let lots = quote["lots"]
      .as_array()
      .ok_or_else(|| bad_reply(&url, "lots"))?
      .iter()
      .filter_map(Value::as_str)
      .map(String::from)
      .collect::<Vec<String>>();
    if price.checked_add(network) != Some(total) {
      return Err(Error::Refused(format!(
        "the Market's quote doesn't add up: {price} and {network} for the network, {total} together"
      )));
    }
    if price > swap.spend || (swap.exact && price != swap.spend) {
      return Err(Error::invalid(format!(
        "The Market asks {} LTC for it, not {} LTC: nothing was signed. Plan it again at its price if you agree",
        format_ltc(price),
        format_ltc(swap.spend)
      )));
    }
    if lots.is_empty() || amount == 0 {
      return Err(Error::Refused(
        "the Market's purchase doesn't name its lots".into(),
      ));
    }
    if !swap.lots.is_empty() && {
      let (mut named, mut said) = (swap.lots.clone(), lots.clone());
      named.sort();
      said.sort();
      named != said
    } {
      return Err(Error::Refused(
        "the Market laid out other lots than the ones named".into(),
      ));
    }
    let amount_text = crate::runes::format_amount(amount, divisibility);
    let psbts = psbts_of(&url, &quote)?;
    // the purchase as the wallet will check it: this rune, this amount, for this total; the judge follows the runes
    // by the runestone, from the chain's own facts, and refuses any other amount arriving
    let intent = json!({ "buy": { "get": [],
      "runes": [{ "rune": name, "amount": amount.to_string() }], "pay": total } });
    let look = self.app_look(&origin, psbts.clone(), intent).await?;
    if let Some(why) = look.view["refused"].as_str() {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    if look.view["does"] != "buy" || look.view["amount"].as_u64() != Some(total) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(
        "what the Market laid out isn't what it quoted".into(),
      ));
    }
    // each seller's move into their box goes first; the purchase, the last, is the wallet's
    let mut txs = Vec::new();
    for psbt in &psbts {
      txs.push(read(psbt)?.tx);
    }
    let (purchase, before) = txs.split_last().expect("one at least");
    let mut made = HashMap::new();
    for tx in before {
      let txid = tx.compute_txid();
      for (vout, output) in tx.output.iter().enumerate() {
        made.insert(OutPoint::new(txid, vout as u32), output.clone());
      }
    }
    let described = self.described(&wallet, purchase, &made, &to).await?;
    let refill = refill(&wallet, &described);
    if described.fee.checked_add(refill) != Some(network) {
      self.app_cancel(&look.id);
      return Err(Error::Refused(format!(
        "the purchase gives the network {} litoshis and puts back {refill} into the lots' coin, not the {} the \
         Market quoted",
        described.fee, network
      )));
    }
    let fee_rate = rate(described.fee, described.vsize);
    let label = format!("{} {name}", grouped(&amount_text));
    let mut summary = vec![
      format!(
        "Buy {label} on the Market for {} LTC ({} lot{})",
        format_ltc(price),
        lots.len(),
        if lots.len() == 1 { "" } else { "s" }
      ),
      format!("  market    {origin}"),
      format!("  gets      {label}, to {to}: the runes the lots' coins hold, by the runestone"),
    ];
    if let Some(want) = want
      && want != amount
    {
      summary.push(format!(
        "  wanted    {} {name}: this is what is for sale within {} LTC, in whole lots",
        grouped(&crate::runes::format_amount(want, divisibility)),
        format_ltc(swap.spend)
      ));
    }
    // the runestone is an output of nothing, which pays nobody
    for payment in look.view["payments"].as_array().into_iter().flatten() {
      let amount = payment["amount"].as_u64().unwrap_or(0);
      if amount > 0 {
        summary.push(format!(
          "  pays      {} LTC to {}",
          format_ltc(amount),
          payment["to"].as_str().unwrap_or("?")
        ));
      }
    }
    summary.push(match each(price, &amount_text) {
      Some(each) => format!(
        "  price     {} LTC, about {each} LTC a {name} (to the sellers and the Market, as the Market lays it out)",
        format_ltc(price)
      ),
      None => format!("  price     {} LTC", format_ltc(price)),
    });
    summary.push(format!(
      "  fee       {} litoshis ({} vB at about {fee_rate} lit/vB, the Market's)",
      format_lit(described.fee),
      described.vsize
    ));
    if refill > 0 {
      summary.push(format!(
        "  refill    {} litoshis back into the lots' coin, what their moves into the sale boxes took out",
        format_lit(refill)
      ));
    }
    summary.push(format!("  total     {} litoshis", format_lit(total)));
    let fees = Fees {
      network: described.fee,
      postage: refill,
      payment: price,
      total,
      ..Fees::default()
    };
    let pending = Pending {
      origin,
      id: lots.join(","),
      ask: Some(look.id),
      doing: Doing::Swap { lots },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    let picked = options
      .coins
      .as_ref()
      .is_some_and(|coins| !coins.is_empty());
    Ok(self.keep_market(
      PlanKind::MarketBuy,
      described.txid.clone(),
      summary,
      vec![described],
      fees,
      fee_rate,
      None,
      picked,
      pending,
    ))
  }

  /// Plans bringing `thing` home from the sale box it waits in after a purchase that died (asks.rs, boxed_coins): the
  /// box's coin to the wallet's inscription address, signed by the wallet's key alone (the box's key path, which needs
  /// no co-signer), its fee out of the thing's own coin at the fee rate now. When the Market can't be reached and the
  /// way back signed with the sale is kept, that is sent instead, as signed. Either ends the sale: the coin it sells is
  /// spent.
  pub async fn plan_market_home(&self, thing: &str, options: &Options) -> Result<Plan> {
    if options.postage.is_some()
      || options.destination.is_some()
      || options.tip.is_some()
      || options
        .coins
        .as_ref()
        .is_some_and(|coins| !coins.is_empty())
    {
      return Err(Error::invalid(
        "A thing comes home from its sale box to your inscription address, out of its own coin: only a fee rate may be given",
      ));
    }
    let wallet = self.planner()?;
    let thing = thing.trim();
    let (id, name) = match thing.contains(':') {
      true => (thing.to_string(), None),
      false => self.market_thing_id(thing).await?,
    };
    let label = name.clone().unwrap_or_else(|| id.clone());
    let boxed = self.boxed_coins().await?;
    let coin = boxed
      .iter()
      .find(|coin| coin.outpoint == id || coin.inscriptions.contains(&id))
      .ok_or_else(|| {
        Error::not_found(format!(
          "{label} isn't waiting in a sale box of this wallet's (`noshi coins` marks those boxed)"
        ))
      })?;
    let sale = self
      .boxed_sales()?
      .into_iter()
      .find(|sale| sale.place.as_deref() == Some(coin.address.as_str()))
      .ok_or_else(|| Error::bug("a boxed coin without its sale"))?;
    let cosigner = sale
      .cosigner
      .as_deref()
      .and_then(|key| key.parse::<XOnlyPublicKey>().ok())
      .ok_or_else(|| Error::bug("a sale box without its co-signer"))?;
    let outpoint = coin
      .outpoint
      .parse::<OutPoint>()
      .map_err(|_| Error::bug("a boxed coin that isn't an outpoint"))?;
    let fact = self
      .chain()
      .fact(outpoint)
      .await?
      .ok_or_else(|| Error::Stale(format!("the coin {outpoint} was spent")))?;
    let home = inscription_address(&wallet);
    let answering = self.market_info().await.is_ok();
    let kept_back = sale
      .back
      .as_deref()
      .and_then(|hex| deserialize_hex::<Transaction>(hex).ok())
      .filter(|back| {
        back.input.len() == 1 && back.input[0].previous_output == outpoint && back.output.len() == 1
      });
    let (tx, signed) = match kept_back {
      Some(back) if !answering => (back, true),
      _ => {
        let script = script_for(&home, self.network())?;
        let mut tx = Transaction {
          version: Version::TWO,
          lock_time: LockTime::ZERO,
          input: vec![TxIn {
            previous_output: outpoint,
            script_sig: ScriptBuf::new(),
            sequence: Sequence::ENABLE_RBF_NO_LOCKTIME,
            witness: Witness::new(),
          }],
          output: vec![TxOut {
            value: fact.output.value,
            script_pubkey: script,
          }],
        };
        let fee_rate = self.fee_rate(options).await?;
        let fee = (fee_rate * key_spend_vsize(&tx) as f64).ceil() as u64;
        let value = fact
          .output
          .value
          .to_sat()
          .checked_sub(fee)
          .filter(|value| *value >= crate::address::dust_limit(&tx.output[0].script_pubkey));
        let Some(value) = value else {
          return Err(Error::invalid(format!(
            "{label}'s coin holds {} litoshis, too little to pay {fee} for its way home",
            fact.output.value.to_sat()
          )));
        };
        tx.output[0].value = Amount::from_sat(value);
        (tx, false)
      }
    };
    let to = shown(&tx.output[0].script_pubkey, self.network());
    if wallet.owns(&to).is_none() {
      self.wallet_addresses(&wallet)?;
      if wallet.owns(&to).is_none() {
        return Err(Error::Refused(
          "the way back kept with the sale doesn't come to this wallet".into(),
        ));
      }
    }
    let mut made = HashMap::new();
    made.insert(outpoint, fact.output.clone());
    let mut described = self.described(&wallet, &tx, &made, &to).await?;
    described.vsize = key_spend_vsize(&tx);
    let fee = described.fee;
    let fee_rate = rate(fee, described.vsize);
    let summary = vec![
      format!("Take {label} home from its sale box"),
      format!(
        "  box       {}: your key's with the Market's, where it waits after a purchase that didn't go through",
        coin.address
      ),
      format!("  to        {to} (yours)"),
      match signed {
        true => {
          "  sends     the way back you signed when you put it up (the Market isn't answering)"
            .into()
        }
        false => {
          "  signs     by your key alone: a sale box is yours to leave without the Market".into()
        }
      },
      "  ends      the sale: the coin it sells is spent, so nobody can buy it any more".into(),
      format!(
        "  fee       {} litoshis ({} vB at about {fee_rate} lit/vB), out of the thing's own coin",
        format_lit(fee),
        described.vsize
      ),
      format!(
        "  total     {} litoshis, from the thing's coin; nothing else of yours",
        format_lit(fee)
      ),
    ];
    let fees = Fees {
      network: fee,
      total: fee,
      ..Fees::default()
    };
    let pending = Pending {
      origin: self.market().unwrap_or_default(),
      id: id.clone(),
      ask: None,
      doing: Doing::Home {
        tx,
        spent: fact.output,
        signed,
        address: sale.address,
        cosigner,
      },
      expires_ms: self.now() + PLAN_LIFETIME_MS,
    };
    Ok(self.keep_market(
      PlanKind::MarketStop,
      described.txid.clone(),
      summary,
      vec![described],
      fees,
      fee_rate,
      name,
      false,
      pending,
    ))
  }

  /// Confirms a market plan (confirm_by hands them here): a purchase or a sale signed as it was judged, judged again
  /// first against the chain as it is now, or a stop's request signed; journaled; then handed to the Market. A
  /// purchase is followed on the chain like any spend; a sale put up or stopped is done once the Market has it.
  pub(crate) async fn confirm_market(&self, plan: &Plan, agent: Option<&str>) -> Result<Operation> {
    self.wallet()?;
    let (prepared, pending) = {
      let mut all = self.prepared.lock().expect("not poisoned");
      let prepared = all
        .get(&plan.id)
        .cloned()
        .ok_or_else(|| Error::UnknownPlan(plan.id.clone()))?;
      if prepared.plan != *plan {
        return Err(Error::Stale("it isn't the plan that was made".into()));
      }
      let pending = self
        .market
        .lock()
        .expect("not poisoned")
        .remove(&plan.id)
        .ok_or_else(|| Error::UnknownPlan(plan.id.clone()))?;
      // taken out, so a second confirm can't send it twice
      all.remove(&plan.id);
      (prepared, pending)
    };
    if self.now() > prepared.expires_ms {
      return Err(Error::Stale("it is more than 30 minutes old".into()));
    }
    if let Doing::Home {
      tx,
      spent,
      signed,
      address,
      cosigner,
    } = &pending.doing
    {
      return self
        .confirm_home(
          plan, &prepared, agent, tx, spent, *signed, address, *cosigner,
        )
        .await;
    }
    let origin = pending.origin.as_str();
    let ask = pending.ask.as_deref().unwrap_or_default();
    let (path, body, txid) = match &pending.doing {
      Doing::Buy => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "id": pending.id, "psbts": encoded(&signed.psbts) });
        (
          "/api/buy",
          body,
          Some(
            signed
              .txid
              .ok_or_else(|| Error::bug("a purchase without its txid"))?,
          ),
        )
      }
      Doing::Sell { price, seller } => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "id": pending.id, "price": price, "seller": seller,
          "psbts": encoded(&signed.psbts) });
        ("/api/sell", body, None)
      }
      Doing::Stop { terms, listing } => {
        let request = self.app_withdraw(origin, terms, listing)?;
        let body = json!({ "id": pending.id, "request": hex::encode(request) });
        ("/api/stop", body, None)
      }
      Doing::ListLtc20 {
        outpoint,
        price,
        seller,
      } => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "outpoint": outpoint, "price": price, "seller": seller,
          "psbts": encoded(&signed.psbts) });
        ("/api/ltc20/list", body, None)
      }
      Doing::BuyLtc20 { outpoints } => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "outpoints": outpoints, "psbts": encoded(&signed.psbts) });
        (
          "/api/ltc20/buy",
          body,
          Some(
            signed
              .txid
              .ok_or_else(|| Error::bug("a purchase without its txid"))?,
          ),
        )
      }
      Doing::CancelLtc20 { outpoint } => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "outpoint": outpoint, "psbts": encoded(&signed.psbts) });
        (
          "/api/ltc20/cancel",
          body,
          Some(
            signed
              .txid
              .ok_or_else(|| Error::bug("a cancel without its txid"))?,
          ),
        )
      }
      Doing::SellLot {
        outpoint,
        price,
        seller,
      } => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "outpoint": outpoint, "price": price, "seller": seller,
          "psbts": encoded(&signed.psbts) });
        ("/api/sell-lot", body, None)
      }
      Doing::Swap { lots } => {
        let signed = self.app_sign(origin, ask).await?;
        let body = json!({ "lots": lots, "psbts": encoded(&signed.psbts) });
        (
          "/api/swap",
          body,
          Some(
            signed
              .txid
              .ok_or_else(|| Error::bug("a purchase without its txid"))?,
          ),
        )
      }
      Doing::Home { .. } => unreachable!("sent by the wallet, above"),
    };

    // the journal first, so the wallet knows of what it signed whatever the Market does with it
    let now = iso_time(self.now());
    let mut record = OperationRecord {
      operation: Operation {
        id: plan.id.clone(),
        kind: plan.kind,
        state: OpState::Signed,
        txids: Vec::new(),
        name: prepared.name.clone(),
        site: None,
        final_height: None,
        error: None,
        money: Some(Money::of(&prepared.plan)),
        signature: None,
        created_at: now.clone(),
        updated_at: now,
      },
      network: self.network().as_str().into(),
      steps: Vec::new(),
      confirmed_height: None,
      agent: agent.map(String::from),
      site_dir: None,
      site_state: None,
    };
    journal::save_operation(self.store(), &record)?;

    let said = self.market_post(origin, path, &body).await;
    let saved = |record: &mut OperationRecord| {
      record.operation.updated_at = iso_time(self.now());
      journal::save_operation(self.store(), record)
    };
    match (said, txid) {
      // the Market adds the seller's signature and its own, which leave the txid as it is
      (Ok(_), Some(txid)) => {
        record.operation.txids = vec![txid];
        record.operation.state = OpState::Revealed;
      }
      (Ok(_), None) => record.operation.state = OpState::Final,
      (Err(err), txid) => {
        let unknown = matches!(
          err,
          Error::Unreachable { .. } | Error::Http { .. } | Error::BadReply { .. }
        );
        match txid {
          // it may have gone out all the same: it is followed on the chain, and its coins stay held for the hold
          Some(txid) if unknown => {
            record.operation.txids = vec![txid];
            record.operation.state = OpState::Revealed;
            saved(&mut record)?;
            return Err(Error::Unreachable {
              url: format!("{origin}{path}"),
              reason: format!(
                "{err}. The purchase may have gone out all the same: noshi activity show {} follows it, and its coins \
                 stay held for 30 minutes",
                plan.id
              ),
            });
          }
          // the Market said no: nothing was paid, and the coins are the wallet's again once the chain says so
          Some(txid) => {
            let _ = self.app_release(origin, &txid).await;
          }
          None => {}
        }
        record.operation.state = OpState::Failed;
        record.operation.error = Some(if unknown {
          format!(
            "{err}. Look at it on the Market: noshi market thing {}",
            pending.id
          )
        } else {
          err.to_string()
        });
        saved(&mut record)?;
        return Err(err);
      }
    }
    saved(&mut record)?;
    Ok(record.operation)
  }
  /// Sends a thing home from its sale box (plan_market_home): signed by the box's key alone when it isn't signed
  /// already, journaled, then sent by the wallet, and followed on the chain like any spend.
  #[allow(clippy::too_many_arguments)]
  async fn confirm_home(
    &self,
    plan: &Plan,
    prepared: &Prepared,
    agent: Option<&str>,
    tx: &Transaction,
    spent: &TxOut,
    signed: bool,
    address: &str,
    cosigner: XOnlyPublicKey,
  ) -> Result<Operation> {
    let mut tx = tx.clone();
    if !signed {
      let wallet = self.wallet()?;
      self.wallet_addresses(&wallet)?;
      let owner = wallet
        .owns(address)
        .and_then(|key| key.pubkey.parse::<XOnlyPublicKey>().ok())
        .ok_or_else(|| Error::invalid(format!("{address} is not an address of this wallet")))?;
      let cosigned = Cosigned { owner, cosigner };
      if cosigned.script() != spent.script_pubkey {
        return Err(Error::Refused(
          "the coin isn't in the sale box this wallet's key makes".into(),
        ));
      }
      sign_out(
        &wallet,
        address,
        &mut tx,
        0,
        std::slice::from_ref(spent),
        &cosigned,
      )?;
    }
    let txid = tx.compute_txid().to_string();
    let now = iso_time(self.now());
    let mut record = OperationRecord {
      operation: Operation {
        id: plan.id.clone(),
        kind: plan.kind,
        state: OpState::Signed,
        txids: Vec::new(),
        name: prepared.name.clone(),
        site: None,
        final_height: None,
        error: None,
        money: Some(Money::of(&prepared.plan)),
        signature: None,
        created_at: now.clone(),
        updated_at: now,
      },
      network: self.network().as_str().into(),
      steps: Vec::new(),
      confirmed_height: None,
      agent: agent.map(String::from),
      site_dir: None,
      site_state: None,
    };
    journal::save_operation(self.store(), &record)?;
    // one the network took without answering counts as sent (send_tx), followed on the chain rather than failed
    let sent = self
      .send_tx(&serialize_hex(&tx), &txid, "the way home")
      .await;
    record.operation.updated_at = iso_time(self.now());
    match sent {
      Ok(_) => {
        record.operation.txids = vec![txid];
        record.operation.state = OpState::Revealed;
        journal::save_operation(self.store(), &record)?;
        Ok(record.operation)
      }
      Err(err) => {
        record.operation.state = OpState::Failed;
        record.operation.error = Some(err.to_string());
        journal::save_operation(self.store(), &record)?;
        Err(err)
      }
    }
  }
}
