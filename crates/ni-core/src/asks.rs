// What an app shown in noshi's frame asks of the wallet (docs/APPS.md, part 3), answered here once for every caller
// (the desktop's commands are thin over these). The judge is app.rs's; this is what goes around it in a real wallet:
//
//   holdings   what Connect shows the app: the address things are at, every address of the wallet, its money, the
//              things it holds and the coins of runes it can put up
//   purse      coins to buy with: two small ones to go in front, enough of the rest for the price and the network,
//              and where the thing and the change go; or that there aren't three coins of money yet (`ready` false:
//              noshi makes the two small ones then, APPS.md part 6)
//   seller     the key a thing is sold under (the key of the address it is at: the Market's sale box is built on it)
//              and the address the price is paid to
//   look       what the wallet makes of transactions it is handed (app.rs, `judge`), kept under an id for the sheet
//   sign       the person pressed the sheet's button: the look is taken (it can't be signed twice), the chain is
//              asked again, and only if the wallet makes the same of it as the sheet showed does it sign
//   withdraw   the request that stops a sale this wallet put up (cosign.rs, `withdrawal`); it moves nothing
//   transfer   an LTC-20 transfer inscribed for a listing, the app's body read the index's way first; a plan, shown
//              and confirmed as every spend is
//
// An LTC-20 listing, its end and a purchase of transfers are checked against the index as well as the chain, before
// the sheet shows them and again before signing (`ltc20_refusal`): each transfer named waits on the coin it is said
// to, by the mirror (/ni/api/ltc20-transfer), of the tick and amount said, and a purchase's add up to what it says.
// A thing sold the co-signed way is remembered with its sale box (`Sale`): if a purchase dies after its move is in a
// block, the thing waits there, and the wallet lists it as its own (`boxed_coins`), never as money, until it is sold
// or taken home (market.rs, plan_market_home).
//
// Coins handed to an app are only confirmed money the wallet can vouch for: the judge asks the chain of every coin
// spent, and refuses one that is only in the mempool. A purchase the wallet signed is sent by the app (the Market's
// server adds its co-signature, then sends it), so its coins are held back from the wallet's own spends until they
// are spent, the hold runs out (`HOLD_MS`) or the app says it didn't send it (`release`); after that a spend of the
// wallet's own may use them, which ends that purchase for good. While they are held no other purchase is signed on
// them, and the balance counts them apart. What it would bring in is not counted as on its way: the app may never
// send it.
//
// What the network may take out of an app's transactions (`app_limits`) is the same on every network: the owner's
// figures of 2026-11-29, a ceiling far under the node's own, with the fee itself on the sheet as other wallets show it.
//
//   apps.json   { "<network>": { "held": [{ txid, coins, untilMs }],
//                                "sales": [{ terms, address, app, atMs, coin, cosigner, place, back }] } }

use {
  crate::{
    address::{address_of, dust_limit, script_for},
    addresses::{self, INSCRIPTIONS, inscription_address},
    app::{self, Gathered, Limits, Signing},
    cosign::{place, withdrawal},
    error::{Error, Result},
    keys::{KeyInfo, Wallet},
    ltc20::{Ltc20, same_amount, sum_amounts, transfer_in},
    ni::{Coin, Ni, Options},
    partial::{container, read},
    plan::{Plan, grouped},
    store::{read_json, write_json},
  },
  bitcoin::{
    OutPoint, Txid, Witness,
    consensus::encode::serialize_hex,
    hashes::{Hash, sha256},
  },
  serde::{Deserialize, Serialize},
  serde_json::Value,
  std::collections::{BTreeMap, HashMap, HashSet},
};

pub const APPS: &str = "apps.json";
/// How long a look waits for its sign: as long as a plan waits for its confirm.
const LOOK_MS: u64 = 30 * 60 * 1000;
/// How long a signed purchase's coins are kept from the wallet's own spends.
const HOLD_MS: u64 = 30 * 60 * 1000;
/// The most the network may take out of a purchase, and out of a thing's move into its sale box or back: 0.0002 and
/// 0.00001 LTC, the owner's choice for mainnet too (2026-11-29). At the Market's 2 litoshis a vbyte a purchase took
/// 1,220 on regtest (610 vbytes) and a move takes 222, so many times today's rate still fits.
pub const MOST_FEE: u64 = 20_000;
pub const MOST_MOVE_FEE: u64 = 1_000;

/// What Connect shows the app.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Holdings {
  /// the network the wallet is on (mainnet, testnet, regtest, playground), so an app on another can say so
  pub network: &'static str,
  /// where the wallet's things are (receive(1)): a domain bought comes here
  pub address: String,
  /// the wallet's two accounts in the shape ordinals wallets hand a page (sats-connect's getAccounts): where it is
  /// paid, and where its things are
  pub accounts: Vec<Account>,
  /// money it can spend, in litoshis
  pub balance: u64,
  /// the inscriptions it holds, by id
  pub things: Vec<String>,
  /// every address of the wallet's own a thing or a lot is at, besides the accounts (a page can tell what is the
  /// person's by these, never by where its own index last saw a thing)
  pub things_at: Vec<String>,
  /// its coins holding runes, each a lot it could put up
  pub lots: Vec<Lot>,
  /// the inscriptions among `things` that wait in a sale box of the wallet's after a purchase that didn't go
  /// through: for sale still, and the person's ("For sale, waiting in its sale box")
  #[serde(skip_serializing_if = "Vec::is_empty")]
  pub boxed: Vec<String>,
}

