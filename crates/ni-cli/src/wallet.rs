// noshi status, noshi config, noshi wallet …, noshi faucet and noshi coins.

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail},
    spend::{self, Spent},
  },
  ni_core::{
    config::{KEYS, set_config},
    keys::{generate_mnemonic, normalize_phrase},
    keystore::{create_keystore, keystore_exists},
    plan::{format_ltc, parse_ltc},
    send::Amount,
    store::{Clock, SystemClock},
  },
  serde_json::{Map, Value, json},
  std::io::Read,
};

fn or_dash(value: &Value) -> String {
  match value {
    Value::Null => "-".into(),
    Value::String(text) => text.clone(),
    other => other.to_string(),
  }
}

fn lines(value: &Value, width: usize) -> Vec<String> {
  value
    .as_object()
    .map(|map| {
      map
        .iter()
        .map(|(key, value)| format!("{key:<width$}{}", or_dash(value)))
        .collect()
    })
    .unwrap_or_default()
}

/// A height, or what went wrong getting it.
fn height(result: ni_core::Result<Option<u32>>) -> Value {
  match result {
    Ok(height) => json!(height),
    Err(err) => format!("error: {err}").into(),
  }
}

pub async fn status(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let endpoints = ni.endpoints();
  let chain = ni.chain();
  let mut status = json!({
    "network": ni.network(),
    "home": ctx.home.display().to_string(),
    "ord": endpoints.ord,
    "rpc": endpoints.rpc,
    "indexer": endpoints.indexer,
    "esplora": endpoints.esplora,
    "faucet": endpoints.faucet,
    "netview": endpoints.netview,
  });
  if let Some(ord) = &chain.ord {
    status["ordHeight"] = height(ord.blockheight().await);
  }
  if let Some(rpc) = &chain.rpc {
    status["nodeHeight"] = height(rpc.get_block_count().await.map(Some));
  }
  if let Some(indexer) = &chain.ni {
    status["indexerHeight"] = height(
      indexer
        .status()
        .await
        .map(|s| s.and_then(|s| s["height"].as_u64()).map(|h| h as u32)),
    );
  }
  if keystore_exists(ctx.store().as_ref())? {
    let (receive, _) = ni.addresses()?;
    status["address"] = receive.into();
    let account = ni.account_info()?;
    status["account"] = format!("{} ({})", account.index, account.name).into();
  }
  Ok(Done::new(lines(&status, 14), status))
}

/// What config show prints: the home, the network, its servers, the fee rate and where the node's login comes from.
pub fn config_show(ctx: &Ctx) -> Result<Done, Fail> {
  let config = ctx.config()?;
  let e = &config.endpoints;
  let shown = json!({
    "home": ctx.home.display().to_string(),
    "network": config.network,
    "ord": e.ord,
    "rpc": e.rpc,
    "indexer": e.indexer,
    "esplora": e.esplora,
    "faucet": e.faucet,
    "netview": e.netview,
    "feeRate": e.fee_rate,
    // the most fee one transaction may pay, in LTC: the network's maxFee, else Litecoin Core's -maxtxfee default
    "maxFee": ni_core::plan::format_ltc(e.max_fee.unwrap_or(ni_core::tx::MAX_TX_FEE)),
    "market": ni_core::market::origin(ctx.store().as_ref(), config.network)?,
    // the login's source, never the login: "NI_RPC_USER/NI_RPC_PASS" or "cookie <file>"
    "rpcLogin": config.rpc_auth.as_ref().map(|auth| format!("{auth:?}")),
  });
  Ok(Done::new(lines(&shown, 10), shown))
}

pub fn config_set(ctx: &Ctx, key: &str, value: Option<&str>) -> Result<Done, Fail> {
  if !KEYS.contains(&key) {
    return Err(Fail::new(format!(
      "Unknown key \"{key}\" ({})",
      KEYS.join(", ")
    )));
  }
  let network = ctx.network()?;
  set_config(ctx.store().as_ref(), network, key, value.unwrap_or(""))?;
  let mut json = Map::new();
  json.insert(key.into(), value.map(Value::from).unwrap_or(Value::Null));
  Ok(Done::new(
    vec![format!("{key} = {}", value.unwrap_or("(cleared)"))],
    Value::Object(json),
  ))
}

