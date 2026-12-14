// `noshi` (or `ni`) with nothing after it, at a terminal: noshi as a terminal app (docs/TERMINAL.md). Pages load on their own
// threads, so the screen keeps drawing; a command that talks to the person (a spend, a new wallet, a backup, an
// approval) gets the whole terminal, runs exactly as `noshi` runs it, and the app comes back after Enter. The terminal is
// given back on q, Ctrl-C and a panic (ratatui's init and restore). Settings can move the session to another network,
// as --network would: every page and command after that is on it.

mod jobs;
mod state;
mod view;

use {
  crate::{ctx::Ctx, out::Fail},
  ni_core::{Network, names::BINARY},
  ratatui::{
    DefaultTerminal,
    crossterm::{
      event::{self, Event, KeyEventKind},
      execute,
      terminal::{EnterAlternateScreen, LeaveAlternateScreen, disable_raw_mode, enable_raw_mode},
    },
    layout::Rect,
  },
  serde_json::Value,
  state::{App, Effect, Handoff, Job, Screen},
  std::{
    io::{BufRead, Write},
    process::ExitCode,
    sync::{Arc, mpsc},
    time::Duration,
  },
};

type Loaded = (Screen, u64, Job, Result<(Vec<String>, Value), String>);

pub fn run(ctx: &Ctx) -> ExitCode {
  let network = match ctx.network() {
    Ok(network) => network.to_string(),
    Err(fail) => return crate::out::finish(false, Err(fail)),
  };
  // the session's own copy, so Settings can move it to another network
  let mut session = on(ctx, ctx.network);
  let mut plain = Arc::new(session.plain());
  let (mut app, effects) = App::new(&network);
  // the account it spends from, in the header: a wallet of more than one account says which
  app.account = account_words(&session);
  let (sender, results) = mpsc::channel::<Loaded>();
  let mut terminal = ratatui::init();
  // ratatui's hook gives the terminal back on a panic; a page's thread panicking must not, as the app goes on (its
  // page says it failed instead)
  let give_back = std::panic::take_hook();
  std::panic::set_hook(Box::new(move |info| {
    if std::thread::current().name() == Some("main") {
      give_back(info);
    }
  }));
  let mut pending = effects;

  let outcome = 'app: loop {
    for effect in std::mem::take(&mut pending) {
      match effect {
        Effect::Load(screen, job) => {
          let seq = app.loading(screen);
          load(plain.clone(), sender.clone(), screen, seq, job);
        }
        Effect::Hand(handoff) => {
          if let Err(err) = hand(&mut terminal, &session, &handoff) {
            break 'app Err(err);
          }
          pending.extend(app.after_handoff());
        }
        Effect::Switch(text) => match text.trim().parse::<Network>() {
          Ok(network) => {
            session = on(ctx, Some(network));
            plain = Arc::new(session.plain());
            app.account = account_words(&session);
            pending.extend(app.switched(network.as_str()));
          }
          Err(err) => app.note = Some(err.to_string()),
        },
        Effect::Quit => app.quit = true,
      }
    }
    if app.quit {
      break Ok(());
    }
    if let Ok(size) = terminal.size() {
      app.fit(view::most_scroll(
        &app,
        Rect::new(0, 0, size.width, size.height),
      ));
    }
    if let Err(err) = terminal.draw(|frame| view::draw(frame, &app)) {
      break Err(err);
    }
    while let Ok((screen, seq, job, result)) = results.try_recv() {
      pending.extend(app.loaded(screen, seq, &job, result));
    }
    match event::poll(Duration::from_millis(100)) {
      Ok(true) => match event::read() {
        Ok(Event::Key(key)) if key.kind == KeyEventKind::Press => pending.extend(app.key(key)),
        Ok(_) => {}
        Err(err) => break Err(err),
      },
      Ok(false) => {}
      Err(err) => break Err(err),
    }
  };
  ratatui::restore();
  match outcome {
    Ok(()) => ExitCode::SUCCESS,
    Err(err) => crate::out::finish(false, Err(Fail::new(format!("The terminal: {err}")))),
  }
}

/// The same folder and terminal on `network` (None: the config's), as `noshi --network <network>` would have it.
fn on(ctx: &Ctx, network: Option<Network>) -> Ctx {
  ctx.on(network)
}

/// "account 1 · Savings" for a wallet of more than one account; None for a wallet of one, or none.
fn account_words(ctx: &Ctx) -> Option<String> {
  let ni = ctx.ni().ok()?;
  let accounts = ni.accounts().ok()?;
  if accounts.len() < 2 {
    return None;
  }
  let account = accounts.into_iter().find(|a| a.index == ni.account())?;
  Some(format!("account {} · {}", account.index, account.name))
}

/// A page's command, on a thread of its own with its own runtime; its result comes back by the channel.
fn load(ctx: Arc<Ctx>, sender: mpsc::Sender<Loaded>, screen: Screen, seq: u64, job: Job) {
  std::thread::spawn(move || {
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
      match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
      {
        Ok(runtime) => runtime
          .block_on(jobs::load(&ctx, &job))
          .map(|done| (done.lines, done.json))
          .map_err(|fail| fail.message),
        Err(err) => Err(err.to_string()),
      }
    }))
    .unwrap_or_else(|_| {
      Err("This page failed (a bug in noshi): the command behind it panicked".into())
    });
    let _ = sender.send((screen, seq, job, result));
  });
}

/// The terminal, handed to a command: out of the app's screen, the command as `noshi` runs it (its plan, "Go ahead?",
/// the passphrase), what it said, then Enter to come back.
fn hand(terminal: &mut DefaultTerminal, ctx: &Ctx, handoff: &Handoff) -> std::io::Result<()> {
  disable_raw_mode()?;
  execute!(std::io::stdout(), LeaveAlternateScreen)?;
  // where this command's words start, below anything an earlier one left
  println!("\n── noshi: {} ──\n", handoff.title());
  let result = tokio::runtime::Builder::new_current_thread()
    .enable_all()
    .build()
    .map_err(|err| Fail::new(err.to_string()))
    .and_then(|runtime| runtime.block_on(jobs::hand(ctx, handoff)));
  match result {
    Ok(done) => {
      for line in &done.lines {
        println!("{line}");
      }
    }
    Err(fail) => eprintln!("{BINARY}: {}", fail.message),
  }
  print!("\nPress Enter to go back to noshi ");
  std::io::stdout().flush()?;
  let mut line = String::new();
  std::io::stdin().lock().read_line(&mut line)?;
  execute!(std::io::stdout(), EnterAlternateScreen)?;
  enable_raw_mode()?;
  terminal.clear()
}
