// Tokens from the window: runes (mint one, send some) and LTC-20 (deploy, mint, and a transfer's two steps), each
// planned by ni-core and confirmed through the review sheet as every spend is (plans.rs, confirm). Nothing here signs.
//
// Runes are ord's (ni-core's plan_rune_mint and plan_rune_send, as `ord wallet send` sends them: one rune per send,
// from outputs holding it and never from one with an inscription, every other rune on them back to the wallet; and
// plan_rune_send_batch, as `ord wallet split` sends one rune to several: an edict and an output each, in one
// transaction). An etching is ord's `wallet batch` (ni-core's plan_rune_etch): a commit now, and a reveal signed with
// it and kept in the journal until the commit is 5 blocks deep, which the follower then sends (follow.rs advances
// every operation on each block), so a rune's name is nowhere on the chain until it is etched. Its options are the
// batch file's: turbo, a mint window in heights or blocks after the etching, and parents spent in the reveal.
//
// LTC-20 is BRC-20's scheme on Litecoin, counted by the mirror (ni-core's ltc20.rs). To ni-core a message is an
// inscription, and its summary says "Inscribe 1 file"; the review here must say what the message does and for whom,
// so its words are the app's own, kept with the plan for Activity (State.words). A transfer takes two steps, as in
// UniSat and every BRC-20 wallet: inscribe it at the address holding the balance, then send that inscription; and
// several can be inscribed at once, as UniSat's "inscribe transfer" does (ni-core's plan_ltc20_transfer_batch: one
// commit and one reveal, transfer k alone on output k, each sent on its own after). The
// index counts a transfer by the output it was made on, and its first spend sends it, to that spend's output 0; so
// the second step is checked to spend exactly that output first, alone, and to pay the recipient at output 0.
//
//   $NI_HOME/app/ltc20-transfers.json   the transfers this app inscribed, per network, until each is sent: a
//                                       transfer waiting for its block, or on a mirror that can't list transfers,
//                                       still shows for its second step

use {
  crate::{
    desktop::Desktop,
    error::{AppError, Result},
    shapes::{
      Ltc20BatchRequest, Ltc20Request, Ltc20SendRequest, Ltc20Waiting, Ltc20Wallet, RuneDetail,
      RuneEtchRequest, RuneMintRequest, RuneRequest, RuneSendBatchRequest, RuneSendRequest,
      TickRequest,
    },
  },
  base64::{Engine, engine::general_purpose::STANDARD as BASE64},
  ni_core::{
    browse::in_units,
    clients::Ltc20Token,
    etch::{EtchFile, EtchRequest, EtchTerms},
    http::Request,
    ltc20::Ltc20,
    ni::Ni,
    plan::{OutputKind, Plan, PlanKind, format_lit},
  },
  ni_protocol::is_inscription_id,
  serde::{Deserialize, Serialize},
};

const TRANSFERS: &str = "ltc20-transfers.json";

/// How many waiting transfers the mirror is asked for at once.
const LISTED: u32 = 1000;

/// A transfer this app inscribed, kept until it is sent.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Kept {
  network: String,
  inscription: String,
  tick: String,
  amount: String,
}

/// A valid transfer inscription not sent yet, as the mirror lists it (the fork's /ni/api/ltc20-transfers/<address>).
#[derive(Debug, Deserialize)]
struct Listed {
  outpoint: String,
  inscription: String,
  number: i64,
  tick: String,
  amount: String,
}

/// The lines of ni-core's summary that say what it costs: fee, postage, tip and total.
fn cost_lines(plan: &Plan) -> Vec<String> {
  plan
    .summary
    .iter()
    .filter(|line| {
      let word = line.split_whitespace().next().unwrap_or_default();
      matches!(word, "fee" | "fees" | "postage" | "tip" | "total")
    })
    .cloned()
    .collect()
}

/// "1000", "21,000,000" as people read a supply: the whole part grouped by thousands, the fraction as written.
fn grouped(amount: &str) -> String {
  let (whole, part) = amount.split_once('.').unwrap_or((amount, ""));
  let mut out = String::new();
  for (i, digit) in whole.chars().enumerate() {
    if i > 0 && (whole.len() - i) % 3 == 0 {
      out.push(',');
    }
    out.push(digit);
  }
  if part.is_empty() {
    out
  } else {
    format!("{out}.{part}")
  }
}

