// Plans: every spend is planned by ni-core (nothing signed), shown in the review sheet as ni-core makes it (the same
// JSON agents get, which ui/src/backend/types.ts reads), then confirmed by id. Publishing a site and pointing a name
// at it is one plan: the name's `set` follows the version, funded by its change. A new site's credits go in its root
// and a version's aliases in its tree, as `site publish` writes them.

use {
  crate::{
    desktop::{Desktop, read_json, write_json},
    error::{AppError, Result},
    settings::CONFIRM_ABOVE,
    shapes::{
      ClaimManyRequest, ClaimRequest, Event, InscribeRequest, InscriptionSendRequest,
      MessageSignRequest, NameSetRequest, PlanIdRequest, PlanTipRequest, PublishRequest,
      RecoverRequest, RestoreRequest, RingCreateRequest, RingUpdateRequest, SendAmount,
      SendRequest, SplitRequest, TransferRequest,
    },
    sites::Source,
  },
  base64::{Engine, engine::general_purpose::STANDARD as BASE64},
  ni_core::{
    ni::{Ni, Options},
    plan::{Operation, Plan, PlanKind, TxRole},
    plans::{
      About, Batch, Compression, Inscribe, InscribeFile, InscriptionSend, MessageSign, Metadata,
      NameSet, Publish,
    },
    send::{Amount, Split},
    site::{Pending, SiteState, read_site_dir, read_state, sha256_hex},
    store::FsStore,
  },
  serde_json::Value,
  std::collections::BTreeMap,
  zeroize::Zeroizing,
};

/// What a confirmed plan still has to do in the app.
pub enum After {
  /// a site version: each file's sha256 by id, since ord serves new ones only after their block
  Hashes(Vec<(String, String)>),
  /// a restore: the version's files go back into the folder, and its .ni.json says it is HEAD
  Restore {
    site: String,
    state: SiteState,
    tree: BTreeMap<String, String>,
  },
  /// an LTC-20 transfer inscribed: kept, so Tokens shows it for its second step before the mirror counts it
  Ltc20Transfer {
    inscription: String,
    tick: String,
    amount: String,
  },
  /// several, inscribed at once: each kept as one is, inscription and amount
  Ltc20Transfers {
    tick: String,
    transfers: Vec<(String, String)>,
  },
}

fn non_empty(text: Option<String>) -> Option<String> {
  text.map(|t| t.trim().to_string()).filter(|t| !t.is_empty())
}

fn records(map: serde_json::Map<String, Value>) -> Option<Vec<(String, String)>> {
  let records = map
    .into_iter()
    .map(|(key, value)| {
      let value = value
        .as_str()
        .map_or_else(|| value.to_string(), String::from);
      (key, value)
    })
    .collect::<Vec<_>>();
  (!records.is_empty()).then_some(records)
}

impl Desktop {
  /// The tip for the plan being reviewed (the review sheet's own control): an amount, 0 for none, or None to go back
  /// to the setting's. It lasts until it is set again, which the sheet does as it closes.
  pub async fn set_plan_tip(&self, req: PlanTipRequest) -> Result<()> {
    self.state.lock().expect("not poisoned").plan_tip = req.tip;
    Ok(())
  }

  /// Options from Settings: the fee preset (or the rate given), postage, and the highest fee rate allowed; and the
  /// person's tip (the review sheet's for this plan, else the setting's), only where the network has a tip address.
  pub(crate) async fn options(&self, ni: &Ni, fee_rate: Option<f64>) -> Result<Options> {
    let app = self.app_settings();
    let tip = ni
      .tip_address()
      .and(
        self
          .state
          .lock()
          .expect("not poisoned")
          .plan_tip
          .or(Some(app.tip)),
      )
      .filter(|tip| *tip > 0);
    let rate = match fee_rate {
      Some(rate) => Some(rate),
      None => match app.fees.preset.as_str() {
        "custom" => Some(app.fees.custom_rate),
        "slow" => Some(self.fee_estimates(ni).await.slow),
        "fast" => Some(self.fee_estimates(ni).await.fast),
        _ => None,
      },
    };
    if let Some(rate) = rate
      && rate > app.fees.max_fee_rate
    {
      return Err(AppError::fee_limit(format!(
        "{rate} lit/vB is over your limit of {} lit/vB (Preferences, Fees)",
        app.fees.max_fee_rate
      )));
    }
    Ok(Options {
      fee_rate: rate,
      postage: Some(app.fees.postage),
      coins: None,
      destination: None,
      tip,
    })
  }

