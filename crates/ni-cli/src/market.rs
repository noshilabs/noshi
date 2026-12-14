// The Market from the command line (ni-core's market.rs): what is for sale, one thing, what an address holds as the
// Market sees it, and buying, putting up for sale and stopping a sale, each a plan shown before anything is signed
// and confirmed as every spend is (spend.rs). LTC-20 goes the same way, as UniSat and Magic Eden trade BRC-20: a
// transfer (`noshi ltc20 transfer`) is put up with `sell` and taken off with `stop` (a spend back to itself, with a
// fee), and `sweep` buys up to 20 listings in one transaction. Runes trade as lots, as Magic Eden trades them: a coin
// of one rune, named by its outpoint, is put up with `sell` and stopped with `stop`, and `swap` buys up to 20 lots of
// a rune in one purchase. `home` brings a thing back from its sale box after a purchase that died. Prices are LTC, as
// `noshi wallet send` takes them. The Market is the
// network's `market` config key (or NI_MARKET); text it sends is shown escaped.

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail, escaped},
    spend::{self, Spent},
  },
  clap::Subcommand,
  ni_core::{
    market::{Swap, Sweep},
    plan::{format_ltc, parse_ltc},
  },
  serde_json::{Map, Value, json},
};

#[derive(Subcommand)]
pub enum MarketAction {
  /// The Market set for this network: where it is, its fee and its co-signer
  #[command(after_help = "Example:\n  noshi market info")]
  Info,
  /// What is for sale, the cheapest first
  #[command(
    after_help = "Examples:\n  noshi market things\n  noshi market things --kind domain --new\n  noshi market \
things --collection <id>"
  )]
  Things {
    /// domain, file or all
    #[arg(long)]
    kind: Option<String>,
    /// Only things in this collection (its parent inscription's id)
    #[arg(long, value_name = "ID")]
    collection: Option<String>,
    /// The newest listed first
    #[arg(long)]
    new: bool,
  },
  /// One thing as the Market knows it: its price, owner and what it sold for
  #[command(after_help = "Example:\n  noshi market thing alice.ltc")]
  Thing {
    /// An inscription id, or a name
    thing: String,
  },
  /// What the Market sees at addresses [default: this wallet's own]
  #[command(after_help = "Examples:\n  noshi market holdings\n  noshi market holdings <address>")]
  Holdings {
    /// Addresses to look at [default: this wallet's own]
    addresses: Vec<String>,
  },
  /// Set aside the two small coins a purchase puts in front (once, before the first purchase)
  #[command(after_help = "Example:\n  noshi market ready 0.5")]
  Ready {
    /// The price of what you mean to buy, in LTC
    price: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Buy a thing at the price the Market lists it for
  #[command(
    after_help = "Examples:\n  noshi market buy alice.ltc 0.5\n  noshi market buy <id> 0.5 --dry-run --details\n\nThe \
wallet checks what the Market lays out before you see it: exactly that thing comes to you, and exactly the price and \
the Market's network fee (at most 0.0002 LTC) leave."
  )]
  Buy {
    /// An inscription id, a name (found through your own index), or a lot of runes by its coin (txid:vout)
    thing: String,
    /// The price you agree to, in LTC: refused if the Market asks another
    price: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Put a thing of yours up for sale (again at a new price replaces the old one)
  #[command(
    after_help = "Examples:\n  noshi market sell alice.ltc 0.5\n  noshi market sell <transfer id> 0.09\n\nNothing moves \
until it sells: then the Market sends the thing's move and the purchase together. An LTC-20 transfer (made with \
`noshi ltc20 transfer`, in a block) is listed by your signature over its coin and your payout alone, as UniSat and \
Magic Eden list BRC-20; taking it off later sends it back to you, for a small network fee. A lot of runes is a coin \
of one rune and nothing else, named by its txid:vout (`noshi coins`), sold whole and co-signed as a thing is; \
`noshi rune send` to yourself makes one of the amount you want to sell."
  )]
  Sell {
    /// An inscription id this wallet holds, a name it holds, or a lot of runes by its coin (txid:vout)
    thing: String,
    /// The price, in LTC
    price: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Stop selling a thing you put up
  #[command(
    after_help = "Examples:\n  noshi market stop alice.ltc\n  noshi market stop <transfer id>\n\nA thing's sale ends by \
a request the Market honours; nothing moves. An LTC-20 listing ends only when its transfer's coin is spent: the \
plan sends it back to you, and the network's fee (at most 0.00001 LTC) comes out of that coin."
  )]
  Stop {
    /// An inscription id, a name, or a lot of runes by its coin (txid:vout)
    thing: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Buy LTC-20 on the Market: the cheapest listings first, up to 20 in one transaction
  #[command(
    after_help = "Examples:\n  noshi market sweep nosh 0.35\n  noshi market sweep nosh 0.35 --want 150\n  noshi market \
sweep nosh 0.1 --listing <txid:vout>\n\nThe wallet checks every transfer against the index before you see the plan: \
each waits on its seller's coin, they come to the amount shown, and they land at your address. The price is at most \
what you say; the Market's network fee (at most 0.0002 LTC) comes on top."
  )]
  Sweep {
    /// The token's tick
    tick: String,
    /// The most the tokens may cost, in LTC (the network's fee comes on top)
    spend: String,
    /// How many tokens you want: the cheapest listings until there are that many
    #[arg(long, value_name = "AMOUNT")]
    want: Option<String>,
    /// Buy this listing (its transfer's txid:vout, from the Market); again for more
    #[arg(long = "listing", value_name = "OUTPOINT")]
    listings: Vec<String>,
    #[command(flatten)]
    spend_options: Spend,
  },
  /// Buy runes on the Market: the cheapest lots first, up to 20 in one purchase
  #[command(
    after_help = "Examples:\n  noshi market swap NOSHI•ROCKET 0.2\n  noshi market swap NOSHI•ROCKET 0.2 --want 5000\n  \
noshi market swap NOSHI•ROCKET 0.1 --lot <txid:vout>\n\nLots are bought whole. The wallet follows the runes by the \
purchase's runestone, from your own index, before you see the plan: exactly the amount shown comes to your address, \
and nothing else of yours leaves but the price and the Market's network fee (at most 0.0002 LTC), which comes on top."
  )]
  Swap {
    /// The rune, by name (spacers or not) or id
    rune: String,
    /// The most the lots may cost, in LTC (the network's fee comes on top)
    spend: String,
    /// How much of the rune you want, in its own units: the cheapest lots until there is that much
    #[arg(long, value_name = "AMOUNT")]
    want: Option<String>,
    /// Buy this lot (its coin's txid:vout, from the Market); again for more
    #[arg(long = "lot", value_name = "OUTPOINT")]
    lots: Vec<String>,
    #[command(flatten)]
    spend_options: Spend,
  },
  /// Bring a thing home from its sale box, after a purchase that didn't go through
  #[command(
    after_help = "Example:\n  noshi market home alice.ltc\n\n`noshi coins` marks a thing waiting in its sale box. It is \
yours: your key alone spends the box, so the Market isn't needed. The fee comes out of the thing's own coin. When the \
Market isn't answering, the way back you signed with the sale is sent instead."
  )]
  Home {
    /// An inscription id, a name, or the box's coin (txid:vout)
    thing: String,
    #[command(flatten)]
    spend: Spend,
  },
}

