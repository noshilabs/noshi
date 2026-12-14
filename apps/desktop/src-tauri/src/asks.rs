// What an app in noshi's frame asks of the wallet (docs/APPS.md, part 3): the commands noshi's side of the channel
// calls (part 4) once a message has come from that frame and that exact origin. Each is ni-core's (asks.rs), with what
// is the app's own here: which apps the person let see the wallet (Connect, once per app), and the mainnet password
// above Settings.confirmAbove for a purchase or an LTC-20 listing's end. Nothing is answered for an app before Connect
// is allowed. The Market's LTC-20 requests come through the same doors: `sign` with a `list`, `cancel` or `buy`
// intent (ni-core judges each against the chain and the index), and `inscribe-transfer`, a plan of the wallet's own
// shown on noshi's sheet and confirmed as every spend is, answered { inscription, outpoint } once it is sent.
//
// No agent reaches these: they are the window's commands alone, not tools of `noshi mcp` (crates/ni-agent).

use {
  crate::{
    desktop::{Desktop, write_json},
    error::{AppError, Result},
    settings::AppSettings,
    shapes::{
      AppAllowRequest, AppCoinsRequest, AppIdRequest, AppInscribeTransferRequest, AppLookRequest,
      AppReleaseRequest, AppReleased, AppRequest, AppSellerRequest, AppSignRequest, AppSigned,
      AppWithdrawRequest, AppWithdrawn, Event, MarketHomeRequest,
    },
  },
  base64::{Engine, engine::general_purpose::STANDARD as BASE64},
  ni_core::{
    asks::{Holdings, Look, Purse, Seller},
    ni::Options,
    plan::Plan,
  },
  serde_json::json,
};

impl Desktop {
  /// The apps let see the account in use: each account has its own (accounts.rs), so an app connected with one sees
  /// nothing of another until it is let see that one too.
  pub(crate) fn connected_apps(&self, settings: &AppSettings) -> Vec<String> {
    match self.other_account() {
      Some(account) => settings
        .account_apps
        .get(&account)
        .cloned()
        .unwrap_or_default(),
      None => settings.apps.clone(),
    }
  }

  /// The account in use when it isn't the keystore's first (whose apps are `apps`, as before accounts).
  fn other_account(&self) -> Option<u32> {
    let ni = self.ni();
    let first = ni_core::keystore::keystore_info(ni.store()).ok()?.account;
    Some(ni.account()).filter(|account| *account != first)
  }

  /// The app may ask, or not.
  fn allowed(&self, app: &str) -> Result<()> {
    if self
      .connected_apps(&self.app_settings())
      .iter()
      .any(|allowed| allowed == app)
    {
      return Ok(());
    }
    Err(AppError::denied(format!(
      "{app} hasn't been let see this account: Connect first"
    )))
  }

  /// The person's answer to Connect: Allow, or forget the app, for the account in use.
  pub async fn app_allow(&self, req: AppAllowRequest) -> Result<()> {
    let mut settings = self.app_settings();
    let apps = match self.other_account() {
      Some(account) => settings.account_apps.entry(account).or_default(),
      None => &mut settings.apps,
    };
    apps.retain(|app| *app != req.app);
    if req.allow {
      apps.push(req.app);
    }
    self.save_app_settings(&settings)
  }

  pub async fn app_connect(&self, req: AppRequest) -> Result<Holdings> {
    self.allowed(&req.app)?;
    Ok(self.ni().app_holdings().await?)
  }

  pub async fn app_coins(&self, req: AppCoinsRequest) -> Result<Purse> {
    self.allowed(&req.app)?;
    Ok(self.ni().app_purse(req.amount).await?)
  }

  /// Getting ready to buy (part 6): the plan that sets two small coins aside, for noshi's own sheet. It is the wallet's
  /// own spend, confirmed as any other (`confirm`, with mainnet's password and the real-money rules), and only for a
  /// wallet the purse says needs them.
  pub async fn app_ready(&self, req: AppCoinsRequest) -> Result<Plan> {
    self.allowed(&req.app)?;
    let ni = self.ni();
    let options = self.options(&ni, None).await?;
    let plan = ni.app_ready(req.amount, &options).await?;
    self.checked(&ni, plan)
  }

  /// The Market's `inscribe-transfer`: the plan that inscribes an LTC-20 transfer for a listing, for noshi's own sheet,
  /// confirmed as every spend is (`confirm`). ni-core reads the app's body the index's way and refuses it unless it is
  /// the transfer asked for, at an address of the wallet's that holds the balance. Its words say what it is for, and
  /// the transfer is kept like one made in Tokens (tokens.rs). Once it is sent, the app is answered with the plan's
  /// inscription (`<reveal txid>i0`) and its outpoint (`<reveal txid>:0`).
  pub async fn app_inscribe_transfer(&self, req: AppInscribeTransferRequest) -> Result<Plan> {
    self.allowed(&req.app)?;
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni
      .app_inscribe_transfer(
        &req.app,
        &req.tick,
        &req.amount,
        &req.address,
        &req.content_type,
        &req.body,
        &options,
      )
      .await?;
    let plan = self.checked(&ni, plan)?;
    Ok(self.listing_transfer(&ni, plan, &req.tick, &req.amount, &req.address))
  }