fn created(ctx: &Ctx, address: &str) -> Result<Done, Fail> {
  let network = ctx.network()?;
  let keystore = ctx.keystore_path();
  Ok(Done::new(
    vec![
      format!("Wallet created: {keystore} (encrypted with your passphrase)"),
      format!("Address on {network}: {address}"),
      "Back up its recovery phrase now: run `noshi wallet backup` yourself, in a terminal, and write the words down."
        .into(),
      "Anyone with the phrase can spend this wallet. noshi never prints it anywhere else.".into(),
    ],
    json!({ "keystore": keystore, "network": network, "address": address }),
  ))
}

fn no_wallet_yet(ctx: &Ctx) -> Result<(), Fail> {
  if keystore_exists(ctx.store().as_ref())? {
    return Err(Fail::new(format!(
      "A wallet already exists: {}",
      ctx.keystore_path()
    )));
  }
  Ok(())
}

pub fn create(
  ctx: &Ctx,
  words: &str,
  account: Option<u32>,
  from_stdin: bool,
) -> Result<Done, Fail> {
  let words = match words {
    "12" => 12,
    "24" => 24,
    _ => return Err(Fail::new("--words must be 12 or 24")),
  };
  no_wallet_yet(ctx)?;
  let passphrase = ctx.new_passphrase(from_stdin)?;
  let phrase = zeroize::Zeroizing::new(generate_mnemonic(words)?);
  let network = ctx.network()?;
  let info = create_keystore(
    ctx.store().as_ref(),
    &phrase,
    &passphrase,
    account.unwrap_or(0),
    SystemClock.now_ms(),
  )?;
  created(ctx, info.addresses.get(network))
}

pub async fn import(
  ctx: &Ctx,
  account: Option<u32>,
  discover: bool,
  from_stdin: bool,
) -> Result<Done, Fail> {
  no_wallet_yet(ctx)?;
  let phrase = if from_stdin {
    ctx.stdin_line("recovery phrase")?
  } else if ctx.interactive {
    rpassword::prompt_password("Recovery phrase: ")
      .map(zeroize::Zeroizing::new)
      .map_err(|err| Fail::new(format!("Can't read the phrase: {err}")))?
  } else {
    let mut all = zeroize::Zeroizing::new(String::new());
    std::io::stdin()
      .read_to_string(&mut all)
      .map_err(|err| Fail::new(format!("Can't read the phrase from stdin: {err}")))?;
    all
  };
  let phrase = zeroize::Zeroizing::new(normalize_phrase(&phrase));
  let passphrase = ctx.new_passphrase(from_stdin)?;
  let network = ctx.network()?;
  let info = create_keystore(
    ctx.store().as_ref(),
    &phrase,
    &passphrase,
    account.unwrap_or(0),
    SystemClock.now_ms(),
  )?;
  let mut done = created(ctx, info.addresses.get(network))?;
  if !discover {
    return Ok(done);
  }
  // a restore: the accounts after the first that hold anything come back too (BIP-44 discovery); a network that
  // doesn't answer leaves them for `noshi wallet account add`
  match ctx.ni()?.discover_accounts(&passphrase).await {
    Ok(found) if found.is_empty() => {}
    Ok(found) => {
      done.lines.push(format!(
        "Found funds at account{} {}: added (noshi wallet account)",
        if found.len() == 1 { "" } else { "s" },
        found.iter().map(u32::to_string).collect::<Vec<_>>().join(", ")
      ));
      done.json["accounts"] = json!(found);
    }
    Err(err) => done.lines.push(format!(
      "Couldn't look for funds at the accounts after the first ({err}); add them with `noshi wallet account add`"
    )),
  }
  Ok(done)
}

/// Every account of the wallet, the one in use marked.
pub fn accounts(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let ni = ctx.ni()?;
  let accounts = ni.accounts()?;
  let width = accounts
    .iter()
    .map(|a| a.name.chars().count())
    .max()
    .unwrap_or(0);
  let lines = accounts
    .iter()
    .map(|a| {
      format!(
        "{} {:<3} {:<width$}  {}",
        if a.index == ni.account() { "*" } else { " " },
        a.index,
        a.name,
        a.address
      )
    })
    .collect();
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "account": ni.account(), "accounts": accounts }),
  ))
}

/// The next account of the phrase, empty.
pub fn add_account(ctx: &Ctx, name: Option<&str>, from_stdin: bool) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let passphrase = ctx.passphrase(from_stdin)?;
  let ni = ctx.ni()?;
  let account = ni.add_account(&passphrase, name)?;
  let added = ni
    .accounts()?
    .into_iter()
    .find(|a| a.index == account)
    .ok_or_else(|| Fail::new("The account wasn't kept"))?;
  Ok(Done::new(
    vec![
      format!("Account {} added: {}", added.index, added.name),
      format!("Address on {}: {}", ni.network(), added.address),
      format!(
        "It starts empty. Use it with `noshi wallet account use {}`, or one command at a time with --account {}.",
        added.index, added.index
      ),
    ],
    json!({ "network": ni.network(), "account": added }),
  ))
}