/// A text that was given, trimmed; None when empty.
fn given(text: Option<&str>) -> Option<String> {
  text
    .map(str::trim)
    .filter(|t| !t.is_empty())
    .map(String::from)
}

impl Ltc20Request {
  /// The message, from the screen's fields.
  fn message(&self) -> Result<Ltc20> {
    let tick = self.tick.trim().to_string();
    let amount = || given(self.amt.as_deref()).ok_or_else(|| AppError::invalid("Give an amount"));
    match self.op.as_str() {
      "deploy" => Ok(Ltc20::Deploy {
        tick,
        max: given(self.max.as_deref())
          .ok_or_else(|| AppError::invalid("Give the most there can ever be (max)"))?,
        lim: given(self.lim.as_deref()),
        dec: self.dec,
      }),
      "mint" => Ok(Ltc20::Mint {
        tick,
        amt: amount()?,
      }),
      "transfer" => Ok(Ltc20::Transfer {
        tick,
        amt: amount()?,
      }),
      other => Err(AppError::invalid(format!(
        "\"{other}\" is not an LTC-20 message: deploy, mint or transfer"
      ))),
    }
  }
}

impl RuneEtchRequest {
  /// The etching, from the screen's fields; ni-core checks the rest as ord's batch does (the name, the supply, the
  /// heights and offsets, the runestone's size, that this wallet holds each parent).
  fn etching(&self) -> Result<EtchRequest> {
    let symbol = match given(self.symbol.as_deref()) {
      None => None,
      Some(text) => {
        let mut chars = text.chars();
        match (chars.next(), chars.next()) {
          (Some(symbol), None) => Some(symbol),
          _ => {
            return Err(AppError::invalid(format!(
              "A rune's symbol is one character, not \"{text}\""
            )));
          }
        }
      }
    };
    let terms = match &self.mint {
      None => None,
      Some(mint) => {
        let cap = mint.cap.trim();
        Some(EtchTerms {
          amount: given(Some(&mint.amount))
            .ok_or_else(|| AppError::invalid("Give what each mint gets"))?,
          cap: cap.parse::<u128>().map_err(|_| {
            AppError::invalid(format!(
              "\"{cap}\" is not a number of mints: a whole number, 1 or more"
            ))
          })?,
          height: (mint.start_height, mint.end_height),
          offset: (mint.start_offset, mint.end_offset),
        })
      }
    };
    // each parent once, in the order picked; ni-core refuses one this wallet doesn't hold
    let mut parents = Vec::new();
    for id in self.parents.iter().map(|id| id.trim()) {
      if !is_inscription_id(id) {
        return Err(AppError::invalid(format!(
          "\"{id}\" is not an inscription id: pick a parent among this wallet's inscriptions"
        )));
      }
      if !parents.iter().any(|kept| kept == id) {
        parents.push(id.to_string());
      }
    }
    let file = match &self.file {
      None => None,
      Some(file) => Some(EtchFile {
        name: given(Some(&file.name)),
        body: BASE64
          .decode(file.base64.trim())
          .map_err(|_| AppError::invalid(format!("{} isn't base64", file.name)))?,
        content_type: given(file.content_type.as_deref()),
      }),
    };
    Ok(EtchRequest {
      rune: self.rune.trim().to_string(),
      symbol,
      divisibility: self.divisibility,
      premine: given(self.premine.as_deref()),
      terms,
      turbo: self.turbo,
      file,
      parents,
    })
  }
}

/// ni-core's etch summary with its reveal line in the app's words: the app sends the reveal, not `noshi activity
/// resume`, and the review says how long it takes from the plan's blocks.
fn etch_words(summary: &[String]) -> Vec<String> {
  summary
    .iter()
    .map(|line| match line.split_once(", about") {
      Some((wait, _)) if line.trim_start().starts_with("reveal ") => format!(
        "{wait}: the commit goes now, and this app sends the reveal then by itself, while it is open (Activity \
         shows the wait)"
      ),
      _ => line.clone(),
    })
    .collect()
}

/// ni-core's refusal of a rune this wallet is etching already names the CLI's commands; here its wait is in Activity.
fn etching_already(mut err: AppError) -> AppError {
  if let Some((already, _)) = err.message.split_once(" (noshi activity resume") {
    err.message = format!("{already} (Activity shows its wait)");
  }
  err
}

