// What each screen asks: the same command functions `noshi` runs, so a page shows exactly what the command prints.

use {
  super::state::{Etching, Handoff, Inscribing, Job, Opens, Publishing},
  crate::{
    Spend, activity, agents, browse,
    ctx::Ctx,
    guestbook, ltc20,
    name::{self, InscribeArgs},
    open,
    out::{Done, Fail},
    site::{self, Credits},
    wallet,
  },
  ni_core::{ltc20::Ltc20, names::BINARY, plans::Publish},
  serde_json::json,
  std::path::PathBuf,
};

/// The newest operations Home shows.
const RECENT: usize = 5;

/// The names a page of Names shows.
const NAMES: u32 = 30;

/// The page's width beside the list of screens (view.rs), for a page opened as text.
fn page_width() -> usize {
  ratatui::crossterm::terminal::size()
    .map(|(columns, _)| usize::from(columns).saturating_sub(17))
    .unwrap_or(76)
    .clamp(20, 100)
}

pub async fn load(ctx: &Ctx, job: &Job) -> Result<Done, Fail> {
  match job {
    Job::Home => home(ctx).await,
    Job::Name(name) => name::show(ctx, name).await,
    Job::Names { before } => browse::names(ctx, before.as_deref(), NAMES).await,
    Job::FileKinds => browse::types(ctx, None).await,
    Job::Files { of, before } => browse::list(ctx, None, Some(of), before.as_deref(), 20).await,
    Job::SiteLog(site) => site::log(ctx, &place(site)).await,
    Job::Open(page) => open::open(ctx, page, Some(page_width()), false).await,
    Job::SiteInit(dir) => site::init(ctx, &path(dir), "home", false),
    Job::Guestbook { site, before } => guestbook::list(ctx, site, None, before.clone()).await,
    Job::Rings => browse::rings(ctx).await,
    Job::OwnSites => site::list(ctx).await,
    Job::OwnRings => browse::own_rings(ctx).await,
    Job::Runes => runes_page(ctx).await,
    Job::Ltc20 => ltc20::balance(ctx).await,
    Job::Activity => activity::list(ctx),
    Job::Advance => activity::advance(ctx, None).await,
    Job::Approvals => agents::approvals(ctx, false),
    Job::Deny(id) => agents::deny(ctx, id, None),
    Job::Wallet => wallet_page(ctx).await,
    Job::Faucet => wallet::faucet(ctx).await,
    Job::Coin(text) => coin(ctx, text),
    Job::Config => wallet::config_show(ctx),
    Job::ConfigSet { key, value } => wallet::config_set(ctx, key, value.as_deref()),
  }
}

/// The etchings Runes shows, the newest first.
const ETCHINGS: usize = 6;

/// What the wallet holds of each rune (`noshi rune balance`; the coins that hold runes where the mirror can't say),
/// then its etchings: each one's file, premine and mint (its heights and cap), and how far a waiting one is.
async fn runes_page(ctx: &Ctx) -> Result<Done, Fail> {
  let mut lines = vec![format!("Runes ({BINARY} rune balance)")];
  match wallet::rune_balance(ctx).await {
    Ok(balance) => lines.extend(balance.lines),
    Err(_) => {
      let coins = wallet::coins(ctx).await?;
      let held = coins.json["coins"].as_array().cloned().unwrap_or_default();
      let before = lines.len();
      lines.extend(
        coins
          .lines
          .into_iter()
          .zip(&held)
          .filter(|(_, coin)| coin["runes"].as_bool() == Some(true))
          .map(|(line, _)| line),
      );
      if lines.len() == before {
        lines.push("None yet. Press m to mint a rune, or have some sent to this wallet.".into());
      }
    }
  }
  let ni = ctx.ni()?;
  let etchings = ni.etchings().await.unwrap_or_default();
  if !etchings.is_empty() {
    lines.push(String::new());
    lines.push(format!(
      "Etchings, the newest first ({BINARY} rune pending; x gives a waiting one up)"
    ));
    for etching in etchings.iter().take(ETCHINGS) {
      lines.extend(
        wallet::etching_lines(etching)
          .into_iter()
          .map(|line| format!("  {line}")),
      );
    }
  }
  Ok(Done::new(lines, json!({})))
}