/// The accounts after the last one that hold anything, added.
pub async fn discover_accounts(ctx: &Ctx, from_stdin: bool) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let passphrase = ctx.passphrase(from_stdin)?;
  let ni = ctx.ni()?;
  let found = ni.discover_accounts(&passphrase).await?;
  let lines = match found.is_empty() {
    true => vec!["Nothing at the next account: no account added".into()],
    false => vec![format!(
      "Found funds at account{} {}: added (noshi wallet account)",
      if found.len() == 1 { "" } else { "s" },
      found
        .iter()
        .map(u32::to_string)
        .collect::<Vec<_>>()
        .join(", ")
    )],
  };
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "added": found }),
  ))
}

/// Puts an account in use.
pub fn use_account(ctx: &Ctx, account: u32) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  ni_core::accounts::use_account(ctx.store().as_ref(), account)?;
  let name = ni_core::accounts::account_name(ctx.store().as_ref(), account)?;
  Ok(Done::new(
    vec![format!(
      "Account {account} ({name}) is in use: the terminal, the app and agents spend from it now"
    )],
    json!({ "account": account, "name": name }),
  ))
}

/// Names an account.
pub fn name_account(ctx: &Ctx, account: u32, name: &str) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  ni_core::accounts::name_account(ctx.store().as_ref(), account, name)?;
  let name = ni_core::accounts::account_name(ctx.store().as_ref(), account)?;
  Ok(Done::new(
    vec![format!("Account {account} is {name}")],
    json!({ "account": account, "name": name }),
  ))
}

fn require_wallet(ctx: &Ctx) -> Result<(), Fail> {
  if !keystore_exists(ctx.store().as_ref())? {
    return Err(
      Fail::new(format!(
        "No wallet at {}: run `noshi wallet create` or `noshi wallet import`",
        ctx.keystore_path()
      ))
      .code("no-wallet"),
    );
  }
  Ok(())
}

pub fn address(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let network = ctx.network()?;
  let (addresses, _) =
    ni_core::keystore::account_addresses(ctx.store().as_ref(), ctx.ni()?.account())?;
  let address = addresses.get(network).to_string();
  Ok(Done::new(
    vec![address.clone()],
    json!({ "network": network, "address": address }),
  ))
}

pub async fn balance(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  let balance = ni.balance().await?;
  let mut lines = vec![format!(
    "spendable     {} LTC",
    format_ltc(balance.spendable)
  )];
  if balance.maturing > 0 {
    lines.push(format!(
      "maturing      {} LTC (mined coins wait 100 blocks)",
      format_ltc(balance.maturing)
    ));
  }
  if balance.frozen > 0 {
    lines.push(format!(
      "frozen        {} LTC (noshi coins thaw <outpoint>)",
      format_ltc(balance.frozen)
    ));
  }
  if balance.held > 0 {
    lines.push(format!(
      "held          {} LTC (for a purchase signed for an app, or the next steps of a publish going out)",
      format_ltc(balance.held)
    ));
  }
  lines.push(format!("inscriptions  {}", balance.inscriptions.len()));
  Ok(Done::new(
    lines,
    json!({
      "network": ni.network(),
      "spendable": balance.spendable,
      "maturing": balance.maturing,
      "inscriptions": balance.inscriptions,
      "frozen": balance.frozen,
      "held": balance.held,
    }),
  ))
}

pub async fn send(ctx: &Ctx, to: &str, amount: &str, spend: &Spend) -> Result<Done, Fail> {
  let amount = match amount {
    "all" => Amount::All,
    text => Amount::Lit(parse_ltc(text)?),
  };
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_send(to, amount, &options).await?;
  let mut json = Map::new();
  json.insert("to".into(), to.into());
  json.insert("amount".into(), plan.fees.payment.into());
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("total".into(), plan.fees.total.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![format!("Sent: {}", plan.id)],
      Value::Object(json),
    )),
  }
}

