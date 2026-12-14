// Names: the ones this wallet claimed (names.json, as the `ni` CLI keeps it, and the claims in its journal), the ones
// it holds by the mirror's owner index, and any name as the mirror resolves it. A claim is `claiming` until it is in a
// block, then `registered`: a name's first inscription holds it for good.

use {
  crate::{
    desktop::Desktop,
    error::{AppError, Result},
    shapes::{Name, NameEvent, NameLookup, NameRequest},
  },
  ni_core::{
    clients::NameInfo,
    ni::Ni,
    plan::{OpState, Operation, PlanKind},
  },
  ni_protocol::normalize_name,
  serde_json::Value,
  std::collections::BTreeMap,
};

pub(crate) fn records_of(info: &NameInfo) -> BTreeMap<String, String> {
  info
    .set
    .as_ref()
    .and_then(|set| set.records.as_ref())
    .map(|records| {
      records
        .iter()
        .map(|(k, v)| {
          (
            k.clone(),
            v.as_str().map_or_else(|| v.to_string(), String::from),
          )
        })
        .collect()
    })
    .unwrap_or_default()
}

impl Desktop {
  /// A name as the mirror resolves it, kept until the next block; None without a mirror (indexer).
  pub(crate) async fn name_info(&self, ni: &Ni, name: &str) -> Result<Option<NameInfo>> {
    if let Some(info) = self
      .state
      .lock()
      .expect("not poisoned")
      .cache
      .names
      .get(name)
    {
      return Ok(info.clone());
    }
    if ni.chain().ni.is_none() {
      return Ok(None);
    }
    let info = ni.name(name).await?;
    self
      .state
      .lock()
      .expect("not poisoned")
      .cache
      .names
      .insert(name.into(), info.clone());
    Ok(info)
  }

  /// What the mirror says this wallet's addresses hold: names, site roots, rings. They are at its inscription address
  /// (receive(1)), and at its receive address when an older `ni` inscribed them.
  pub(crate) async fn owned(&self, ni: &Ni) -> Option<Value> {
    if let Some(owner) = &self.state.lock().expect("not poisoned").cache.owner {
      return Some(owner.clone());
    }
    let api = ni.chain().ni.as_ref()?;
    let (receive, _) = ni.addresses().ok()?;
    let mut owner = api.owner(&receive).await.ok().flatten()?;
    if let Ok(inscriptions) = ni.inscription_address()
      && inscriptions != receive
      && let Ok(Some(more)) = api.owner(&inscriptions).await
    {
      for key in ["names", "sites", "rings"] {
        let held = more[key].as_array().cloned().unwrap_or_default();
        match owner[key].as_array_mut() {
          Some(list) => list.extend(held),
          None => owner[key] = Value::Array(held),
        }
      }
    }
    self.state.lock().expect("not poisoned").cache.owner = Some(owner.clone());
    Some(owner)
  }

  /// The registration a claim inscribes: its plan, kept when it was confirmed.
  fn claimed_id(&self, operation: &str) -> Option<String> {
    let plan = self.saved_plan(operation)?;
    plan["inscriptions"][0]["id"].as_str().map(String::from)
  }