/// One of the wallet's accounts: an address, its key, and what it is for.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
  pub address: String,
  /// the x-only key of the address
  pub public_key: String,
  /// `payment` (receive(0): money comes here) or `ordinals` (receive(1): things come here)
  pub purpose: &'static str,
  pub address_type: &'static str,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Lot {
  pub outpoint: String,
  pub rune: String,
  /// in the rune's smallest unit, as text
  pub amount: String,
}

/// Coins to buy with.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Purse {
  /// three coins of money or more: two to go in front and one at least to pay with
  pub ready: bool,
  /// why not: `confirming`, it would be ready once money of its own on its way is in a block (the two small coins
  /// just made, say: a few minutes); `money`, not enough money to pay the price and the network (no setting up
  /// helps); `coins`, fewer than three (the two small ones are made then, `app_ready`, APPS.md part 6); `held`,
  /// enough but some are held for a purchase already signed (they come back when it is sent, released or 30 minutes
  /// on)
  #[serde(skip_serializing_if = "Option::is_none")]
  pub short: Option<&'static str>,
  /// the money it could pay with now: confirmed, and not held for a purchase
  pub available: u64,
  /// the two smallest, which go in front of the purchase and come back merged
  pub front: Vec<String>,
  /// the largest of the rest, as many as the price and the network take
  pub funds: Vec<String>,
  /// where the thing goes
  pub to: String,
  /// where the change goes
  pub change: String,
}

/// What a thing is sold under.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Seller {
  /// the x-only key of the address the thing is at
  pub key: String,
  /// where the price is paid
  pub to: String,
}

/// What the wallet makes of what it was handed, and the id its sign is asked by.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Look {
  pub id: String,
  /// app.rs's view: does, things, amount, fee, payments, each, refused
  pub view: Value,
}

/// What the sheet's button signed.
#[derive(Clone, Debug, PartialEq)]
pub struct Signed {
  /// the view it was signed for, as the sheet showed it
  pub view: Value,
  /// the transactions back, in the order they were handed over
  pub psbts: Vec<Vec<u8>>,
  /// what the app reports on: a purchase's txid (what it sends, and what its hold is kept by), or a sale's first
  /// terms' txid (what its withdraw is asked by)
  pub txid: Option<String>,
}

/// A look waiting for its sign.
#[derive(Clone, Debug)]
pub(crate) struct Asking {
  app: String,
  psbts: Vec<Vec<u8>>,
  intent: Value,
  view: Value,
  expires_ms: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Kept {
  #[serde(default)]
  held: Vec<HeldBack>,
  #[serde(default)]
  sales: Vec<Sale>,
}

/// A signed purchase's coins of the wallet's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HeldBack {
  txid: String,
  coins: Vec<String>,
  until_ms: u64,
  #[serde(default)]
  app: String,
}

/// A sale this wallet put up: the txid of its terms, the address whose key it was put up under, and which app; and
/// where the thing goes when it sells: the coin it is on now, the co-signer (x-only, hex), the sale box (`place`, the
/// address of the wallet's key with the co-signer's) and the way back out of the box, signed (hex). Sales kept before
/// the box was remembered have none of the four.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sale {
  pub(crate) terms: String,
  pub(crate) address: String,
  pub(crate) app: String,
  at_ms: u64,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub(crate) coin: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub(crate) cosigner: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub(crate) place: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub(crate) back: Option<String>,
}

impl Ni {
  /// What an app's transactions may give the network, on this network.
  pub fn app_limits(&self) -> Result<Limits> {
    Ok(Limits {
      network: self.network(),
      most_fee: MOST_FEE,
      most_move_fee: MOST_MOVE_FEE,
    })
  }

  /// A coin of the wallet's that the transactions spend and a purchase signed before holds: none is signed twice.
  /// Nor one the user froze: the purse leaves those out, and an app that puts one in anyway is not obeyed over them.
  fn promised(&self, psbts: &[Vec<u8>]) -> Result<Option<String>> {
    let now = self.now_ms();
    let kept = self.kept()?;
    let mut txids = Vec::new();
    for psbt in psbts {
      txids.push(read(psbt)?.tx.compute_txid().to_string());
    }
    let spends = app::spends(psbts).map_err(Error::Refused)?;
    let frozen = self.frozen()?;
    if let Some(coin) = spends
      .iter()
      .map(ToString::to_string)
      .find(|spent| frozen.contains(spent))
    {
      return Ok(Some(format!(
        "Not signed: the coin {coin} is frozen; thaw it first (`noshi coins thaw {coin}`)"
      )));
    }
    for spent in &spends {
      let coin = spent.to_string();
      if let Err(err) = self.kept_for_etching(&coin, &coin) {
        return Ok(Some(format!("Not signed: {err}")));
      }
    }
    let live = kept.held.iter().filter(|held| held.until_ms > now);
    let other = live.filter(|held| !txids.contains(&held.txid));
    Ok(other.flat_map(|held| held.coins.iter()).find_map(|coin| {
      spends
        .iter()
        .any(|spent| spent.to_string() == *coin)
        .then(|| {
          format!("Not signed: the coin {coin} is held for a purchase this wallet signed already")
        })
    }))
  }