impl Desktop {
  /// A rune as ord has it: what one mint gives, how many mints there have been and may be, whether a mint in the
  /// next block counts.
  pub async fn rune_info(&self, req: RuneRequest) -> Result<RuneDetail> {
    let ni = self.ni();
    let rune = req.rune.trim();
    if rune.is_empty() {
      return Err(AppError::invalid("Type a rune's name or its id"));
    }
    let info =
      ni.chain().ord()?.rune(rune).await?.ok_or_else(|| {
        AppError::not_found(format!("There is no rune {rune} on {}", ni.network()))
      })?;
    let entry = &info.entry;
    let terms = entry.terms.as_ref();
    Ok(RuneDetail {
      id: info.id.clone(),
      name: entry.spaced_rune.clone(),
      symbol: entry.symbol.map(String::from),
      divisibility: entry.divisibility,
      mintable: info.mintable,
      per_mint: terms
        .and_then(|t| t.amount.as_ref())
        .and_then(|amount| amount.to_string().parse::<u128>().ok())
        .map(|amount| in_units(amount, entry.divisibility)),
      mints: entry.mints.as_ref().map(ToString::to_string),
      cap: terms.and_then(|t| t.cap.as_ref()).map(ToString::to_string),
    })
  }

  /// One mint of a rune, to the wallet's inscription address, with the postage that stays with it; or `repeat` of
  /// them, as UniSat's repeat mint (ni-core's plan_rune_mint_repeat): a transaction each, each paid from the change of
  /// the one before, within what is left of the cap, the rest stopped once it is reached. The plan is checked to be
  /// that many mints, each to the inscription address, before the review shows it.
  pub async fn plan_rune_mint(&self, req: RuneMintRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let times = req.repeat.unwrap_or(1);
    let plan = ni
      .plan_rune_mint_repeat(req.rune.trim(), times, &options)
      .await?;
    let plan = self.checked(&ni, plan)?;
    let address = ni.inscription_address()?;
    let each_a_mint = plan.kind == PlanKind::RuneMint
      && plan.txs.len() == times as usize
      && plan.txs.iter().all(|tx| {
        tx.outputs
          .first()
          .is_some_and(|output| output.address == address)
          && tx
            .outputs
            .iter()
            .filter(|output| output.kind == OutputKind::Runestone)
            .count()
            == 1
      });
    if !each_a_mint {
      ni.cancel(&plan.id);
      return Err(AppError::internal(
        "The plan isn't one mint a transaction, each to your inscription address: nothing was signed",
      ));
    }
    Ok(plan)
  }

  /// Runes to an address, as `ord wallet send` sends them. ni-core's summary says what moves where: how much to whom,
  /// from which outputs, and what comes back to the wallet.
  pub async fn plan_rune_send(&self, req: RuneSendRequest) -> Result<Plan> {
    let ni = self.ni();
    let mut options = self.options(&ni, req.fee_rate).await?;
    // a tip goes with what is inscribed or minted, never with a send
    options.tip = None;
    let plan = ni
      .plan_rune_send(req.rune.trim(), req.amount.trim(), req.to.trim(), &options)
      .await?;
    self.checked(&ni, plan)
  }

  /// One rune to several recipients in one transaction, as `ord wallet split` sends it (ni-core's
  /// plan_rune_send_batch): one runestone with an edict for each, each recipient's amount on an output of its own
  /// with its postage, from output 2 in the order given, the rest of it and every other rune back to the wallet.
  /// Refused as a send is, for any recipient (named by its place), and past a runestone of 83 bytes; the plan is
  /// checked to pay each recipient on its own output, in order, before the review shows it.
  pub async fn plan_rune_send_batch(&self, req: RuneSendBatchRequest) -> Result<Plan> {
    let ni = self.ni();
    let mut options = self.options(&ni, req.fee_rate).await?;
    // a tip goes with what is inscribed or minted, never with a send
    options.tip = None;
    let recipients = req
      .recipients
      .iter()
      .map(|r| (r.to.trim().to_string(), r.amount.trim().to_string()))
      .collect::<Vec<_>>();
    let plan = ni
      .plan_rune_send_batch(req.rune.trim(), &recipients, &options)
      .await?;
    let plan = self.checked(&ni, plan)?;
    let outputs = plan
      .txs
      .first()
      .map(|tx| tx.outputs.as_slice())
      .unwrap_or_default();
    let pays_each = plan.kind == PlanKind::RuneSend
      && outputs.len() >= recipients.len() + 2
      && recipients.iter().enumerate().all(|(k, (to, _))| {
        let output = &outputs[k + 2];
        output.address.eq_ignore_ascii_case(to) && output.value > 0
      });
    if !pays_each {
      ni.cancel(&plan.id);
      return Err(AppError::internal(
        "The plan doesn't give each recipient an output of its own, in order from output 2: nothing was signed",
      ));
    }
    Ok(plan)
  }