  pub async fn app_seller(&self, req: AppSellerRequest) -> Result<Seller> {
    self.allowed(&req.app)?;
    Ok(self.ni().app_seller(req.id.as_deref()).await?)
  }

  /// What the wallet makes of what the app handed it: the sheet's view, under an id for its button.
  pub async fn app_look(&self, req: AppLookRequest) -> Result<Look> {
    self.allowed(&req.app)?;
    let psbts = req
      .psbts
      .iter()
      .map(|psbt| BASE64.decode(psbt.trim()))
      .collect::<std::result::Result<Vec<Vec<u8>>, _>>()
      .map_err(|_| AppError::invalid("Not signed: what the app handed over is no transaction"))?;
    Ok(self.ni().app_look(&req.app, psbts, req.intent).await?)
  }

  /// The sheet's Cancel, or the person left the page.
  pub async fn app_cancel(&self, req: AppIdRequest) -> Result<()> {
    self.ni().app_cancel(&req.id);
    Ok(())
  }

  /// The sheet's button: signed only as it was shown, and kept with the app's records.
  pub async fn app_sign(&self, req: AppSignRequest) -> Result<AppSigned> {
    self.allowed(&req.app)?;
    let ni = self.ni();
    let view = ni.app_asking(&req.id).ok_or_else(|| {
      AppError::expired("This is gone: what an app asks waits 30 minutes. Ask again from the app")
    })?;
    // a purchase spends, and so does an LTC-20 listing's end (its fee): over the limit on mainnet either needs the
    // password, as every spend does
    if view["does"] == "buy" {
      let amount = view["amount"].as_u64().unwrap_or(0);
      self.real_money_amount(&ni, amount, req.passphrase).await?;
    } else if view["does"] == "cancel" {
      let fee = view["fee"].as_u64().unwrap_or(0);
      self.real_money_amount(&ni, fee, req.passphrase).await?;
    }
    self.touch();
    let signed = ni.app_sign(&req.app, &req.id).await?;
    let _ = write_json(
      &self.app_path("asks").join(format!("{}.json", req.id)),
      &json!({ "id": req.id, "app": req.app, "network": ni.network().as_str(), "view": signed.view,
        "txid": signed.txid, "signedMs": ni.now_ms() }),
    );
    self.emit(Event::Wallet);
    Ok(AppSigned {
      psbts: signed
        .psbts
        .iter()
        .map(|psbt| BASE64.encode(psbt))
        .collect(),
      txid: signed.txid,
    })
  }

  /// The app says a purchase it was handed signed didn't go out: its coins are the wallet's again only if the chain
  /// says none of them is spent (`released`, and then nothing was paid).
  pub async fn app_release(&self, req: AppReleaseRequest) -> Result<AppReleased> {
    self.allowed(&req.app)?;
    let released = self.ni().app_release(&req.app, &req.txid).await?;
    self.emit(Event::Wallet);
    Ok(AppReleased { released })
  }

  /// The request that stops a sale the app put up from this wallet.
  pub async fn app_withdraw(&self, req: AppWithdrawRequest) -> Result<AppWithdrawn> {
    self.allowed(&req.app)?;
    let request = self.ni().app_withdraw(&req.app, &req.terms, &req.listing)?;
    Ok(AppWithdrawn {
      request: request.iter().map(|byte| format!("{byte:02x}")).collect(),
    })
  }

  /// "Take it home": a thing waiting in its sale box after a purchase that died (Coin.boxed), back to the wallet's
  /// inscription address by its key alone, its fee out of the thing's own coin at the rate asked or the network's
  /// (Settings' limit holds). A plan of the wallet's own, for noshi's sheet, confirmed as every spend is. ni-core names
  /// the thing by its id, or its name; the headline says what the wallet calls it, when the window says.
  pub async fn plan_market_home(&self, req: MarketHomeRequest) -> Result<Plan> {
    let ni = self.ni();
    let fee_rate = self.options(&ni, req.fee_rate).await?.fee_rate;
    let options = Options {
      fee_rate,
      ..Options::default()
    };
    let plan = ni.plan_market_home(req.thing.trim(), &options).await?;
    let plan = self.checked(&ni, plan)?;
    match req
      .label
      .as_deref()
      .map(str::trim)
      .filter(|label| !label.is_empty())
    {
      Some(label) => {
        let mut words = plan.summary.clone();
        if let Some(headline) = words.first_mut() {
          *headline = format!("Take {label} home from its sale box");
        }
        Ok(self.reworded(plan, words))
      }
      None => Ok(plan),
    }
  }
}