pub async fn run(ctx: &Ctx, action: Option<MarketAction>) -> Result<Done, Fail> {
  match action.unwrap_or(MarketAction::Info) {
    MarketAction::Info => info(ctx).await,
    MarketAction::Things {
      kind,
      collection,
      new,
    } => things(ctx, kind.as_deref(), collection.as_deref(), new).await,
    MarketAction::Thing { thing } => one(ctx, &thing).await,
    MarketAction::Holdings { addresses } => holdings(ctx, &addresses).await,
    MarketAction::Ready { price, spend } => ready(ctx, &price, &spend).await,
    MarketAction::Buy {
      thing,
      price,
      spend,
    } => trade(ctx, Trade::Buy, &thing, Some(&price), &spend).await,
    MarketAction::Sell {
      thing,
      price,
      spend,
    } => trade(ctx, Trade::Sell, &thing, Some(&price), &spend).await,
    MarketAction::Stop { thing, spend } => trade(ctx, Trade::Stop, &thing, None, &spend).await,
    MarketAction::Sweep {
      tick,
      spend,
      want,
      listings,
      spend_options,
    } => sweep(ctx, &tick, &spend, want, listings, &spend_options).await,
    MarketAction::Swap {
      rune,
      spend,
      want,
      lots,
      spend_options,
    } => swap(ctx, &rune, &spend, want, lots, &spend_options).await,
    MarketAction::Home { thing, spend } => trade(ctx, Trade::Home, &thing, None, &spend).await,
  }
}