  /// A new rune, etched as `ord wallet batch` etches one (ni-core's plan_rune_etch): a commit now, and a reveal held in
  /// the journal until the commit is 5 blocks deep, sent then by the follower; the premine, if any, to the inscription
  /// address. Refused before anything is paid when ord would refuse it.
  pub async fn plan_rune_etch(&self, req: RuneEtchRequest) -> Result<Plan> {
    let request = req.etching()?;
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni
      .plan_rune_etch(&request, &options)
      .await
      .map_err(AppError::from)
      .map_err(etching_already)?;
    let plan = self.checked(&ni, plan)?;
    let words = etch_words(&plan.summary);
    Ok(self.reworded(plan, words))
  }

  /// An LTC-20 token as the mirror counts it; None when nobody has deployed the tick. An error from a mirror that
  /// doesn't count LTC-20, which can't tell the two apart.
  pub async fn ltc20_token(&self, req: TickRequest) -> Result<Option<Ltc20Token>> {
    let ni = self.ni();
    let tick = req.tick.trim().to_lowercase();
    if tick.len() != 4 {
      return Err(AppError::invalid(
        "An LTC-20 tick is 4 bytes: 4 letters or digits",
      ));
    }
    let mirror = ni.chain().ni()?;
    if mirror.ltc20_tokens(None, 1).await?.is_none() {
      return Err(AppError::invalid(format!(
        "{} doesn't count LTC-20 tokens: it needs a newer mirror",
        ni.network()
      )));
    }
    Ok(mirror.ltc20_token(&tick).await?)
  }

  /// The wallet's LTC-20 at its inscription address: the balances the mirror counts there, and the transfers waiting
  /// for their second step, the mirror's list first, then the app's own record of those it doesn't list yet.
  pub async fn ltc20_wallet(&self) -> Result<Ltc20Wallet> {
    let ni = self.ni();
    let address = ni.inscription_address()?;
    let balances = ni.chain().ni()?.ltc20_balances(&address).await?;
    let counted = balances.is_some();
    let listed = if counted {
      self.listed_transfers(&ni, &address).await?
    } else {
      None
    };
    let mut transfers = listed
      .iter()
      .flatten()
      .map(|t| Ltc20Waiting {
        inscription: t.inscription.clone(),
        number: Some(t.number),
        tick: t.tick.clone(),
        amount: t.amount.clone(),
        state: "ready",
        outpoint: Some(t.outpoint.clone()),
      })
      .collect::<Vec<_>>();
    let network = ni.network().as_str().to_string();
    let mut kept = self.kept_transfers();
    let mut gone = Vec::new();
    for k in kept.iter().filter(|k| k.network == network) {
      if transfers.iter().any(|t| t.inscription == k.inscription) {
        continue;
      }
      let state = match ni.chain().locate(&k.inscription).await {
        // not on ord yet: not in a block
        Err(_) => "inscribing",
        // still on the output it was made on, at the address it speaks for: not sent. The mirror's list would have
        // it if the index counted it; without the list, the mirror is asked of this one transfer
        Ok(at) if k.inscription.starts_with(&at.txid.to_string()) && at.address == address => {
          if listed.is_some() {
            "uncounted"
          } else {
            match ni.ltc20_waiting(&k.inscription).await {
              Ok(Some(counted)) => {
                transfers.push(Ltc20Waiting {
                  inscription: k.inscription.clone(),
                  number: Some(counted.number),
                  tick: counted.tick,
                  amount: counted.amount,
                  state: "ready",
                  outpoint: Some(counted.outpoint),
                });
                continue;
              }
              // a mirror without that answer either can't say whether the index counted it
              _ => "unchecked",
            }
          }
        }
        // sent, or moved away from the address it speaks for: nothing to do
        Ok(_) => {
          gone.push(k.inscription.clone());
          continue;
        }
      };
      transfers.push(Ltc20Waiting {
        inscription: k.inscription.clone(),
        number: None,
        tick: k.tick.clone(),
        amount: k.amount.clone(),
        state,
        outpoint: None,
      });
    }
    if !gone.is_empty() {
      kept.retain(|k| !gone.contains(&k.inscription));
      let _ = self.write_app(TRANSFERS, &kept);
    }
    Ok(Ltc20Wallet {
      address,
      counted,
      balances: balances.unwrap_or_default(),
      listed: listed.is_some(),
      transfers,
    })
  }