  /// The app says a purchase it was handed signed didn't go out. Not taken on its word: the chain is asked of each
  /// of the wallet's coins it spends, and only when every one is still unspent are they the wallet's again (`true`:
  /// nothing was paid). `false` when one of them is spent (it may have gone out after all, and the hold stays), or
  /// when no purchase of that app's has that txid.
  pub async fn app_release(&self, app: &str, txid: &str) -> Result<bool> {
    let kept = self.kept()?;
    let Some(held) = kept
      .held
      .iter()
      .find(|held| held.txid == txid && held.app == app)
      .cloned()
    else {
      return Ok(false);
    };
    for coin in &held.coins {
      let outpoint = coin
        .parse()
        .map_err(|_| Error::bug("a held coin that isn't an outpoint"))?;
      if self.chain().fact(outpoint).await?.is_none() {
        return Ok(false);
      }
    }
    let mut kept = self.kept()?;
    kept.held.retain(|other| other.txid != held.txid);
    self.keep_apps(&kept)?;
    Ok(true)
  }

  fn kept(&self) -> Result<Kept> {
    let all = read_json::<BTreeMap<String, Kept>>(self.store(), APPS)?.unwrap_or_default();
    Ok(
      all
        .get(self.network().as_str())
        .cloned()
        .unwrap_or_default(),
    )
  }

  fn keep_apps(&self, kept: &Kept) -> Result<()> {
    let mut all = read_json::<BTreeMap<String, Kept>>(self.store(), APPS)?.unwrap_or_default();
    all.insert(self.network().as_str().into(), kept.clone());
    write_json(self.store(), APPS, &all)
  }

  /// The coins signed purchases hold back, while their hold lasts, and those the next steps of a publish gone out part
  /// way will spend (Ni::waiting_coins).
  pub(crate) fn held_back(&self) -> Result<HashSet<String>> {
    let now = self.now_ms();
    let kept = self.kept()?;
    let live = kept.held.iter().filter(|held| held.until_ms > now);
    let mut held = live
      .flat_map(|held| held.coins.iter().cloned())
      .collect::<HashSet<_>>();
    held.extend(self.waiting_coins()?);
    Ok(held)
  }

  /// Confirmed money the wallet can vouch for, smallest first, held coins among it (the purse leaves those out).
  async fn money(&self) -> Result<Vec<Coin>> {
    let wallet = self.planner()?;
    let addresses = self.wallet_addresses(&wallet)?;
    // the chain's own list of money, which asks the rune server of each coin where the mirror can't say
    let vouched = self.chain().coins(&addresses).await?;
    let vouched = vouched
      .iter()
      .map(|coin| coin.outpoint().to_string())
      .collect::<HashSet<String>>();
    let mut money = self
      .coins()
      .await?
      .into_iter()
      .filter(|coin| (coin.spendable || coin.held) && !coin.settling && coin.confirmations > 0)
      .filter(|coin| vouched.contains(&coin.outpoint))
      .collect::<Vec<Coin>>();
    money.sort_by_key(|coin| (coin.value, coin.outpoint.clone()));
    Ok(money)
  }

  /// What Connect shows the app (no passphrase needed).
  pub async fn app_holdings(&self) -> Result<Holdings> {
    let wallet = self.planner()?;
    let coins = self.coins().await?;
    let balance = coins
      .iter()
      .filter(|coin| coin.spendable && !coin.settling)
      .map(|coin| coin.value)
      .sum();
    let mut things = Vec::new();
    let mut things_at = Vec::new();
    let mut boxed = Vec::new();
    for coin in coins
      .iter()
      .filter(|coin| !coin.inscriptions.is_empty() || coin.runes)
    {
      things.extend(coin.inscriptions.iter().cloned());
      if coin.boxed {
        boxed.extend(coin.inscriptions.iter().cloned());
      }
      if !things_at.contains(&coin.address) {
        things_at.push(coin.address.clone());
      }
    }
    let mut lots = Vec::new();
    for coin in coins.iter().filter(|coin| coin.runes) {
      let Ok(outpoint) = coin.outpoint.parse() else {
        continue;
      };
      // a coin whose runes can't be told is no lot
      let Ok(Some(fact)) = self.chain().fact(outpoint).await else {
        continue;
      };
      lots.extend(fact.runes.into_iter().map(|held| Lot {
        outpoint: coin.outpoint.clone(),
        rune: held.rune,
        amount: held.amount.to_string(),
      }));
    }
    let account = |key: KeyInfo, purpose| Account {
      address: key.address,
      public_key: key.pubkey,
      purpose,
      address_type: "p2tr",
    };
    Ok(Holdings {
      network: self.network().as_str(),
      address: inscription_address(&wallet),
      accounts: vec![
        account(wallet.receive(0), "payment"),
        account(wallet.receive(INSCRIPTIONS), "ordinals"),
      ],
      balance,
      things,
      things_at,
      lots,
      boxed,
    })
  }