/// Text from the Market, as a terminal may show it.
fn text(value: &Value) -> String {
  match value {
    Value::Null => "-".into(),
    Value::String(text) => escaped(text),
    other => escaped(&other.to_string()),
  }
}

fn price(value: &Value) -> String {
  value.as_u64().map_or_else(
    || "not for sale".into(),
    |lit| format!("{} LTC", format_ltc(lit)),
  )
}

async fn info(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let info = ni.market_info().await?;
  let lines = vec![
    format!("Market    {}", info.origin),
    format!("network   {}", info.network),
    format!(
      "fee       {}% of the price (it may set it to {}% at most)",
      info.rate as f64 / 100.0,
      info.most as f64 / 100.0
    ),
    format!("cosigner  {}", info.cosigner),
  ];
  Ok(Done::new(lines, serde_json::to_value(&info).expect("JSON")))
}

async fn things(
  ctx: &Ctx,
  kind: Option<&str>,
  collection: Option<&str>,
  newest: bool,
) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let said = ni.market_things(kind, collection, newest).await?;
  let things = said["things"].as_array().cloned().unwrap_or_default();
  let mut lines = vec![format!(
    "For sale on {} ({})",
    text(&said["market"]),
    things.len()
  )];
  if things.is_empty() {
    lines.push("  nothing right now".into());
  }
  for thing in &things {
    lines.push(format!(
      "  {:>16}  {:<6}  {}  {}",
      price(&thing["price"]),
      text(&thing["kind"]),
      text(&thing["label"]),
      ctx.style.dim(&text(&thing["id"]))
    ));
  }
  Ok(Done::new(lines, said))
}

async fn one(ctx: &Ctx, thing: &str) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let said = ni.market_thing(thing).await?;
  let mut lines = vec![
    format!("{}  ({})", text(&said["label"]), text(&said["kind"])),
    format!("  id        {}", text(&said["id"])),
    format!("  price     {}", price(&said["price"])),
    format!(
      "  owner     {}{}",
      text(&said["owner"]),
      said["ownerName"]
        .as_str()
        .map(|name| format!(" ({})", escaped(name)))
        .unwrap_or_default()
    ),
  ];
  if said["pending"] == true {
    lines.push("  pending   a purchase of it is on its way".into());
  }
  if let Some(collection) = said["collection"].as_object() {
    lines.push(format!(
      "  in        {} ({})",
      text(&collection.get("title").cloned().unwrap_or_default()),
      text(&collection.get("id").cloned().unwrap_or_default())
    ));
  }
  for sale in said["sales"].as_array().into_iter().flatten().take(10) {
    lines.push(format!("  sold      {}", price(&sale["price"])));
  }
  if said["price"].is_u64() {
    lines.push(format!(
      "  buy it    noshi market buy {} {}",
      text(&said["id"]),
      format_ltc(said["price"].as_u64().unwrap_or(0))
    ));
  }
  Ok(Done::new(lines, said))
}

async fn holdings(ctx: &Ctx, addresses: &[String]) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let said = ni.market_holdings(addresses).await?;
  let count = |key: &str| said[key].as_array().map_or(0, Vec::len);
  let mut lines = vec![format!(
    "As {} sees {} address(es): {} inscription(s), {} lot(s) of runes, {} LTC-20 balance(s)",
    text(&said["market"]),
    count("addresses"),
    count("things"),
    count("lots"),
    count("ltc20")
  )];
  for thing in said["things"].as_array().into_iter().flatten() {
    lines.push(format!("  {}", text(thing)));
  }
  for lot in said["lots"].as_array().into_iter().flatten() {
    lines.push(format!(
      "  {}  {}",
      text(&lot["label"]),
      ctx.style.dim(&text(&lot["outpoint"]))
    ));
  }
  for token in said["ltc20"].as_array().into_iter().flatten() {
    lines.push(format!(
      "  {}  {}",
      text(&token["tick"]),
      text(&token["available"])
    ));
  }
  Ok(Done::new(lines, said))
}

/// The two small coins, set aside by the wallet's own send (asks.rs, app_ready).
async fn ready(ctx: &Ctx, price: &str, spend: &Spend) -> Result<Done, Fail> {
  let price = parse_ltc(price)?;
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.app_ready(price, &options).await?;
  let mut json = Map::new();
  json.insert("txid".into(), plan.id.clone().into());
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Sent: {}", plan.id),
        "  Ready to buy once it is in a block (a few minutes).".into(),
      ],
      Value::Object(json),
    )),
  }
}