/// noshi rune balance: what the wallet holds of each rune, and each output holding it; a lot (one rune alone on a coin)
/// is what `noshi market sell <outpoint>` puts up.
pub async fn rune_balance(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let ni = ctx.ni()?;
  let runes = ni.rune_balance().await?;
  let mut lines = Vec::new();
  if runes.is_empty() {
    lines.push("No runes yet.".into());
  }
  for rune in &runes {
    lines.push(format!(
      "{}  {}{}",
      crate::out::escaped(&rune.rune),
      ni_core::plan::grouped(&rune.amount),
      rune
        .symbol
        .map(|symbol| format!(" {}", crate::out::escaped(&symbol.to_string())))
        .unwrap_or_default()
    ));
    for coin in &rune.coins {
      let mut notes = Vec::new();
      if coin.lot {
        notes.push("a lot: noshi market sell <outpoint> <LTC> sells it whole".to_string());
      } else {
        notes.push("with other runes or an inscription: not a lot".into());
      }
      if coin.frozen {
        notes.push(ctx.style.amber("frozen"));
      }
      lines.push(format!(
        "  {}  {:>18}  {}",
        coin.outpoint,
        ni_core::plan::grouped(&coin.amount),
        notes.join(", ")
      ));
    }
  }
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "runes": runes }),
  ))
}

/// An etching of this wallet's in a few lines: where it stands, what it inscribes, its premine and mint, and what to
/// do next while it waits. `noshi rune pending` and the terminal app's Runes screen print these.
pub fn etching_lines(etching: &ni_core::etch::EtchingRecord) -> Vec<String> {
  use ni_core::plan::{OpState, format_bytes, grouped};
  let binary = crate::named::invoked();
  let unit = |amount: &str| match etching.symbol {
    Some(symbol) => format!(
      "{} {}",
      grouped(amount),
      crate::out::escaped(&symbol.to_string())
    ),
    None => format!("{} {}", grouped(amount), etching.rune),
  };
  let standing = match (etching.waiting, etching.depth, etching.mature_at) {
    (true, Some(0), _) | (true, None, _) => {
      "waiting: its commit is in the mempool; the reveal goes 5 blocks after it is mined"
        .to_string()
    }
    (true, Some(depth), Some(at)) if depth >= ni_core::etch::MATURE => {
      format!(
        "waiting: its commit is {depth} blocks deep (mature at block {at}); the reveal goes now"
      )
    }
    (true, Some(depth), Some(at)) => format!(
      "waiting: its commit is {depth} of {} blocks deep; the reveal goes at block {at}",
      ni_core::etch::MATURE
    ),
    _ => match etching.state {
      OpState::Revealed => {
        "revealed: its reveal went out, and etches it once it is in a block".into()
      }
      OpState::Confirmed => "etched: in a block".into(),
      OpState::Final => "etched".into(),
      OpState::Stuck => "stuck: its reveal can't go".into(),
      OpState::Failed => "over: its commit came back".into(),
      other => serde_json::to_value(other)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default(),
    },
  };
  let mut lines = vec![
    format!("{}  {standing}", etching.rune),
    format!("  id        {}", etching.id),
    format!(
      "  inscribes {}i0: {}, {}{}",
      etching.reveal,
      if etching.content_type.is_empty() {
        "no content type"
      } else {
        &etching.content_type
      },
      format_bytes(etching.bytes),
      if etching.parents.is_empty() {
        String::new()
      } else {
        format!(", a child of {}", etching.parents.join(", "))
      }
    ),
  ];
  if etching.premine != "0" {
    lines.push(format!("  premine   {}", unit(&etching.premine)));
  }
  match &etching.mint {
    Some(mint) => lines.push(format!(
      "  mints     {} mint{} of {} each, open to anyone {}",
      mint.cap,
      if mint.cap == 1 { "" } else { "s" },
      unit(&mint.amount),
      mint.window()
    )),
    None => lines.push("  mints     none: the premine is all there is".into()),
  }
  if etching.waiting {
    lines.push(format!(
      "  next      {binary} activity resume {} sends the reveal then; {binary} activity abandon {} gives it up",
      etching.id, etching.id
    ));
  } else if etching.state == OpState::Stuck {
    if let Some(error) = &etching.error {
      lines.push(format!("  why       {error}"));
    }
    lines.push(format!(
      "  next      {binary} activity abandon {} brings its commit's coins back",
      etching.id
    ));
  }
  lines
}

/// noshi rune pending: the etchings waiting for their commit to mature, and any stuck before its reveal, as `ord wallet
/// pending` lists them.
pub async fn rune_pending(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let ni = ctx.ni()?;
  let pending = ni
    .etchings()
    .await?
    .into_iter()
    .filter(|etching| etching.waiting || etching.state == ni_core::plan::OpState::Stuck)
    .collect::<Vec<_>>();
  let mut lines = Vec::new();
  if pending.is_empty() {
    lines.push(format!(
      "No etching is waiting ({} activity lists every operation).",
      crate::named::invoked()
    ));
  }
  for (i, etching) in pending.iter().enumerate() {
    if i > 0 {
      lines.push(String::new());
    }
    lines.extend(etching_lines(etching));
  }
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "etchings": pending }),
  ))
}