  /// Coins to buy something with that costs `amount` litoshis (the network's part not counted).
  pub async fn app_purse(&self, amount: u64) -> Result<Purse> {
    // the most the network may take out of the purchase, as the judge will hold it to
    let most_fee = self.app_limits()?.most_fee;
    let wallet = self.planner()?;
    self.discover(&wallet).await?;
    let held = self.held_back()?;
    let mut money = self.money().await?;
    let all = money.len();
    money.retain(|coin| !held.contains(&coin.outpoint));
    let to = inscription_address(&wallet);
    let change = self.change_address(&wallet)?;
    let available = money.iter().map(|coin| coin.value).sum::<u64>();
    // the price and the most the network may take, from the coins behind the two in front
    let needed = amount.saturating_add(most_fee);
    // money of the wallet's own not in a block yet: what it will have in a few minutes
    let waiting = self
      .coins()
      .await?
      .into_iter()
      .filter(|coin| coin.confirmations == 0 && coin.spendable && !coin.held)
      .map(|coin| coin.value)
      .collect::<Vec<u64>>();
    let ready_now = available >= needed && money.len() >= 3;
    let ready_soon =
      available + waiting.iter().sum::<u64>() >= needed && money.len() + waiting.len() >= 3;
    let short = |why| Purse {
      ready: false,
      short: Some(why),
      available,
      front: Vec::new(),
      funds: Vec::new(),
      to: to.clone(),
      change: change.clone(),
    };
    if !ready_now && ready_soon && !waiting.is_empty() {
      return Ok(short("confirming"));
    }
    // short now only because some of it is held for a purchase just signed: that, not a lack of money
    let held_value = self
      .money()
      .await?
      .iter()
      .filter(|coin| held.contains(&coin.outpoint))
      .map(|coin| coin.value)
      .sum::<u64>();
    if available < needed && held_value > 0 && available + held_value >= needed {
      return Ok(short("held"));
    }
    if available < needed {
      return Ok(short("money"));
    }
    if money.len() < 3 {
      return Ok(short(if all < 3 { "coins" } else { "held" }));
    }
    let front = money.drain(..2).collect::<Vec<Coin>>();
    let mut funds = Vec::new();
    let mut sum = 0u64;
    while sum < needed {
      // enough in all, but not behind the two in front
      let Some(coin) = money.pop() else {
        return Ok(short("money"));
      };
      sum += coin.value;
      funds.push(coin);
    }
    let at = |coins: &[Coin]| coins.iter().map(|coin| coin.outpoint.clone()).collect();
    Ok(Purse {
      ready: true,
      short: None,
      available,
      front: at(&front),
      funds: at(&funds),
      to,
      change,
    })
  }

  /// The plan that gets this wallet ready to buy something that costs `amount`: two small coins set aside (each the
  /// least the network relays to its own address), kept and confirmed like any spend of its own. Only for a wallet
  /// that needs them and could still pay once they are made: never one that is ready, short of money, waiting on a
  /// block, or holding coins for a purchase.
  pub async fn app_ready(&self, amount: u64, options: &Options) -> Result<Plan> {
    let most_fee = self.app_limits()?.most_fee;
    let purse = self.app_purse(amount).await?;
    match purse.short {
      Some("coins") => {}
      None => return Err(Error::invalid("This wallet is ready to buy already")),
      Some("confirming") => {
        return Err(Error::invalid(
          "Some of this wallet's money is still being confirmed: it is ready to buy in a few minutes",
        ));
      }
      Some("held") => {
        return Err(Error::invalid(
          "Some of this wallet's money is held for a purchase just approved: try again in a few minutes",
        ));
      }
      Some(_) => {
        return Err(Error::invalid(
          "This wallet doesn't have enough money to buy this",
        ));
      }
    }
    let wallet = self.planner()?;
    let script = script_for(&wallet.receive(0).address, self.network())?;
    let each = dust_limit(&script);
    let plan = self.plan_ready(each, options).await?;
    // what is left to pay with once the two are made and the network is paid
    if purse.available.saturating_sub(plan.fees.network + 2 * each)
      < amount.saturating_add(most_fee)
    {
      self.cancel(&plan.id);
      return Err(Error::invalid(
        "This wallet doesn't have enough money to set two small coins aside and still pay for this",
      ));
    }
    Ok(plan)
  }

  /// What a thing is sold under: the key of the address it is at (`id`, an inscription of the wallet's), or of the
  /// address things are at when no thing is named; and the address the price is paid to.
  pub async fn app_seller(&self, id: Option<&str>) -> Result<Seller> {
    self.app_limits()?;
    let wallet = self.planner()?;
    let address = match id {
      Some(id) => {
        let at = self.chain().locate(id).await?.address;
        if wallet.owns(&at).is_none() {
          self.wallet_addresses(&wallet)?;
          if wallet.owns(&at).is_none() {
            return Err(Error::invalid(format!("{id} is not in this wallet")));
          }
        }
        at
      }
      None => inscription_address(&wallet),
    };
    let key = wallet
      .owns(&address)
      .ok_or_else(|| Error::bug("the wallet's own address has no key"))?;
    Ok(Seller {
      key: key.pubkey,
      to: wallet.receive(0).address,
    })
  }