#[derive(Clone, Copy)]
enum Trade {
  Buy,
  Sell,
  Stop,
  Home,
}

/// LTC-20 bought on the Market: its plan, the go-ahead, the passphrase, then the Market.
async fn sweep(
  ctx: &Ctx,
  tick: &str,
  spend: &str,
  want: Option<String>,
  listings: Vec<String>,
  options: &Spend,
) -> Result<Done, Fail> {
  let most = parse_ltc(spend)?;
  let spend_options = spend::options(options)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, options)?;
  let sweep = Sweep {
    tick: tick.into(),
    spend: most,
    want,
    listings,
    exact: false,
  };
  let plan = ni.plan_market_sweep(&sweep, &spend_options).await?;
  let mut json = Map::new();
  json.insert("tick".into(), tick.to_lowercase().into());
  json.insert("plan".into(), plan.id.clone().into());
  json.insert("price".into(), plan.fees.payment.into());
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, options, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) => {
      json.insert("operation".into(), json!(operation));
      Ok(Done::new(
        vec![
          format!("Bought: {}", plan.id),
          format!(
            "  The tokens are yours once it is in a block: noshi ltc20 balance    noshi activity show {}",
            plan.id
          ),
        ],
        Value::Object(json),
      ))
    }
  }
}

/// A purchase of runes: its plan, the go-ahead, the passphrase, then the Market.
async fn swap(
  ctx: &Ctx,
  rune: &str,
  spend: &str,
  want: Option<String>,
  lots: Vec<String>,
  options: &Spend,
) -> Result<Done, Fail> {
  let most = parse_ltc(spend)?;
  let spend_options = spend::options(options)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, options)?;
  let swap = Swap {
    rune: rune.into(),
    spend: most,
    want,
    lots,
    exact: false,
  };
  let plan = ni.plan_market_swap(&swap, &spend_options).await?;
  let mut json = Map::new();
  json.insert("rune".into(), rune.into());
  json.insert("plan".into(), plan.id.clone().into());
  json.insert("price".into(), plan.fees.payment.into());
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, options, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) => {
      json.insert("operation".into(), json!(operation));
      Ok(Done::new(
        vec![
          format!("Bought: {}", plan.id),
          format!(
            "  The runes are yours once it is in a block: noshi rune balance    noshi activity show {}",
            plan.id
          ),
        ],
        Value::Object(json),
      ))
    }
  }
}

/// A purchase, a sale or a stop: its plan, the go-ahead, the passphrase, then the Market.
async fn trade(
  ctx: &Ctx,
  trade: Trade,
  thing: &str,
  price: Option<&str>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let price = price.map(parse_ltc).transpose()?;
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = match trade {
    Trade::Buy => {
      ni.plan_market_buy(thing, price.unwrap_or(0), &options)
        .await?
    }
    Trade::Sell => {
      ni.plan_market_list(thing, price.unwrap_or(0), &options)
        .await?
    }
    Trade::Stop => ni.plan_market_stop(thing, &options).await?,
    Trade::Home => ni.plan_market_home(thing, &options).await?,
  };
  let mut json = Map::new();
  json.insert("thing".into(), thing.into());
  if let Some(price) = price {
    json.insert("price".into(), price.into());
  }
  json.insert("plan".into(), plan.id.clone().into());
  json.insert("total".into(), plan.fees.total.into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) => {
      json.insert("operation".into(), json!(operation));
      let lines = match trade {
        Trade::Buy => vec![
          format!("Bought: {}", plan.id),
          format!(
            "  It is yours once it is in a block: noshi activity show {}",
            plan.id
          ),
        ],
        Trade::Sell => vec![
          "Up for sale.".into(),
          format!("  noshi market thing {thing}    noshi market stop {thing}"),
        ],
        Trade::Stop if !plan.txs.is_empty() => vec![
          format!("Sent: {}", plan.id),
          format!(
            "  Off the market once it is in a block: noshi activity show {}",
            plan.id
          ),
        ],
        Trade::Stop => vec!["Stopped: the Market signs no purchase of it any more.".into()],
        Trade::Home => vec![
          format!("Sent: {}", plan.id),
          format!(
            "  Home once it is in a block: noshi activity show {}",
            plan.id
          ),
        ],
      };
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}