  /// An LTC-20 message as an inscription at the wallet's inscription address, refused unless the index would count it
  /// (ni-core's plan_ltc20), with its summary in words that say what it does and for whom.
  pub async fn plan_ltc20(&self, req: Ltc20Request) -> Result<Plan> {
    let message = req.message()?;
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    // the same mint several times at once (UniSat's repeat mint): ni-core's words, which say how many, all the index
    // will credit and where
    if let (Ltc20::Mint { tick, amt }, Some(times)) = (&message, req.repeat.filter(|n| *n > 1)) {
      let plan = ni
        .plan_ltc20_mint_repeat(tick, amt, times, &options)
        .await?;
      return self.checked(&ni, plan);
    }
    let plan = ni.plan_ltc20(&message, &options).await?;
    let plan = self.checked(&ni, plan)?;
    let address = ni.inscription_address()?;
    let body = message.body()?;
    let tick = message.tick().to_lowercase();
    let mut words = match &message {
      Ltc20::Deploy { max, lim, dec, .. } => vec![
        format!("Deploy the LTC-20 token {tick}"),
        format!(
          "  supply    at most {}, {}, {} decimals",
          grouped(max),
          match lim.as_deref() {
            Some(lim) if lim.trim_start_matches(['0', '.']).is_empty() => "any amount a mint".into(),
            Some(lim) => format!("up to {} a mint", grouped(lim)),
            None => "any amount a mint".into(),
          },
          dec.unwrap_or(18)
        ),
        format!(
          "  deployer  {address} (your inscription address); the first deploy of a tick is the only one the index counts"
        ),
      ],
      Ltc20::Mint { amt, .. } => vec![
        // ni-core's line, which says when this is the last mint and the index credits only what is left
        plan
          .summary
          .first()
          .filter(|line| line.contains(": the last "))
          .cloned()
          .unwrap_or_else(|| format!("Mint {} {tick} (LTC-20)", grouped(amt))),
        format!(
          "  credits   {address} (your inscription address), once it is in a block and while the supply lasts"
        ),
      ],
      Ltc20::Transfer { amt, .. } => vec![
        format!("Inscribe a transfer of {} {tick} (step 1 of 2)", grouped(amt)),
        format!(
          "  from      the {tick} available at {address} (your inscription address): {} of it is set aside in this inscription",
          grouped(amt)
        ),
        "  next      once it is in a block, send it to the recipient (step 2, in Tokens); until then it stays yours"
          .into(),
      ],
    };
    words.push(format!("  message   {body}"));
    words.extend(cost_lines(&plan));
    if let (Ltc20::Transfer { amt, .. }, Some(inscription)) = (&message, plan.inscriptions.first())
    {
      self.state.lock().expect("not poisoned").after.insert(
        plan.id.clone(),
        crate::plans::After::Ltc20Transfer {
          inscription: inscription.id.clone(),
          tick: tick.clone(),
          amount: amt.clone(),
        },
      );
    }
    Ok(self.reworded(plan, words))
  }

  /// Several transfers of one token inscribed at once, each step 1 of its own (ni-core's plan_ltc20_transfer_batch,
  /// refused unless the index would count every one, together within what is available), with ni-core's words but
  /// for step 2's, which is Tokens' here; each kept for its second step, as one transfer is.
  pub async fn plan_ltc20_transfer_batch(&self, req: Ltc20BatchRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let amounts = req
      .amounts
      .iter()
      .map(|amount| amount.trim().to_string())
      .collect::<Vec<_>>();
    let plan = ni
      .plan_ltc20_transfer_batch(req.tick.trim(), &amounts, &options)
      .await?;
    let plan = self.checked(&ni, plan)?;
    let tick = req.tick.trim().to_lowercase();
    let words = plan
      .summary
      .iter()
      .map(|line| {
        if line.trim_start().starts_with("next ") {
          "  next      once they are in a block, send each to its recipient (step 2, in Tokens); until then they \
           stay yours"
            .to_string()
        } else {
          line.clone()
        }
      })
      .collect();
    let transfers = plan
      .inscriptions
      .iter()
      .filter_map(|inscription| {
        amounts
          .get(inscription.index)
          .map(|amount| (inscription.id.clone(), amount.clone()))
      })
      .collect::<Vec<_>>();
    if transfers.len() == amounts.len() {
      self.state.lock().expect("not poisoned").after.insert(
        plan.id.clone(),
        crate::plans::After::Ltc20Transfers { tick, transfers },
      );
    }
    Ok(self.reworded(plan, words))
  }