  /// The chain's facts for every coin the transactions spend, and the wallet's scripts: what the judge is given.
  async fn gathered(&self, wallet: &Wallet, psbts: &[Vec<u8>]) -> Result<Gathered> {
    let spends = app::spends(psbts).map_err(Error::Refused)?;
    let facts = self.chain().facts(&spends).await?;
    let network = self.network();
    let mut addresses = self.wallet_addresses(wallet)?;
    // the next spend's change, where a purse sends the change
    addresses.push(self.change_address(wallet)?);
    let ours = addresses
      .iter()
      .filter_map(|address| script_for(address, network).ok())
      .collect();
    let mut labels = HashMap::new();
    for fact in facts.values().flatten() {
      for thing in &fact.things {
        if let Ok(Some(ni_protocol::Op::Name { name })) = self.chain().op(&thing.id).await {
          labels.insert(thing.id.clone(), name);
        }
        // an LTC-20 transfer waiting on its coin, by what it moves ("120 nosh"), as LTC-20 wallets name one
        if let Some(waiting) = self.waiting_on(&thing.id, fact.outpoint).await {
          labels.insert(
            thing.id.clone(),
            format!("{} {}", grouped(&waiting.amount), waiting.tick),
          );
        }
      }
    }
    Ok(Gathered {
      facts,
      ours,
      labels,
      // who is paid is shown by address until the app's own addresses are known to noshi (APPS.md, open)
      payees: Vec::new(),
    })
  }

  /// What the wallet makes of transactions `app` hands it, kept for the sheet's button. A look that refuses is kept
  /// too: its sheet shows why, and its sign refuses again.
  pub async fn app_look(&self, app: &str, psbts: Vec<Vec<u8>>, intent: Value) -> Result<Look> {
    let limits = self.app_limits()?;
    let wallet = self.planner()?;
    let gathered = self.gathered(&wallet, &psbts).await?;
    let (mut view, _) =
      app::judge(&wallet, &psbts, &intent, &gathered, limits).map_err(Error::Refused)?;
    if let Some(why) = self.promised(&psbts)? {
      view["refused"] = why.into();
    }
    if view["refused"].is_null()
      && let Some(why) = self.ltc20_refusal(&intent, &psbts, &gathered).await?
    {
      view["refused"] = why.into();
    }
    let now = self.now_ms();
    let mut hash = Vec::new();
    for psbt in &psbts {
      hash.extend(sha256::Hash::hash(psbt).to_byte_array());
    }
    hash.extend(now.to_le_bytes());
    let id = format!("ask-{}", &sha256::Hash::hash(&hash).to_string()[..16]);
    let mut asks = self.asks.lock().expect("not poisoned");
    asks.retain(|_, asking| asking.expires_ms > now);
    asks.insert(
      id.clone(),
      Asking {
        app: app.into(),
        psbts,
        intent,
        view: view.clone(),
        expires_ms: now + LOOK_MS,
      },
    );
    Ok(Look { id, view })
  }

  /// Drops a look without signing.
  pub fn app_cancel(&self, id: &str) -> bool {
    self.asks.lock().expect("not poisoned").remove(id).is_some()
  }

  /// A look waiting for its sign, as the sheet shows it.
  pub fn app_asking(&self, id: &str) -> Option<Value> {
    let now = self.now_ms();
    let asks = self.asks.lock().expect("not poisoned");
    let asking = asks.get(id).filter(|asking| asking.expires_ms > now)?;
    Some(asking.view.clone())
  }