/// Coin control as typed: `freeze <coin>…`, `thaw <coin>…` or `label <coin> <text>` (no text removes the label).
fn coin(ctx: &Ctx, text: &str) -> Result<Done, Fail> {
  let mut words = text.split_whitespace();
  match words.next() {
    Some(act @ ("freeze" | "thaw")) => {
      let coins = words.map(str::to_string).collect::<Vec<_>>();
      wallet::freeze(ctx, &coins, act == "freeze")
    }
    Some("label") => {
      let coin = words
        .next()
        .ok_or_else(|| Fail::new("Label which coin? label <txid>:<vout> <text>"))?;
      wallet::label(ctx, coin, &words.collect::<Vec<_>>().join(" "))
    }
    _ => Err(Fail::new(format!(
      "freeze <coin>…, thaw <coin>… or label <coin> <text>, a coin as txid:vout ({BINARY} coins)"
    ))),
  }
}

/// The network and its servers, the address and balance, and the newest activity.
async fn home(ctx: &Ctx) -> Result<Done, Fail> {
  let status = wallet::status(ctx).await?;
  let has_wallet = status.json["address"].is_string();
  let mut lines = status.lines;
  lines.push(String::new());
  if !has_wallet {
    lines.push("No wallet yet. Press c to create one, or i to import a recovery phrase.".into());
    return Ok(Done::new(lines, json!({ "wallet": false })));
  }
  match wallet::balance(ctx).await {
    Ok(balance) => lines.extend(balance.lines),
    Err(fail) => lines.push(format!("Balance: {}", fail.message)),
  }
  if let Ok(activity) = activity::list(ctx) {
    lines.push(String::new());
    lines.push("Newest activity".into());
    lines.extend(activity.lines.into_iter().rev().take(RECENT));
  }
  Ok(Done::new(lines, json!({ "wallet": true })))
}

async fn wallet_page(ctx: &Ctx) -> Result<Done, Fail> {
  let address = wallet::address(ctx)?;
  let mut lines = vec![format!("address       {}", address.lines.join(""))];
  lines.extend(wallet::balance(ctx).await?.lines);
  lines.push(String::new());
  lines.push("Coins".into());
  lines.extend(wallet::coins(ctx).await?.lines);
  Ok(Done::new(lines, json!({})))
}