/// noshi rune mint: one transaction whose runestone mints `rune` to this wallet, with the postage that stays with it, or
/// `repeat` of them, each paid from the change of the one before (UniSat's repeat mint; ni-core's
/// plan_rune_mint_repeat), followed until all are out or the cap stops them (wallet send's path, step for step: the
/// plan, then --yes).
pub async fn rune_mint(ctx: &Ctx, rune: &str, repeat: u32, spend: &Spend) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_rune_mint_repeat(rune, repeat, &options).await?;
  let mut json = Map::new();
  json.insert("rune".into(), rune.into());
  if repeat > 1 {
    json.insert("repeat".into(), repeat.into());
    json.insert(
      "txids".into(),
      plan
        .txs
        .iter()
        .map(|tx| tx.txid.clone())
        .collect::<Vec<_>>()
        .into(),
    );
  }
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("postage".into(), plan.fees.postage.into());
  json.insert("total".into(), plan.fees.total.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) if repeat > 1 => {
      let mut lines = vec![format!(
        "Minted {rune} {} of {repeat} times: {} and the rest in `{} activity`",
        operation.txids.len(),
        plan.id,
        crate::named::invoked()
      )];
      // a repeat the cap stopped: how far it went, and that the rest were never sent
      if let Some(error) = &operation.error {
        lines.push(format!("  {error}"));
      }
      json.insert("sent".into(), operation.txids.clone().into());
      Ok(Done::new(lines, Value::Object(json)))
    }
    Spent::Sent(_) => Ok(Done::new(
      vec![format!("Minted {rune}: {}", plan.id)],
      Value::Object(json),
    )),
  }
}

/// noshi rune send: each `(address, amount)` of `rune` (in its own units) on an output of its own, in one transaction
/// whose runestone gives each recipient its amount and every other rune of the outputs it spends back to this wallet,
/// as `ord wallet send` does for one and `ord wallet split` (and UniSat's multi-send) for several (wallet send's path,
/// step for step: the plan, then --yes).
pub async fn rune_send(
  ctx: &Ctx,
  rune: &str,
  recipients: &[(String, String)],
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = match recipients {
    [(to, amount)] => ni.plan_rune_send(rune, amount, to, &options).await?,
    _ => ni.plan_rune_send_batch(rune, recipients, &options).await?,
  };
  let mut json = Map::new();
  json.insert("rune".into(), rune.into());
  match recipients {
    [(to, amount)] => {
      json.insert("amount".into(), amount.trim().into());
      json.insert("to".into(), to.trim().into());
    }
    _ => {
      json.insert(
        "recipients".into(),
        recipients
          .iter()
          .map(|(to, amount)| json!({ "to": to.trim(), "amount": amount.trim() }))
          .collect::<Vec<_>>()
          .into(),
      );
    }
  }
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("postage".into(), plan.fees.postage.into());
  json.insert("total".into(), plan.fees.total.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      match recipients {
        [(to, amount)] => vec![format!(
          "Sent {} {rune} to {}: {}",
          amount.trim(),
          to.trim(),
          plan.id
        )],
        _ => std::iter::once(format!(
          "Sent {rune} to {} recipients in one transaction: {}",
          recipients.len(),
          plan.id
        ))
        .chain(recipients.iter().enumerate().map(|(k, (to, amount))| {
          format!("  output {}  {} to {}", k + 2, amount.trim(), to.trim())
        }))
        .collect(),
      },
      Value::Object(json),
    )),
  }
}

/// The recipients of `noshi rune send`: `<address>:<amount>` each, or the one-recipient `<amount> <address>` it always
/// took. An address never holds a colon, nor an amount.
pub fn rune_recipients(args: &[String]) -> Result<Vec<(String, String)>, Fail> {
  if let [amount, to] = args
    && !amount.contains(':')
    && !to.contains(':')
  {
    return Ok(vec![(to.clone(), amount.clone())]);
  }
  args
    .iter()
    .map(|arg| match arg.rsplit_once(':') {
      Some((to, amount)) if !to.trim().is_empty() && !amount.trim().is_empty() => {
        Ok((to.trim().to_string(), amount.trim().to_string()))
      }
      _ => Err(Fail::new(format!(
        "\"{arg}\" is not <address>:<amount> (like ltc1p…:12.5); give one per recipient, or <amount> <address> for one"
      ))),
    })
    .collect()
}