  /// A plan as made, unless its fee rate (an estimate) is over the limit in Settings.
  pub(crate) fn checked(&self, ni: &Ni, plan: Plan) -> Result<Plan> {
    let max = self.app_settings().fees.max_fee_rate;
    if plan.fee_rate > max {
      ni.cancel(&plan.id);
      return Err(AppError::fee_limit(format!(
        "The network asks {} lit/vB, over your limit of {max} lit/vB (Preferences, Fees)",
        plan.fee_rate
      )));
    }
    Ok(plan)
  }

  pub async fn plan_name_claim(&self, req: ClaimRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni.plan_name_claim(&req.name, &options).await?;
    self.checked(&ni, plan)
  }

  /// Several names in one commit and reveal; the ones already taken are left out and listed in the plan.
  pub async fn plan_names_claim(&self, req: ClaimManyRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni.plan_names_claim(&req.names, &options).await?;
    self.checked(&ni, plan)
  }

  pub async fn plan_name_set(&self, req: NameSetRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let site = match req.site {
      Some(site) => site,
      None => self
        .name_info(&ni, &req.name)
        .await?
        .and_then(|info| info.set.map(|s| s.site))
        .ok_or_else(|| AppError::invalid(format!("Pick a site to point {} at", req.name)))?,
    };
    let plan = ni
      .plan_name_set(
        &NameSet {
          name: req.name,
          site,
          records: records(req.records),
          registration: None,
        },
        &options,
      )
      .await?;
    self.checked(&ni, plan)
  }

  pub async fn plan_name_transfer(&self, req: TransferRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni.plan_name_transfer(&req.name, &req.to, &options).await?;
    self.checked(&ni, plan)
  }

  pub async fn plan_publish(&self, req: PublishRequest) -> Result<Plan> {
    let entry = self.entry(&req.id)?;
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    // a new site's first version: the webrings picked when it was made, and a remix's credit
    let first = read_state(&entry.path).map_or(true, |state| {
      state.root.is_none() || state.network.as_deref() != Some(ni.network().as_str())
    });
    let rings = req
      .rings
      .filter(|r| !r.is_empty())
      .or_else(|| (first && !entry.rings.is_empty()).then(|| entry.rings.clone()));
    let message = non_empty(req.message).or_else(|| match (&entry.source, first) {
      (Source::Remix { from }, true) => Some(format!("Remixed from {from}")),
      _ => None,
    });
    // a new site's credits, kept in its root for good (Dublin Core, as `site publish --creator …` writes them)
    let credits = req.credits.unwrap_or_default();
    let more = [
      ("creator", credits.creator),
      ("created", credits.created),
      ("source", credits.source),
      ("rights", credits.rights),
    ]
    .into_iter()
    .filter_map(|(key, text)| non_empty(text).map(|text| (key.to_string(), text)))
    .collect::<BTreeMap<_, _>>();
    if !more.is_empty() && !first {
      return Err(AppError::invalid(format!(
        "Credits are written once, in a site's root, and {} is published already",
        entry.title
      )));
    }
    let aliases = req
      .aliases
      .unwrap_or_default()
      .into_iter()
      .filter_map(|(alias, path)| {
        let alias = alias.trim().trim_start_matches('/').to_string();
        (!alias.is_empty()).then(|| (alias, path.trim().trim_start_matches('/').to_string()))
      })
      .collect::<BTreeMap<_, _>>();
    let request = Publish {
      message,
      rings,
      point_name: non_empty(req.point_name),
      about: About {
        more,
        ..About::default()
      },
      aliases,
      // a remix's files are on-chain already: reused, not inscribed again
      known: entry
        .known
        .iter()
        .map(|(hash, id)| (hash.clone(), id.clone()))
        .collect(),
      ..Publish::default()
    };
    let plan = self.checked(
      &ni,
      ni.plan_site_publish_dir(&entry.path, request, &options)
        .await?,
    )?;
    // what each file of the version hashes to, from the folder as it was planned
    if let Ok((files, _)) = read_site_dir(&entry.path) {
      let mut hashes = Vec::new();
      for inscription in &plan.inscriptions {
        if let Some(file) = inscription.path.as_ref().and_then(|p| files.get(p)) {
          hashes.push((inscription.id.clone(), sha256_hex(&file.body)));
        }
      }
      for reused in &plan.reused {
        if let Some(file) = files.get(&reused.path) {
          hashes.push((reused.id.clone(), sha256_hex(&file.body)));
        }
      }
      self
        .state
        .lock()
        .expect("not poisoned")
        .after
        .insert(plan.id.clone(), After::Hashes(hashes));
    }
    Ok(plan)
  }