/// A command that talks to the person itself, run as `noshi` would run it.
pub async fn hand(ctx: &Ctx, handoff: &Handoff) -> Result<Done, Fail> {
  let spend = Spend::default();
  match handoff {
    Handoff::Create => wallet::create(ctx, "12", None, false),
    Handoff::Import => wallet::import(ctx, None, true, false).await,
    Handoff::Register(name) => name::register(ctx, name, &spend).await,
    Handoff::Send { to, amount } => wallet::send(ctx, to, amount, &spend).await,
    Handoff::Backup => wallet::backup(ctx),
    Handoff::Approve(id) => agents::approve(ctx, id, &spend).await,
    Handoff::Publish(Publishing {
      dir,
      message,
      aliases,
      creator,
      created,
      source,
      rights,
    }) => {
      // the same keys `noshi site publish` takes: --creator, --created, --source, --rights and --alias
      let credits = Credits {
        creator: creator.clone(),
        created: created.clone(),
        source: source.clone(),
        rights: rights.clone(),
        aliases: aliases.clone(),
        ..Credits::default()
      };
      let request = Publish {
        message: message.clone(),
        // the newest version's webrings stay, as `noshi site publish` without --ring keeps them
        keep_rings: true,
        about: credits.about(None, None)?,
        aliases: credits.aliases()?,
        ..Publish::default()
      };
      site::publish(ctx, &path(dir), request, None, &spend).await
    }
    Handoff::Restore { site, version } => {
      site::restore(ctx, &place(site), *version, Vec::new(), &spend).await
    }
    Handoff::Inscribe(file) => name::inscribe(ctx, &InscribeArgs::file(path(file))).await,
    Handoff::InscribeWith(Inscribing {
      file,
      content_type,
      compress,
      parents,
      metadata,
    }) => {
      // @file.json is a file, typed as such: its ~ is the home folder too
      let metadata = metadata.as_ref().map(|text| match text.strip_prefix('@') {
        Some(file) => format!("@{}", path(file).display()),
        None => text.clone(),
      });
      let args = InscribeArgs::with_options(
        path(file),
        content_type.clone(),
        compress.clone(),
        metadata,
        parents.clone(),
      );
      name::inscribe(ctx, &args).await
    }
    Handoff::Sign {
      site,
      message,
      from,
    } => guestbook::sign(ctx, site, message, from.clone(), None, &spend).await,
    Handoff::GuestbookHide {
      site,
      entries,
      hide,
    } => guestbook::hide(ctx, site, entries, *hide, &spend).await,
    Handoff::GuestbookSigners { site, signers } => {
      guestbook::signers(ctx, site, signers, &spend).await
    }
    Handoff::RingCreate { title, members } => {
      name::ring_create(ctx, title, members, None, None, &spend).await
    }
    Handoff::RingJoin { ring, site } => {
      let site = site.as_deref().map(place);
      name::ring_membership(ctx, ring, site.as_deref(), None, true, &spend).await
    }
    Handoff::RingLeave { ring, site } => {
      let site = site.as_deref().map(place);
      name::ring_membership(ctx, ring, site.as_deref(), None, false, &spend).await
    }
    Handoff::RingKeep { rings } => name::ring_keep(ctx, rings, &[], &spend).await,
    Handoff::RingUpdate {
      ring,
      title,
      members,
    } => name::ring_update(ctx, ring, Some(title.clone()), members, &spend).await,
    Handoff::RuneMint { rune, times } => wallet::rune_mint(ctx, rune, *times, &spend).await,
    Handoff::RuneSend { rune, recipients } => {
      wallet::rune_send(ctx, rune, recipients, &spend).await
    }
    Handoff::Etch(Etching {
      rune,
      symbol,
      divisibility,
      premine,
      mint,
      start,
      end,
      file,
      parents,
      turbo,
    }) => {
      let height = |end: &Option<Opens>| match end {
        Some(Opens::Height(height)) => Some(*height),
        _ => None,
      };
      let offset = |end: &Option<Opens>| match end {
        Some(Opens::Offset(blocks)) => Some(*blocks),
        _ => None,
      };
      let request = ni_core::etch::EtchRequest {
        rune: rune.clone(),
        symbol: *symbol,
        divisibility: *divisibility,
        premine: premine.clone(),
        terms: mint.as_ref().map(|(amount, cap)| ni_core::etch::EtchTerms {
          amount: amount.clone(),
          cap: *cap,
          height: (height(start), height(end)),
          offset: (offset(start), offset(end)),
        }),
        turbo: *turbo,
        file: None,
        parents: parents.clone(),
      };
      let file = file.as_deref().map(path);
      wallet::rune_etch(ctx, request, file.as_deref(), None, &spend).await
    }
    Handoff::Abandon(etching) => activity::abandon(ctx, etching, &spend).await,
    Handoff::Deploy {
      tick,
      max,
      lim,
      dec,
    } => {
      let message = Ltc20::Deploy {
        tick: tick.clone(),
        max: max.clone(),
        lim: lim.clone(),
        dec: *dec,
      };
      ltc20::message(ctx, message, &spend).await
    }
    Handoff::Ltc20Mint {
      tick,
      amount,
      times: 1,
    } => {
      let message = Ltc20::Mint {
        tick: tick.clone(),
        amt: amount.clone(),
      };
      ltc20::message(ctx, message, &spend).await
    }
    Handoff::Ltc20Mint {
      tick,
      amount,
      times,
    } => ltc20::mint_repeat(ctx, tick, amount, *times, &spend).await,
    Handoff::Ltc20Transfer { tick, amounts } => match amounts.as_slice() {
      [amount] => {
        let message = Ltc20::Transfer {
          tick: tick.clone(),
          amt: amount.clone(),
        };
        ltc20::message(ctx, message, &spend).await
      }
      _ => ltc20::transfer_batch(ctx, tick, amounts, &spend).await,
    },
    Handoff::Ltc20Send { inscription, to } => ltc20::send(ctx, inscription, to, &spend).await,
  }
}

/// A folder or file as typed: a leading ~ is the home folder, as a shell would have it (no shell reads what is typed
/// here).
pub(super) fn path(text: &str) -> PathBuf {
  match (text.strip_prefix('~'), std::env::var_os("HOME")) {
    (Some(""), Some(home)) => PathBuf::from(home),
    (Some(rest), Some(home)) if rest.starts_with('/') => {
      PathBuf::from(home).join(rest.trim_start_matches('/'))
    }
    _ => PathBuf::from(text),
  }
}

/// A site as typed: a folder (its ~ expanded), or else a root id or a name as they are.
fn place(text: &str) -> String {
  if text.starts_with('~') {
    path(text).display().to_string()
  } else {
    text.to_string()
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_leading_tilde_is_the_home_folder() {
    let home = PathBuf::from(std::env::var_os("HOME").expect("HOME is set"));
    assert_eq!(path("~"), home);
    assert_eq!(path("~/mysite"), home.join("mysite"));
    assert_eq!(path("mysite"), PathBuf::from("mysite"));
    assert_eq!(path("a/~b"), PathBuf::from("a/~b"));
    // someone else's home is not guessed at
    assert_eq!(path("~bob/site"), PathBuf::from("~bob/site"));
    assert_eq!(place("moon.ltc"), "moon.ltc");
    assert_eq!(place("~/mysite"), home.join("mysite").display().to_string());
  }
}