/// noshi rune etch: a new rune, as `ord wallet batch` etches one. The commit goes out now and the reveal, which etches
/// it, once the commit is 5 blocks deep: the operation stays committed until then, and `noshi activity resume <id>`
/// (or the app) sends it.
pub async fn rune_etch(
  ctx: &Ctx,
  mut request: ni_core::etch::EtchRequest,
  file: Option<&std::path::Path>,
  content_type: Option<String>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  if let Some(path) = file {
    request.file = Some(ni_core::etch::EtchFile {
      name: path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned()),
      body: std::fs::read(path).map_err(|err| Fail::new(format!("{}: {err}", path.display())))?,
      content_type,
    });
  }
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_rune_etch(&request, &options).await?;
  let rune = ni_core::etch::spaced_rune(&request.rune)?.to_string();
  let mut json = Map::new();
  json.insert("rune".into(), rune.clone().into());
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("postage".into(), plan.fees.postage.into());
  json.insert("total".into(), plan.fees.total.into());
  json.insert("commit".into(), plan.txs[0].txid.clone().into());
  json.insert("reveal".into(), plan.txs[1].txid.clone().into());
  json.insert("id".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) => {
      json.insert(
        "state".into(),
        serde_json::to_value(operation.state).expect("JSON"),
      );
      Ok(Done::new(
        vec![
          format!("Committed the etching of {rune}: {}", plan.txs[0].txid),
          format!(
            "The reveal {} etches it once the commit is 5 blocks deep (about 15 minutes).",
            plan.txs[1].txid
          ),
          format!("Send it then with: noshi activity resume {}", plan.id),
          format!(
            "Give it up before then with: noshi activity abandon {} (its commit's coins come back)",
            plan.id
          ),
        ],
        Value::Object(json),
      ))
    }
  }
}

pub async fn recover(ctx: &Ctx, rebroadcast: bool, spend: &Spend) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let resent = if rebroadcast {
    ni.rebroadcast().await?
  } else {
    Vec::new()
  };
  let resent_lines = resent
    .iter()
    .map(|txid| format!("Sent the reveal again: {txid}"))
    .collect::<Vec<_>>();
  let plan = match ni.plan_recover(&options).await {
    Ok(plan) => plan,
    Err(ni_core::Error::Invalid(message)) if message.starts_with("Nothing to recover") => {
      let mut lines = resent_lines;
      if lines.is_empty() {
        lines.push("Nothing to recover: every commit in the journal was revealed or swept.".into());
      }
      return Ok(Done::new(
        lines,
        json!({ "resent": resent, "recovered": [] }),
      ));
    }
    Err(err) => return Err(err.into()),
  };
  let tx = &plan.txs[0];
  let mut json = Map::new();
  json.insert(
    "commits".into(),
    tx.inputs
      .iter()
      .map(|input| {
        input
          .outpoint
          .split(':')
          .next()
          .unwrap_or_default()
          .to_string()
      })
      .collect::<Vec<_>>()
      .into(),
  );
  json.insert(
    "amount".into(),
    tx.outputs.iter().map(|o| o.value).sum::<u64>().into(),
  );
  json.insert("fee".into(), tx.fee.into());
  json.insert("txid".into(), plan.id.clone().into());
  json.insert("resent".into(), resent.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let mut lines = vec![format!("Recovered: {}", plan.id)];
      lines.extend(
        plan
          .summary
          .iter()
          .filter(|l| l.starts_with("Waiting: "))
          .cloned(),
      );
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

pub fn backup(ctx: &Ctx) -> Result<Done, Fail> {
  if ctx.json || !ctx.interactive {
    return Err(Fail::new(
      "noshi wallet backup only shows the phrase to a person at a terminal, never to a pipe or an agent",
    ));
  }
  require_wallet(ctx)?;
  let passphrase = ctx.passphrase(false)?;
  let phrase = ni_core::keystore::reveal_mnemonic(ctx.store().as_ref(), &passphrase)?;
  let words = phrase.split(' ').collect::<Vec<_>>();
  println!(
    "Your recovery phrase. Write it on paper, keep it offline, and never type it into a website or a chat:"
  );
  println!();
  for (row, chunk) in words.chunks(4).enumerate() {
    let line = chunk
      .iter()
      .enumerate()
      .map(|(i, word)| format!("{:>2}. {word:<10}", row * 4 + i + 1))
      .collect::<Vec<_>>()
      .join(" ");
    println!("{}", line.trim_end());
  }
  println!();
  Ok(Done::new(Vec::new(), json!({})))
}

pub async fn faucet(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let ni = ctx.ni()?;
  let drip = ni.faucet().await?;
  Ok(Done::new(
    vec![
      format!(
        "Play coins: {} LTC to {}",
        format_ltc(drip.amount),
        drip.address
      ),
      format!("  txid      {}", drip.txid),
      "  They can be spent once the next block is mined (the playground makes one every 30 seconds).".into(),
    ],
    json!({ "txid": drip.txid, "address": drip.address, "amount": drip.amount }),
  ))
}

pub async fn coins(ctx: &Ctx) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let ni = ctx.ni()?;
  let coins = ni.coins().await?;
  let mut lines = Vec::new();
  for coin in &coins {
    let mut notes = Vec::new();
    if !coin.inscriptions.is_empty() {
      notes.push(format!("{} inscription(s)", coin.inscriptions.len()));
    }
    if coin.runes {
      notes.push("runes".into());
    }
    if coin.maturing {
      notes.push("maturing".into());
    }
    if coin.frozen {
      notes.push(ctx.style.amber("frozen"));
    }
    if coin.boxed {
      notes.push(
        ctx
          .style
          .amber("for sale, waiting in its sale box (noshi market home <id> brings it back)"),
      );
    }
    if let Some(label) = &coin.label {
      notes.push(format!("\"{label}\""));
    }
    lines.push(format!(
      "{}  {:>14} LTC  {:>5} conf  {}{}",
      coin.outpoint,
      format_ltc(coin.value),
      coin.confirmations,
      // "held" is a coin a signed purchase holds; the rest that isn't money is kept apart from it
      if coin.spendable {
        ctx.style.green("spendable")
      } else if coin.held {
        ctx.style.dim("held")
      } else {
        ctx.style.dim("kept")
      },
      if notes.is_empty() {
        String::new()
      } else {
        format!("  {}", notes.join(", "))
      }
    ));
  }
  if lines.is_empty() {
    lines.push("No coins yet.".into());
  }
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "coins": coins }),
  ))
}