  pub async fn plan_restore(&self, req: RestoreRequest) -> Result<Plan> {
    let entry = self.entry(&req.id)?;
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let state = read_state(&entry.path)?;
    let root = state
      .root
      .clone()
      .filter(|_| state.network.as_deref() == Some(ni.network().as_str()))
      .ok_or_else(|| {
        AppError::invalid(format!(
          "{} isn't published on {}",
          entry.title,
          ni.network()
        ))
      })?;
    let head = self.head(&ni, &entry).await;
    let version = head
      .versions
      .iter()
      .find(|v| v.number == req.version)
      .ok_or_else(|| AppError::not_found(format!("There is no version {}", req.version)))?;
    let plan = ni
      .plan_site_restore(&root, req.version, None, &options)
      .await?;
    let commit = plan
      .inscriptions
      .first()
      .map(|i| i.id.clone())
      .ok_or_else(|| AppError::internal("The restore plan has no version"))?;
    let reveal = plan
      .txs
      .iter()
      .find(|tx| tx.role == TxRole::Reveal)
      .map(|tx| tx.txid.clone())
      .ok_or_else(|| AppError::internal("The restore plan has no reveal"))?;
    self.state.lock().expect("not poisoned").after.insert(
      plan.id.clone(),
      After::Restore {
        site: entry.id.clone(),
        state: SiteState {
          network: Some(ni.network().as_str().into()),
          root: Some(root),
          commit: Some(commit.clone()),
          files: Some(version.tree.clone()),
          pending: Some(Pending { commit, reveal }),
        },
        tree: version.tree.clone(),
      },
    );
    self.checked(&ni, plan)
  }

  pub async fn plan_ring_create(&self, req: RingCreateRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni
      .plan_ring_create(&req.title, &req.members, None, &options)
      .await?;
    self.checked(&ni, plan)
  }

  pub async fn plan_ring_update(&self, req: RingUpdateRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni
      .plan_ring_update(&req.ring, &req.title, &req.members, &options)
      .await?;
    self.checked(&ni, plan)
  }

  pub async fn plan_inscribe(&self, req: InscribeRequest) -> Result<Plan> {
    let ni = self.ni();
    if req.pointer.is_some_and(|p| p != 0) {
      return Err(AppError::invalid(
        "A pointer isn't something ni-core inscribes yet: leave it at 0",
      ));
    }
    let compression = match req.compression.as_deref() {
      None | Some("none") => None,
      Some("auto" | "br") => Some(Compression::Br),
      Some("gzip") => Some(Compression::Gzip),
      Some(other) => {
        return Err(AppError::invalid(format!(
          "Unknown compression \"{other}\""
        )));
      }
    };
    let mut files = Vec::new();
    for file in req.files {
      let delegate = non_empty(file.delegate);
      let content_type = non_empty(Some(file.content_type));
      files.push(InscribeFile {
        body: BASE64
          .decode(file.base64.trim())
          .map_err(|_| AppError::invalid(format!("{} isn't base64", file.name)))?,
        // a delegate with no content of its own has no type either: a name would give it one
        name: (delegate.is_none() || content_type.is_some()).then_some(file.name),
        content_type,
        compression,
        metadata: req.metadata.clone().map(Metadata::Json),
        delegate,
        ..InscribeFile::default()
      });
    }
    let mut options = self.options(&ni, req.fee_rate).await?;
    options.coins = req.coins.filter(|c| !c.is_empty());
    options.destination = non_empty(req.destination);
    if let Some(postage) = req.postage {
      options.postage = Some(postage);
    }
    let plan = ni
      .plan_inscribe(
        &Inscribe {
          files,
          parents: req.parents.unwrap_or_default(),
          batch: match req.layout.as_deref() {
            Some("together") => Batch::Shared,
            _ => Batch::Separate,
          },
        },
        &options,
      )
      .await?;
    self.checked(&ni, plan)
  }