  pub async fn names(&self) -> Result<Vec<Name>> {
    let ni = self.ni();
    let (receive, change) = ni.addresses()?;
    // names go to the inscription address; an older `ni` put them at the receive address
    let own = ni
      .own_addresses()
      .unwrap_or_else(|_| vec![receive.clone(), change.clone()]);
    let claimed = ni.claimed()?;
    let claims = ni
      .operations()?
      .into_iter()
      .filter(|o| o.kind == PlanKind::NameClaim && o.name.is_some())
      .collect::<Vec<_>>();
    let mut wanted = claimed.keys().cloned().collect::<Vec<_>>();
    for claim in &claims {
      let name = claim.name.clone().expect("filtered");
      if !wanted.contains(&name) && !matches!(claim.state, OpState::Failed | OpState::Stuck) {
        wanted.push(name);
      }
    }
    if let Some(owner) = self.owned(&ni).await {
      for name in owner["names"].as_array().into_iter().flatten() {
        if let Some(name) = name["name"].as_str()
          && !wanted.iter().any(|w| w == name)
        {
          wanted.push(name.into());
        }
      }
    }
    let mut out = Vec::new();
    for name in wanted {
      // the newest claim of it, if this wallet made one
      let claim = claims
        .iter()
        .rev()
        .find(|o| o.name.as_deref() == Some(name.as_str()));
      let info = self.name_info(&ni, &name).await.unwrap_or(None);
      let ours = |address: &str| own.iter().any(|a| a == address);
      if let Some(info) = &info
        && info
          .registration
          .owner
          .as_deref()
          .is_some_and(|owner| !ours(owner))
      {
        // claimed here once, held by someone else now (moved, or an earlier claim won)
        continue;
      }
      let state = match (claim.map(|c| c.state), &info) {
        (_, Some(_)) | (Some(OpState::Confirmed | OpState::Final), _) => "registered",
        (Some(OpState::Signed | OpState::Committed | OpState::Revealed), None) => "claiming",
        _ if claimed.contains_key(&name) => "claiming",
        _ => continue,
      };
      out.push(Name {
        registration_id: info
          .as_ref()
          .map(|i| i.registration.id.clone())
          .or_else(|| claimed.get(&name).cloned())
          .or_else(|| claim.and_then(|c| self.claimed_id(&c.id)))
          .unwrap_or_default(),
        owner: info
          .as_ref()
          .and_then(|i| i.registration.owner.clone())
          .unwrap_or_else(|| ni.inscription_address().unwrap_or_else(|_| receive.clone())),
        site: info
          .as_ref()
          .and_then(|i| i.set.as_ref())
          .map(|s| s.site.clone()),
        records: info.as_ref().map(records_of).unwrap_or_default(),
        reveal_height: info.as_ref().and_then(|i| i.registration.height),
        operation_id: claim.filter(|_| state == "claiming").map(|c| c.id.clone()),
        updated_at: claim.map_or_else(|| self.now(), |c| c.updated_at.clone()),
        state,
        name,
      });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
  }

  pub async fn lookup_name(&self, req: NameRequest) -> Result<NameLookup> {
    let name = normalize_name(&req.name).ok_or_else(|| {
      AppError::invalid(format!(
        "\"{}\" can't be a name: label.tld, like alice.ltc",
        req.name
      ))
    })?;
    if let Some(mine) = self.names().await?.into_iter().find(|n| n.name == name) {
      return Ok(NameLookup {
        state: if mine.state == "claiming" {
          "claiming"
        } else {
          "yours"
        },
        owner: Some(mine.owner),
        site: Some(mine.site),
        registration_id: Some(mine.registration_id).filter(|id| !id.is_empty()),
        name,
      });
    }
    let ni = self.ni();
    if ni.chain().ni.is_none() {
      return Err(AppError::invalid(
        "No name mirror for this network: set an indexer in Settings, Network, to look names up",
      ));
    }
    Ok(match self.name_info(&ni, &name).await? {
      None => NameLookup {
        name,
        state: "available",
        owner: None,
        site: None,
        registration_id: None,
      },
      Some(info) => NameLookup {
        state: "taken",
        owner: info.registration.owner.clone(),
        site: Some(info.set.as_ref().map(|s| s.site.clone())),
        registration_id: Some(info.registration.id.clone()),
        name,
      },
    })
  }

  pub async fn name_history(&self, req: NameRequest) -> Result<Vec<NameEvent>> {
    let name = normalize_name(&req.name)
      .ok_or_else(|| AppError::invalid(format!("\"{}\" can't be a name", req.name)))?;
    let ni = self.ni();
    let info = self.name_info(&ni, &name).await.unwrap_or(None);
    let mut events = Vec::new();
    let event = |kind, op: &Operation, txid: Option<&String>, detail: String| NameEvent {
      kind,
      height: None,
      txid: txid.cloned(),
      inscription_id: None,
      detail,
      at: op.updated_at.clone(),
    };
    for op in ni
      .operations()?
      .iter()
      .filter(|o| o.name.as_deref() == Some(name.as_str()))
    {
      match op.kind {
        PlanKind::NameClaim => {
          let mut claim = event("claim", op, op.txids.get(1), "Claim sent".into());
          claim.at = op.created_at.clone();
          claim.inscription_id = self.claimed_id(&op.id);
          events.push(claim);
          if matches!(op.state, OpState::Confirmed | OpState::Final) {
            let mut registered = event(
              "registered",
              op,
              op.txids.get(1),
              "Registered: in a block, so it is yours".into(),
            );
            registered.inscription_id = self.claimed_id(&op.id);
            registered.height = info.as_ref().and_then(|i| i.registration.height);
            events.push(registered);
          }
        }
        PlanKind::NameSet => events.push(event(
          "set",
          op,
          op.txids.last(),
          "Records and site updated".into(),
        )),
        PlanKind::NameTransfer => events.push(event(
          "transfer-out",
          op,
          op.txids.first(),
          "Moved to another address".into(),
        )),
        _ => {}
      }
    }
    if events.is_empty()
      && let Some(info) = info
    {
      events.push(NameEvent {
        kind: "registered",
        height: info.registration.height,
        txid: None,
        inscription_id: Some(info.registration.id.clone()),
        detail: "Registered".into(),
        at: self.now(),
      });
    }
    events.reverse();
    Ok(events)
  }
}