  /// The Market's `inscribe-transfer` (asks.rs): ni-core's plan of the transfer, in words that say what it is for, and
  /// kept as every transfer this app inscribes is, so Tokens shows it until it is sent (a sale sends it too). Its body
  /// and costs are ni-core's own lines.
  pub(crate) fn listing_transfer(
    &self,
    ni: &Ni,
    plan: Plan,
    tick: &str,
    amount: &str,
    address: &str,
  ) -> Plan {
    let tick = tick.to_lowercase();
    let amount = amount.trim();
    let whose = match ni.inscription_address() {
      Ok(own) if own == address => format!("{address} (your inscription address)"),
      _ => format!("{address} (yours)"),
    };
    let mut words = vec![
      format!(
        "Inscribe a transfer of {} {tick}, for listing on the Market",
        grouped(amount)
      ),
      format!(
        "  from      the {tick} available at {whose}: {} of it is set aside in this inscription",
        grouped(amount)
      ),
      "  next      once it is in a block, the Market can list it at your price, which asks you again; it stays yours until someone buys it"
        .into(),
    ];
    words.extend(
      plan
        .summary
        .iter()
        .filter(|line| line.trim_start().starts_with("message "))
        .cloned(),
    );
    words.extend(cost_lines(&plan));
    if let Some(inscription) = plan.inscriptions.first() {
      self.state.lock().expect("not poisoned").after.insert(
        plan.id.clone(),
        crate::plans::After::Ltc20Transfer {
          inscription: inscription.id.clone(),
          tick: tick.clone(),
          amount: amount.into(),
        },
      );
    }
    self.reworded(plan, words)
  }

  /// A transfer's second step: the transfer inscription, sent to the recipient (ni-core's plan_ltc20_send, which
  /// asks the mirror again that the index counts it). Only one waiting at the wallet's inscription address, alone on
  /// its output, which the plan must spend first and pay to the recipient at output 0: as UniSat and Xverse send a
  /// BRC-20 transfer, never one the index hasn't counted.
  pub async fn plan_ltc20_send(&self, req: Ltc20SendRequest) -> Result<Plan> {
    let id = req.inscription.trim();
    let to = req.to.trim();
    if !is_inscription_id(id) {
      return Err(AppError::invalid(format!(
        "\"{id}\" is not an inscription id: pick a transfer waiting in Tokens"
      )));
    }
    let wallet = self.ltc20_wallet().await?;
    let waiting = wallet
      .transfers
      .iter()
      .find(|t| t.inscription == id)
      .ok_or_else(|| {
        AppError::invalid(format!(
          "{id} isn't a transfer waiting at {}: only a transfer inscribed there, and not sent yet, moves LTC-20",
          wallet.address
        ))
      })?;
    match waiting.state {
      "inscribing" => {
        return Err(AppError::invalid(
          "This transfer isn't in a block yet: send it once it is",
        ));
      }
      "uncounted" => {
        return Err(AppError::invalid(format!(
          "The index didn't count this transfer (the balance at {} was short when it was inscribed): sending it would move nothing",
          wallet.address
        )));
      }
      "unchecked" => {
        return Err(AppError::invalid(format!(
          "{}'s mirror can't say whether the index counted this transfer, so it isn't sent: a transfer the index didn't count moves nothing",
          self.ni().network()
        )));
      }
      _ => {}
    }
    let ni = self.ni();
    let at = ni.chain().locate(id).await?;
    let outpoint = at.outpoint().to_string();
    if waiting
      .outpoint
      .as_ref()
      .is_some_and(|counted| *counted != outpoint)
    {
      return Err(AppError::invalid(format!(
        "The index counts this transfer at {}, and ord has it at {outpoint}: wait for the two to agree",
        waiting.outpoint.as_deref().unwrap_or_default()
      )));
    }
    if let Some(output) = ni.chain().ord()?.output(&outpoint).await? {
      let others = output
        .inscriptions
        .unwrap_or_default()
        .into_iter()
        .filter(|other| other != id)
        .count();
      if others > 0 || output.runes.is_some_and(|runes| !runes.is_empty()) {
        return Err(AppError::invalid(format!(
          "The output that holds this transfer holds more ({outpoint}): sending it would hand that over too"
        )));
      }
    }
    let mut options = self.options(&ni, req.fee_rate).await?;
    options.tip = None;
    let plan = ni.plan_ltc20_send(id, to, &options).await?;
    let plan = self.checked(&ni, plan)?;
    let first = plan.txs.first();
    let sends_it = plan.kind == PlanKind::Transfer
      && first.is_some_and(|tx| {
        tx.inputs
          .first()
          .is_some_and(|input| input.outpoint == outpoint)
          && tx
            .outputs
            .first()
            .is_some_and(|output| output.address.eq_ignore_ascii_case(to))
      });
    if !sends_it {
      ni.cancel(&plan.id);
      return Err(AppError::internal(
        "The plan doesn't send the transfer as LTC-20 needs (its output first, to the recipient at output 0): nothing was signed",
      ));
    }
    let moves = plan
      .summary
      .iter()
      .filter(|line| line.trim_start().starts_with("fee"))
      .cloned();
    let mut words = vec![
      format!(
        "Send {} {} to {to} (step 2 of 2)",
        grouped(&waiting.amount),
        waiting.tick
      ),
      format!(
        "  moves     the transfer inscription {}{id} and its output ({} litoshis), from {}",
        waiting
          .number
          .map(|n| format!("#{n}, "))
          .unwrap_or_default(),
        format_lit(at.value),
        wallet.address
      ),
      format!(
        "  after     the index credits {to} with {} {} once it is in a block; this can't be undone",
        grouped(&waiting.amount),
        waiting.tick
      ),
    ];
    words.extend(moves);
    Ok(self.reworded(plan, words))
  }