  pub async fn plan_send(&self, req: SendRequest) -> Result<Plan> {
    let ni = self.ni();
    let amount = match req.amount {
      SendAmount::Lit(lit) => Amount::Lit(lit),
      SendAmount::All(all) if all == "all" => Amount::All,
      SendAmount::All(other) => {
        return Err(AppError::invalid(format!(
          "\"{other}\" is not an amount: litoshis, or \"all\""
        )));
      }
    };
    let mut options = self.options(&ni, req.fee_rate).await?;
    options.coins = req.coins.filter(|c| !c.is_empty());
    let plan = ni.plan_send(&req.to, amount, &options).await?;
    self.checked(&ni, plan)
  }

  /// Any inscription the wallet holds, to an address, as `noshi inscription send` sends it: its whole output, the
  /// fee from money only. The Inscriptions tab's Send.
  pub async fn plan_inscription_send(&self, req: InscriptionSendRequest) -> Result<Plan> {
    let ni = self.ni();
    let mut options = self.options(&ni, req.fee_rate).await?;
    options.coins = req.coins.filter(|c| !c.is_empty());
    let plan = ni
      .plan_inscription_send(
        &InscriptionSend {
          id: req.id,
          to: req.to,
          with_others: req.with_others,
        },
        &options,
      )
      .await?;
    self.checked(&ni, plan)
  }

  /// A coin of money split into several of the wallet's own. The Coins tab's Split.
  pub async fn plan_split(&self, req: SplitRequest) -> Result<Plan> {
    let ni = self.ni();
    let split = match (req.into, req.amounts.filter(|a| !a.is_empty())) {
      (Some(n), None) => Split::Even(n),
      (None, Some(amounts)) => Split::Amounts(amounts),
      _ => {
        return Err(AppError::invalid(
          "Split it into a number of equal coins, or into amounts: one of the two",
        ));
      }
    };
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni.plan_split(req.coin.as_deref(), &split, &options).await?;
    self.checked(&ni, plan)
  }

  /// A message to sign, shown in the review sheet like a spend; confirm gives the signature (Operation.signature).
  pub async fn plan_sign_message(&self, req: MessageSignRequest) -> Result<Plan> {
    Ok(
      self
        .ni()
        .plan_message_sign(&MessageSign {
          message: req.message,
          address: req.address,
        })
        .await?,
    )
  }

  /// Sweeps back the coins of every commit whose reveal can't go through any more (the stuck operation's among
  /// them).
  pub async fn plan_recover(&self, req: RecoverRequest) -> Result<Plan> {
    let ni = self.ni();
    if !ni.operations()?.iter().any(|o| o.id == req.operation_id) {
      return Err(AppError::not_found("There is no such operation"));
    }
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni.plan_recover(&options).await?;
    self.checked(&ni, plan)
  }

  /// Mainnet: a spend over Settings.confirmAbove needs the password with it, which the keystore checks (about a
  /// second); without one, the `passphrase` error, and the interface asks for it.
  pub(crate) async fn real_money(
    &self,
    ni: &Ni,
    plan: &Plan,
    passphrase: Option<String>,
  ) -> Result<()> {
    self
      .real_money_amount(ni, plan.fees.total, passphrase)
      .await
  }