pub fn freeze(ctx: &Ctx, outpoints: &[String], frozen: bool) -> Result<Done, Fail> {
  if outpoints.is_empty() {
    return Err(Fail::new("Which coins? <txid>:<vout>, from `noshi coins`"));
  }
  let ni = ctx.ni()?;
  for outpoint in outpoints {
    ni.freeze(outpoint, frozen)?;
  }
  let what = if frozen { "Frozen" } else { "Thawed" };
  Ok(Done::new(
    outpoints.iter().map(|o| format!("{what}: {o}")).collect(),
    json!({ if frozen { "frozen" } else { "thawed" }: outpoints }),
  ))
}

pub fn label(ctx: &Ctx, outpoint: &str, text: &str) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  ni.label(outpoint, text)?;
  let label = (!text.trim().is_empty()).then(|| text.trim().to_string());
  Ok(Done::new(
    vec![match &label {
      Some(label) => format!("{outpoint}: \"{label}\""),
      None => format!("{outpoint}: no label"),
    }],
    json!({ "outpoint": outpoint, "label": label }),
  ))
}

/// noshi inscription send: any inscription the wallet holds, its whole output, to an address (ni-core's
/// plan_inscription_send). `with_others` sends along the other inscriptions and runes on its output, which it refuses
/// to move unasked.
pub async fn inscription_send(
  ctx: &Ctx,
  id: &str,
  to: &str,
  with_others: bool,
  spend: &Spend,
) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_inscription_send(
      &ni_core::plans::InscriptionSend {
        id: id.into(),
        to: to.into(),
        with_others,
      },
      &options,
    )
    .await?;
  let moved = plan.txs[0].inputs[0].outpoint.clone();
  let mut json = Map::new();
  json.insert("inscription".into(), id.into());
  json.insert("to".into(), to.into());
  json.insert("output".into(), moved.into());
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Sent: {}", plan.id),
        format!("  {id} belongs to {to} once it is mined."),
      ],
      Value::Object(json),
    )),
  }
}