  /// The person pressed the sheet's button for look `id`: the transactions back, signed where they are the
  /// wallet's, and the view they were signed for. Refused when the look is gone or another app's, when the chain
  /// moved on so that the wallet makes something else of it now, or when the wallet won't sign it.
  pub async fn app_sign(&self, app: &str, id: &str) -> Result<Signed> {
    let limits = self.app_limits()?;
    let wallet = self.wallet()?;
    let asking = {
      let mut asks = self.asks.lock().expect("not poisoned");
      match asks.get(id) {
        Some(asking) if asking.app != app => {
          return Err(Error::NotAllowed(format!("{app} didn't ask for that")));
        }
        // taken out, so a second press can't sign it twice
        Some(_) => asks.remove(id).expect("there"),
        None => return Err(Error::UnknownPlan(id.into())),
      }
    };
    if self.now_ms() > asking.expires_ms {
      return Err(Error::Stale("it is more than 30 minutes old".into()));
    }
    if let Some(why) = self.promised(&asking.psbts)? {
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(&why).into(),
      ));
    }
    // never what was looked at before: the chain as it is now
    let gathered = self.gathered(&wallet, &asking.psbts).await?;
    let (view, signing) = app::judge(&wallet, &asking.psbts, &asking.intent, &gathered, limits)
      .map_err(Error::Refused)?;
    if let Some(why) = view["refused"].as_str() {
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(why).into(),
      ));
    }
    // the index, asked again: a transfer sent since the sheet was shown is no longer for sale
    if let Some(why) = self
      .ltc20_refusal(&asking.intent, &asking.psbts, &gathered)
      .await?
    {
      return Err(Error::Refused(
        why.strip_prefix("Not signed: ").unwrap_or(&why).into(),
      ));
    }
    // what people call a thing isn't what it does: a name the mirror couldn't say once is no change
    if unlabeled(&view) != unlabeled(&asking.view) {
      return Err(Error::Stale(
        "what it does changed since it was shown: look at it again".into(),
      ));
    }
    let Some(signing) = signing else {
      return Err(Error::Refused(
        "there is nothing in it this wallet signs".into(),
      ));
    };
    let txid = match &signing {
      Signing::Buy { tx, .. } | Signing::Cancel { tx, .. } => Some(tx.compute_txid().to_string()),
      Signing::Sell { .. } => asking
        .psbts
        .get(1)
        .and_then(|terms| read(terms).ok())
        .map(|terms| terms.tx.compute_txid().to_string()),
      // a listing is no transaction yet: whoever buys it makes one
      Signing::List { .. } => None,
    };
    let remember = self.remembered(&wallet, &asking, &signing)?;
    let psbts = app::sign(&wallet, &asking.psbts, signing, limits).map_err(Error::Refused)?;
    remember(self, &psbts)?;
    Ok(Signed {
      view: asking.view,
      psbts,
      txid,
    })
  }

  /// What signing commits the wallet to, kept once it is signed: a purchase's coins held back and its change
  /// address used; a sale's terms and the address it was put up under, for its withdraw, with its coin, its sale box
  /// and the way back out of it (taken from what was signed). A listing or a cancel of an LTC-20 transfer commits it
  /// to nothing more: its coin holds an inscription, which is never money.
  fn remembered(
    &self,
    wallet: &Wallet,
    asking: &Asking,
    signing: &Signing,
  ) -> Result<impl FnOnce(&Ni, &[Vec<u8>]) -> Result<()> + use<>> {
    let network = self.network();
    let now = self.now_ms();
    let mut held = Vec::new();
    let mut sales: Vec<Sale> = Vec::new();
    let mut change = Vec::new();
    match signing {
      Signing::Buy { tx, spent } => {
        let ours = tx
          .input
          .iter()
          .zip(spent)
          .filter(|(_, out)| {
            address_of(&out.script_pubkey, network).is_some_and(|at| wallet.owns(&at).is_some())
          })
          .map(|(input, _)| input.previous_output.to_string())
          .collect::<Vec<String>>();
        held.push(HeldBack {
          txid: tx.compute_txid().to_string(),
          coins: ours,
          until_ms: now + HOLD_MS,
          app: asking.app.clone(),
        });
        for output in &tx.output {
          let at = address_of(&output.script_pubkey, network).unwrap_or_default();
          change.extend(addresses::change_index(wallet, &at));
        }
      }
      Signing::Sell {
        facts, cosigner, ..
      } => {
        for three in asking.psbts.chunks(3) {
          let [moves, terms, _] = three else {
            continue;
          };
          let (moves, terms) = (read(moves)?, read(terms)?);
          let placed = moves.tx.input.iter().find_map(|input| {
            let fact = facts.iter().find(|f| f.outpoint == input.previous_output)?;
            let at = address_of(&fact.output.script_pubkey, network)?;
            wallet.owns(&at).map(|_| (at, fact))
          });
          if let Some((address, fact)) = placed {
            let place = place(wallet, &fact.output, *cosigner)
              .and_then(|cosigned| address_of(&cosigned.script(), network));
            sales.push(Sale {
              terms: terms.tx.compute_txid().to_string(),
              address,
              app: asking.app.clone(),
              at_ms: now,
              coin: Some(fact.outpoint.to_string()),
              cosigner: Some(cosigner.to_string()),
              place,
              back: None,
            });
          }
        }
      }
      Signing::List { .. } | Signing::Cancel { .. } => {}
    }
    Ok(move |ni: &Ni, signed: &[Vec<u8>]| {
      // the way back out of each box, as signed: the third of each sale's three
      for (sale, three) in sales.iter_mut().zip(signed.chunks(3)) {
        sale.back = three.get(2).and_then(|back| finished(back));
      }
      let mut kept = ni.kept()?;
      kept.held.retain(|held| held.until_ms > now);
      kept.held.extend(held);
      kept
        .sales
        .retain(|sale| !sales.iter().any(|new| new.terms == sale.terms));
      kept.sales.extend(sales);
      ni.keep_apps(&kept)?;
      if !change.is_empty() {
        let mut state = addresses::load(ni.store(), network)?.unwrap_or_default();
        for index in change {
          state.used(index);
        }
        addresses::save(ni.store(), network, &state)?;
      }
      Ok(())
    })
  }

  /// Whether this wallet put up the sale whose terms have txid `terms`, through `app`: what app_withdraw needs.
  pub(crate) fn put_up(&self, app: &str, terms: &str) -> Result<bool> {
    Ok(
      self
        .kept()?
        .sales
        .iter()
        .any(|sale| sale.terms == terms && sale.app == app),
    )
  }

  /// The request that stops a sale `app` put up from this wallet, at the terms with txid `terms`, listed as
  /// `listing` (the 32 bytes, as hex, the Market gave the listing: cosign.rs, withdrawal).
  pub fn app_withdraw(&self, app: &str, terms: &str, listing: &str) -> Result<[u8; 64]> {
    let wallet = self.wallet()?;
    let txid = terms
      .parse::<Txid>()
      .map_err(|_| Error::invalid("That is not the terms of a sale"))?;
    let listing = <[u8; 32]>::try_from(
      bitcoin::hex::FromHex::from_hex(listing)
        .unwrap_or_else(|_: bitcoin::hex::HexToBytesError| Vec::new()),
    )
    .map_err(|_| Error::invalid("That is not a listing's id"))?;
    let kept = self.kept()?;
    let sale = kept
      .sales
      .iter()
      .find(|sale| sale.terms == txid.to_string() && sale.app == app)
      .ok_or_else(|| Error::NotFound("This wallet didn't put that sale up".into()))?;
    self.wallet_addresses(&wallet)?;
    withdrawal(&wallet, &sale.address, txid, &listing)
  }
}