  /// The plan with its summary in the app's words, which Activity keeps with it once it is confirmed.
  pub(crate) fn reworded(&self, mut plan: Plan, words: Vec<String>) -> Plan {
    self
      .state
      .lock()
      .expect("not poisoned")
      .words
      .insert(plan.id.clone(), words.clone());
    plan.summary = words;
    plan
  }

  /// The transfers waiting at `address`, as the mirror lists them; None from a mirror without the list.
  async fn listed_transfers(&self, ni: &Ni, address: &str) -> Result<Option<Vec<Listed>>> {
    let url = format!(
      "{}/ni/api/ltc20-transfers/{address}?limit={LISTED}",
      ni.chain().ni()?.base()
    );
    let response = self
      .http
      .send(Request::get(&url).header("Accept", "application/json"))
      .await?;
    match response.status {
      404 => Ok(None),
      _ if response.ok() => serde_json::from_slice::<Vec<Listed>>(&response.body)
        .map(|listed| {
          Some(
            listed
              .into_iter()
              .filter(|t| !t.outpoint.is_empty() && is_inscription_id(&t.inscription))
              .collect(),
          )
        })
        .map_err(|err| AppError::internal(format!("{url}: {err}"))),
      status => Err(AppError::internal(format!("{url} answered {status}"))),
    }
  }

  fn kept_transfers(&self) -> Vec<Kept> {
    self
      .read_app::<Vec<Kept>>(TRANSFERS)
      .ok()
      .flatten()
      .unwrap_or_default()
  }