/// noshi coins split: a coin of money into `into` equal coins, or one coin per amount (LTC) with change back; the
/// coin named, or the largest spendable one.
pub async fn split(
  ctx: &Ctx,
  coin: Option<&str>,
  into: Option<usize>,
  amounts: &[String],
  spend: &Spend,
) -> Result<Done, Fail> {
  let split = match (into, amounts.is_empty()) {
    (Some(n), true) => ni_core::send::Split::Even(n),
    (None, false) => ni_core::send::Split::Amounts(
      amounts
        .iter()
        .map(|amount| parse_ltc(amount))
        .collect::<Result<Vec<_>, _>>()?,
    ),
    _ => {
      return Err(Fail::new(
        "Say how to split it: --into <N> equal coins, or --amount <LTC> for each coin",
      ));
    }
  };
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_split(coin, &split, &options).await?;
  let tx = &plan.txs[0];
  let mut json = Map::new();
  json.insert("coin".into(), tx.inputs[0].outpoint.clone().into());
  json.insert(
    "into".into(),
    tx.outputs
      .iter()
      .enumerate()
      .map(|(vout, o)| json!({ "vout": vout, "value": o.value, "address": o.address }))
      .collect::<Vec<_>>()
      .into(),
  );
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Sent: {}", plan.id),
        format!(
          "  {} new coins, spendable now (`noshi coins` lists them)",
          tx.outputs.len()
        ),
      ],
      Value::Object(json),
    )),
  }
}

/// noshi wallet sign-message: the message (`-` reads it from stdin, all of it) signed with the key of one of the
/// wallet's addresses, the inscription address unless one is given, as BIP-322's simple signature. Shown first, then
/// --yes or a "y", then the passphrase, as a spend is: a signature speaks for whoever holds the address.
pub async fn sign_message(
  ctx: &Ctx,
  message: &str,
  address: Option<String>,
  spend: &Spend,
) -> Result<Done, Fail> {
  require_wallet(ctx)?;
  let message = match message {
    "-" => {
      let mut text = String::new();
      std::io::stdin()
        .read_to_string(&mut text)
        .map_err(|err| Fail::new(format!("Can't read the message from stdin: {err}")))?;
      text
    }
    text => text.to_string(),
  };
  let ni = ctx.ni()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_message_sign(&ni_core::plans::MessageSign {
      message: message.clone(),
      address,
    })
    .await?;
  let signer = plan.summary[0]
    .strip_prefix("Sign a message as ")
    .unwrap_or_default()
    .to_string();
  let mut json = Map::new();
  json.insert("address".into(), signer.clone().into());
  json.insert("message".into(), message.into());
  json.insert("type".into(), "bip322-simple".into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) => {
      let signature = operation.signature.unwrap_or_default();
      json.insert("signature".into(), signature.clone().into());
      Ok(Done::new(
        vec![format!("Signed as {signer} (BIP-322):"), signature],
        Value::Object(json),
      ))
    }
  }
}

/// noshi wallet verify-message: whether a BIP-322 simple signature is the address's over the message (any Taproot
/// address of this network, not only the wallet's).
pub fn verify_message(
  ctx: &Ctx,
  address: &str,
  message: &str,
  signature: &str,
) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let valid = ni_core::message::verify_message(ni.network(), address.trim(), message, signature)?;
  let json = json!({ "address": address.trim(), "valid": valid });
  if !valid {
    let mut fail = Fail::new(format!(
      "Not a signature of {} over that message",
      address.trim()
    ))
    .code("invalid-signature");
    fail.details.insert("valid".into(), false.into());
    return Err(fail);
  }
  Ok(Done::new(
    vec![format!("Valid: {} signed that message", address.trim())],
    json,
  ))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn rune_recipients_each_with_its_amount() {
    let args = |list: &[&str]| list.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let pairs = |list: &[(&str, &str)]| {
      list
        .iter()
        .map(|(to, amount)| (to.to_string(), amount.to_string()))
        .collect::<Vec<_>>()
    };
    // the one-recipient form it always took: amount, then address
    assert_eq!(
      rune_recipients(&args(&["12.5", "rltc1pone"])).unwrap(),
      pairs(&[("rltc1pone", "12.5")])
    );
    assert_eq!(
      rune_recipients(&args(&["rltc1pone:12.5"])).unwrap(),
      pairs(&[("rltc1pone", "12.5")])
    );
    assert_eq!(
      rune_recipients(&args(&["rltc1pone:12.5", "rltc1ptwo:3", "rltc1pone:100"])).unwrap(),
      pairs(&[
        ("rltc1pone", "12.5"),
        ("rltc1ptwo", "3"),
        ("rltc1pone", "100")
      ])
    );
    for bad in [
      args(&["12.5"]),
      args(&["rltc1pone:12.5", "rltc1ptwo"]),
      args(&["rltc1pone:"]),
      args(&[":5"]),
      args(&["12.5", "rltc1pone", "rltc1ptwo:1"]),
    ] {
      let error = rune_recipients(&bad).unwrap_err();
      assert!(
        error.message.contains("is not <address>:<amount>"),
        "{bad:?}: {}",
        error.message
      );
    }
  }
}