impl Ni {
  /// The LTC-20 transfer waiting on `outpoint` when it is inscription `id`'s own (its genesis output, which the first
  /// spend sends), as the mirror counts it; None for anything else, or when the mirror can't say.
  async fn waiting_on(&self, id: &str, outpoint: OutPoint) -> Option<crate::ltc20::Ltc20Waiting> {
    let (txid, index) = id.split_once('i')?;
    if outpoint.txid.to_string() != txid || outpoint.vout.to_string() != index {
      return None;
    }
    let mirror = self.chain().ni().ok()?;
    let waiting = mirror.ltc20_transfer(&outpoint.to_string()).await.ok()??;
    (waiting.inscription == id).then_some(waiting)
  }

  /// Why the wallet won't sign what an app handed it, by the index: an LTC-20 listing (`list`), its end (`cancel`) or
  /// a purchase of transfers (`buy` with `ltc20`) whose transfers aren't what it says, each asked of the mirror
  /// (/ni/api/ltc20-transfer) for the coin the chain has it on; or a sale (`sell`) that would move a transfer waiting
  /// to be sent into a sale box, which sends its tokens to the box. None when there is nothing to refuse.
  pub(crate) async fn ltc20_refusal(
    &self,
    intent: &Value,
    psbts: &[Vec<u8>],
    gathered: &Gathered,
  ) -> Result<Option<String>> {
    let spends = app::spends(psbts).map_err(Error::Refused)?;
    let coin_of = |id: &str| {
      spends.iter().find_map(|outpoint| {
        let fact = gathered.facts.get(outpoint)?.as_ref()?;
        fact
          .things
          .iter()
          .any(|thing| thing.id == id)
          .then_some(fact.outpoint)
      })
    };
    if intent["sell"].is_object() {
      for outpoint in &spends {
        let Some(Some(fact)) = gathered.facts.get(outpoint) else {
          continue;
        };
        for thing in &fact.things {
          if let Some(waiting) = self.waiting_on(&thing.id, fact.outpoint).await {
            return Ok(Some(format!(
              "Not signed: {} is an LTC-20 transfer of {} {} waiting to be sent, and moving it into a sale box \
               would send its tokens there; list it as LTC-20 instead",
              thing.id,
              grouped(&waiting.amount),
              waiting.tick
            )));
          }
        }
      }
      return Ok(None);
    }
    let (said, ids) = match ["list", "cancel"]
      .into_iter()
      .find(|does| intent[*does].is_object())
    {
      Some(does) => (&intent[does], app_list(&intent[does]["give"])),
      None if intent["buy"]["ltc20"].is_object() => {
        (&intent["buy"], app_list(&intent["buy"]["get"]))
      }
      None => return Ok(None),
    };
    let tick = said["ltc20"]["tick"]
      .as_str()
      .unwrap_or_default()
      .to_lowercase();
    let amount = said["ltc20"]["amount"].as_str().unwrap_or_default();
    if ids.is_empty() {
      return Ok(Some("Not signed: it names no LTC-20 transfer".into()));
    }
    let mut amounts = Vec::new();
    for id in &ids {
      let Some(outpoint) = coin_of(id) else {
        return Ok(Some(format!(
          "Not signed: no coin it spends holds {id}, as the chain has it"
        )));
      };
      let Some(waiting) = self.waiting_on(id, outpoint).await else {
        return Ok(Some(format!(
          "Not signed: the index says no LTC-20 transfer waits on {outpoint} as {id}: it was never one, isn't in a \
           block yet, or was sent already"
        )));
      };
      if waiting.tick.to_lowercase() != tick {
        return Ok(Some(format!(
          "Not signed: {id} is a transfer of {}, not {tick}, by the index",
          waiting.tick
        )));
      }
      amounts.push(waiting.amount);
    }
    let together = sum_amounts(amounts.iter().map(String::as_str));
    if !together
      .as_deref()
      .is_some_and(|together| same_amount(together, amount))
    {
      return Ok(Some(format!(
        "Not signed: by the index it moves {} {tick}, not the {amount} it says",
        together.as_deref().map_or("?".into(), grouped)
      )));
    }
    Ok(None)
  }