  /// Mainnet, a spend of `amount` litoshis over Settings.confirmAbove: the password, checked against the keystore.
  pub(crate) async fn real_money_amount(
    &self,
    ni: &Ni,
    amount: u64,
    passphrase: Option<String>,
  ) -> Result<()> {
    let above = self.app_settings().confirm_above.unwrap_or(CONFIRM_ABOVE);
    if !ni.network().is_mainnet() || amount <= above {
      return Ok(());
    }
    let Some(passphrase) = passphrase.map(Zeroizing::new) else {
      return Err(AppError::passphrase(format!(
        "This spends {}.{:08} LTC of real money: type your password to confirm it",
        amount / 100_000_000,
        amount % 100_000_000
      )));
    };
    let home = self.home.clone();
    let network = ni.network();
    tokio::task::spawn_blocking(move || {
      ni_core::keystore::open_keystore(&FsStore::new(&home), &passphrase, network).map(|_| ())
    })
    .await
    .map_err(|err| AppError::internal(err.to_string()))??;
    Ok(())
  }

  pub async fn confirm(&self, req: PlanIdRequest) -> Result<Operation> {
    let ni = self.ni();
    let plan = ni.plan(&req.plan_id).ok_or_else(|| {
      AppError::expired(
        "This plan is gone: plans are kept 30 minutes, until they are confirmed. Plan it again",
      )
    })?;
    self.real_money(&ni, &plan, req.passphrase).await?;
    self.touch();
    // a message signed: no transaction, nothing for Activity to follow; the signature goes back to the window alone
    if plan.kind == PlanKind::MessageSign {
      return Ok(ni.confirm(&plan).await?);
    }
    match ni.confirm(&plan).await {
      Ok(operation) => {
        self.confirmed(&ni, &plan, &operation).await;
        Ok(self.ui_operation(operation))
      }
      Err(err) => {
        // part of it went out before a transaction was refused (a version, then a name's set): Activity keeps it
        if let Ok(Some(operation)) = ni.operation(&plan.id)
          && !operation.txids.is_empty()
        {
          self.confirmed(&ni, &plan, &operation).await;
        }
        Err(err.into())
      }
    }
  }

  /// What the app does once a plan is sent: keeps it for Activity (in the app's words, where it has its own),
  /// follows it, and does what it still has to do.
  async fn confirmed(&self, ni: &Ni, plan: &Plan, operation: &Operation) {
    let words = self
      .state
      .lock()
      .expect("not poisoned")
      .words
      .remove(&plan.id);
    let kept = match words {
      Some(summary) => &Plan {
        summary,
        ..plan.clone()
      },
      None => plan,
    };
    let _ = write_json(
      &self
        .app_path("plans")
        .join(format!("{}.json", operation.id)),
      kept,
    );
    self.record_step(operation, None);
    let after = self
      .state
      .lock()
      .expect("not poisoned")
      .after
      .remove(&plan.id);
    match after {
      Some(After::Hashes(hashes)) => {
        let _ = self.save_hashes(&hashes);
      }
      Some(After::Restore { site, state, tree }) => {
        if let Ok(entry) = self.entry(&site) {
          let _ = self.write_tree(ni, &entry, &tree).await;
          let _ = self.write_site_state(&entry, &state);
        }
      }
      Some(After::Ltc20Transfer {
        inscription,
        tick,
        amount,
      }) => {
        let _ = self.keep_transfer(ni, inscription, tick, amount);
      }
      Some(After::Ltc20Transfers { tick, transfers }) => {
        for (inscription, amount) in transfers {
          let _ = self.keep_transfer(ni, inscription, tick.clone(), amount);
        }
      }
      None => {}
    }
    {
      let mut state = self.state.lock().expect("not poisoned");
      state.cache.versions.clear();
      state.cache.names.clear();
      state.cache.owner = None;
    }
    self.requests_changed();
    self.emit(Event::Operation {
      operation: self.ui_operation(operation.clone()),
    });
    self.emit(Event::Wallet);
    self.emit(Event::Sites);
  }

  pub async fn discard_plan(&self, req: PlanIdRequest) -> Result<()> {
    self.ni().cancel(&req.plan_id);
    let mut state = self.state.lock().expect("not poisoned");
    state.after.remove(&req.plan_id);
    state.words.remove(&req.plan_id);
    Ok(())
  }

  /// The plan an operation was confirmed from (ni-core's), as the app kept it.
  pub(crate) fn saved_plan(&self, operation: &str) -> Option<Value> {
    if !operation.bytes().all(|b| b.is_ascii_hexdigit()) {
      return None;
    }
    read_json(&self.app_path("plans").join(format!("{operation}.json")))
      .ok()
      .flatten()
  }
}