  /// A transfer inscribed from the app, kept for its second step.
  pub(crate) fn keep_transfer(
    &self,
    ni: &Ni,
    inscription: String,
    tick: String,
    amount: String,
  ) -> Result<()> {
    let mut kept = self.kept_transfers();
    kept.retain(|k| k.inscription != inscription);
    kept.push(Kept {
      network: ni.network().as_str().into(),
      inscription,
      tick,
      amount,
    });
    self.write_app(TRANSFERS, &kept)
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn amounts_read_as_people_read_them() {
    assert_eq!(grouped("21000000"), "21,000,000");
    assert_eq!(grouped("1000.5"), "1,000.5");
    assert_eq!(grouped("100"), "100");
    assert_eq!(grouped("0.000001"), "0.000001");
  }

  #[test]
  fn an_etching_from_the_screens_fields() {
    let request =
      |json: serde_json::Value| serde_json::from_value::<RuneEtchRequest>(json).unwrap();
    let parent = format!("{}i0", "ab".repeat(32));
    let other = format!("{}i3", "cd".repeat(32));
    let etching = request(serde_json::json!({
      "rune": " NOSHI•DESKTOP•ETCH ", "symbol": "⧉", "divisibility": 2, "premine": "1000",
      "mint": { "amount": "10", "cap": "100000", "startHeight": 120000, "endOffset": 1000 },
      "file": { "name": "logo.svg", "base64": "PHN2Zy8+" },
      "turbo": true, "parents": [parent, format!(" {other} "), parent]
    }))
    .etching()
    .unwrap();
    assert_eq!(
      (
        etching.rune.as_str(),
        etching.symbol,
        etching.divisibility,
        etching.premine.as_deref()
      ),
      ("NOSHI•DESKTOP•ETCH", Some('⧉'), 2, Some("1000"))
    );
    assert_eq!(
      etching.terms,
      Some(EtchTerms {
        amount: "10".into(),
        cap: 100_000,
        height: (Some(120_000), None),
        offset: (None, Some(1000)),
      })
    );
    assert_eq!(
      etching.file,
      Some(EtchFile {
        name: Some("logo.svg".into()),
        body: b"<svg/>".to_vec(),
        content_type: None,
      })
    );
    // turbo, and each parent once, in the order picked
    assert!(etching.turbo);
    assert_eq!(etching.parents, [parent.clone(), other]);
    // the premine alone, nothing empty passed on
    let plain = request(
      serde_json::json!({ "rune": "NOSHI•DESKTOP•ETCH", "symbol": " ", "premine": "21000000" }),
    )
    .etching()
    .unwrap();
    assert_eq!((plain.symbol, plain.terms, plain.file), (None, None, None));
    assert!(!plain.turbo && plain.parents.is_empty());
    for json in [
      serde_json::json!({ "rune": "NOSHI•DESKTOP•ETCH", "symbol": "ab" }),
      serde_json::json!({ "rune": "NOSHI•DESKTOP•ETCH", "mint": { "amount": "10", "cap": "-1" } }),
      serde_json::json!({ "rune": "NOSHI•DESKTOP•ETCH", "mint": { "amount": " ", "cap": "10" } }),
      serde_json::json!({ "rune": "NOSHI•DESKTOP•ETCH", "file": { "name": "a.png", "base64": "%%" } }),
      serde_json::json!({ "rune": "NOSHI•DESKTOP•ETCH", "premine": "1", "parents": ["logo.png"] }),
    ] {
      assert_eq!(
        request(json.clone()).etching().unwrap_err().code,
        "invalid",
        "{json}"
      );
    }
  }

  #[test]
  fn an_etchings_reveal_in_the_apps_words() {
    let summary = [
      "Etch the rune NOSHI•DESKTOP•ETCH".to_string(),
      "  reveal    etches the rune once the commit is 5 blocks deep (block 115700 at the earliest), about 6 blocks \
       (~15 minutes) in all: the commit goes now, and `noshi activity resume <id>` sends the reveal then, or the app \
       does on its own"
        .into(),
      "  fee       1,234 litoshis".into(),
    ];
    let words = etch_words(&summary);
    assert_eq!(words[0], summary[0]);
    assert_eq!(words[2], summary[2]);
    assert!(
      words[1].starts_with("  reveal    etches the rune once the commit is 5 blocks deep (block 115700 at the earliest): ")
        && words[1].contains("this app sends the reveal")
        && !words[1].contains("noshi activity"),
      "{}",
      words[1]
    );
  }

  #[test]
  fn a_message_from_the_screens_fields() {
    let request = |json: serde_json::Value| serde_json::from_value::<Ltc20Request>(json).unwrap();
    assert_eq!(
      request(serde_json::json!({ "op": "deploy", "tick": " nosh ", "max": "21000000", "lim": "", "dec": 8 }))
        .message()
        .unwrap(),
      Ltc20::Deploy {
        tick: "nosh".into(),
        max: "21000000".into(),
        lim: None,
        dec: Some(8)
      }
    );
    assert_eq!(
      request(serde_json::json!({ "op": "transfer", "tick": "nosh", "amt": "12.5", "feeRate": 2 }))
        .message()
        .unwrap(),
      Ltc20::Transfer {
        tick: "nosh".into(),
        amt: "12.5".into()
      }
    );
    for json in [
      serde_json::json!({ "op": "deploy", "tick": "nosh" }),
      serde_json::json!({ "op": "mint", "tick": "nosh", "amt": " " }),
      serde_json::json!({ "op": "burn", "tick": "nosh", "amt": "1" }),
    ] {
      assert_eq!(
        request(json.clone()).message().unwrap_err().code,
        "invalid",
        "{json}"
      );
    }
  }
}