  /// How many sales this wallet put up need the thing to stay on `coin` (a co-signed sale's move into its box spends
  /// it): a spend of it ends them, as stopping one says ("move the thing").
  pub(crate) fn sales_on(&self, coin: &str) -> Result<usize> {
    Ok(
      self
        .kept()?
        .sales
        .iter()
        .filter(|sale| sale.coin.as_deref() == Some(coin))
        .count(),
    )
  }

  /// The sales this wallet put up that have a sale box, as kept.
  pub(crate) fn boxed_sales(&self) -> Result<Vec<Sale>> {
    Ok(
      self
        .kept()?
        .sales
        .into_iter()
        .filter(|sale| sale.place.is_some())
        .collect(),
    )
  }

  /// The coins waiting in the wallet's sale boxes (after a purchase that died with its move in a block), as the
  /// index has them: the person's, never money, never spent unasked. A sale is forgotten once the box holds nothing
  /// and the thing's coin is spent in a block: sold, taken home, or moved by the person, which ended it.
  pub(crate) async fn boxed_coins(&self) -> Result<Vec<Coin>> {
    let sales = self.boxed_sales()?;
    let mut coins = Vec::new();
    let mut done = Vec::new();
    for sale in &sales {
      let place = sale.place.as_deref().unwrap_or_default();
      let listed = self.chain().listed(place, "any").await?;
      if listed.is_empty() {
        let Some(coin) = &sale.coin else {
          continue;
        };
        let ord = self.chain().ord()?;
        if ord.output(coin).await?.is_some_and(|output| output.spent) {
          done.push(sale.terms.clone());
        }
        continue;
      }
      for listed in listed {
        let output = listed.output;
        coins.push(Coin {
          outpoint: output.outpoint,
          value: output.value,
          address: place.into(),
          confirmations: output.confirmations,
          inscriptions: output.inscriptions.clone().unwrap_or_default(),
          runes: output.runes.as_ref().is_some_and(|r| !r.is_empty()),
          maturing: false,
          frozen: false,
          held: false,
          label: None,
          spendable: false,
          settling: false,
          boxed: true,
        });
      }
    }
    if !done.is_empty() {
      let mut kept = self.kept()?;
      kept.sales.retain(|sale| !done.contains(&sale.terms));
      self.keep_apps(&kept)?;
    }
    Ok(coins)
  }

  /// An LTC-20 transfer an app asks the wallet to inscribe for a listing (the Market's /api/ltc20/inscribe): `body`
  /// must read the index's way to exactly `tick` and `amount`, at `address`, an address of the wallet's that holds the
  /// balance. The plan is the wallet's own (plan_ltc20, which checks the balance by the index and writes its own body
  /// of the same message), shown and confirmed as every spend is; its reveal puts the transfer alone on output 0, at
  /// `address`. Once it is sent, the app is answered with the inscription (the reveal's txid, i0) and its outpoint.
  #[allow(clippy::too_many_arguments)]
  pub async fn app_inscribe_transfer(
    &self,
    app: &str,
    tick: &str,
    amount: &str,
    address: &str,
    content_type: &str,
    body: &str,
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    if !(content_type.starts_with("text/plain") || content_type.starts_with("application/json")) {
      return Err(Error::Refused(format!(
        "{app} asks for an LTC-20 transfer as {content_type}, which the index doesn't read"
      )));
    }
    let tick = tick.to_lowercase();
    let read = transfer_in(body);
    if !read
      .as_ref()
      .is_some_and(|(said, amt)| *said == tick && same_amount(&amt.to_string(), amount))
    {
      return Err(Error::Refused(format!(
        "what {app} asks to inscribe isn't a transfer of {amount} {tick}, as the index reads it"
      )));
    }
    if wallet.owns(address).is_none() {
      self.wallet_addresses(&wallet)?;
      if wallet.owns(address).is_none() {
        return Err(Error::Refused(format!(
          "{address} is not an address of this wallet"
        )));
      }
    }
    let options = Options {
      destination: Some(address.into()),
      ..options.clone()
    };
    let message = Ltc20::Transfer {
      tick,
      amt: amount.into(),
    };
    self.plan_ltc20(&message, &options).await
  }
}

/// A signed PSBT whose every input carries a key signature, as the transaction it makes (hex): the way back out of a
/// sale box, kept to send if the wallet must bring the thing home without the co-signer.
fn finished(psbt: &[u8]) -> Option<String> {
  let psbt = container(psbt).ok()?;
  let mut tx = psbt.unsigned_tx.clone();
  for (input, signed) in tx.input.iter_mut().zip(&psbt.inputs) {
    input.witness = Witness::from_slice(&[signed.tap_key_sig?.to_vec()]);
  }
  Some(serialize_hex(&tx))
}

/// The ids in a list of them, as an intent gives them.
fn app_list(value: &Value) -> Vec<String> {
  value
    .as_array()
    .into_iter()
    .flatten()
    .filter_map(Value::as_str)
    .map(String::from)
    .collect()
}

/// A view without what people call its things.
fn unlabeled(view: &Value) -> Value {
  let mut view = view.clone();
  for thing in view["things"].as_array_mut().into_iter().flatten() {
    thing["label"] = Value::Null;
  }
  view
}
