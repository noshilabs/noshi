// Drawing the app in noshi's look: black and white, no boxes, the chosen screen reversed, the page as the command's
// own lines. The top line says which money this is; the foot, the keys (or the line being typed, or what just
// happened).

use {
  super::state::{App, Body, SCREENS},
  crate::out::escaped,
  ratatui::{
    Frame,
    layout::{Constraint, Layout, Rect},
    style::{Modifier, Style, Stylize},
    text::{Line, Span},
    widgets::{Clear, Paragraph},
  },
};

const MENU: u16 = 14;

pub fn draw(frame: &mut Frame, app: &App) {
  let [top, menu, page, foot] = areas(frame.area());
  frame.render_widget(header(app), top);
  frame.render_widget(screens(app), menu);
  frame.render_widget(body(app, page), page);
  frame.render_widget(footer(app), foot);

  if app.help {
    help(frame, app);
  }
}

/// The top line, the list of screens, the page and the foot.
fn areas(area: Rect) -> [Rect; 4] {
  let [top, middle, foot] = Layout::vertical([
    Constraint::Length(2),
    Constraint::Min(1),
    Constraint::Length(1),
  ])
  .areas(area);
  let [menu, _, page] = Layout::horizontal([
    Constraint::Length(MENU),
    Constraint::Length(2),
    Constraint::Min(1),
  ])
  .areas(middle);
  [top, menu, page, foot]
}

/// How far the page can scroll in a terminal this size: its rows, wrapped to the page's width, less what fits.
pub fn most_scroll(app: &App, area: Rect) -> u16 {
  let [_, _, page, _] = areas(area);
  (rows(app, page.width).len() as u16).saturating_sub(page.height.max(1))
}

/// The page as rows: its title, then the command's lines, escaped and wrapped to `width` here (not by the
/// paragraph), so the rows counted are the rows drawn.
fn rows(app: &App, width: u16) -> Vec<Line<'static>> {
  let screen = app.screen();
  let page = app.page(screen);
  let title = match &page.of {
    Some(of) => format!("{} · {}", screen.title(), escaped(of)),
    None => screen.title().to_string(),
  };
  let mut rows = vec![Line::from(title).bold(), Line::default()];
  let (text, dim): (Vec<String>, bool) = match &page.body {
    Body::Hint(text) => (vec![text.to_string()], true),
    Body::Loading => (vec!["Loading…".into()], true),
    Body::Failed(message) => (vec![message.clone()], false),
    Body::Ready(lines) => (lines.clone(), false),
  };
  let width = width.max(1) as usize;
  for line in text {
    let chars = escaped(&line).chars().collect::<Vec<_>>();
    if chars.is_empty() {
      rows.push(Line::default());
    }
    for chunk in chars.chunks(width) {
      let row = Line::from(chunk.iter().collect::<String>());
      rows.push(if dim { row.dim() } else { row });
    }
  }
  rows
}

fn body(app: &App, area: Rect) -> Paragraph<'static> {
  let rows = rows(app, area.width);
  let most = (rows.len() as u16).saturating_sub(area.height.max(1));
  let scroll = app.page(app.screen()).scroll.min(most);
  Paragraph::new(rows).scroll((scroll, 0))
}

fn header(app: &App) -> Paragraph<'static> {
  let money = if app.mainnet() {
    Span::styled(
      " real money ",
      Style::new().add_modifier(Modifier::REVERSED | Modifier::BOLD),
    )
  } else if app.playground() {
    Span::raw("play money").dim()
  } else {
    Span::raw("test coins").dim()
  };
  let mut spans = vec![
    Span::raw(" noshi").bold(),
    Span::raw("   "),
    Span::raw(app.network.clone()),
    Span::raw("  "),
    money,
  ];
  if let Some(account) = &app.account {
    spans.push(Span::raw("   "));
    spans.push(Span::raw(account.clone()));
  }
  Paragraph::new(Line::from(spans))
}

fn screens(app: &App) -> Paragraph<'static> {
  let lines = SCREENS
    .iter()
    .enumerate()
    .map(|(at, screen)| {
      let text = format!(" {:<width$}", screen.title(), width = MENU as usize - 1);
      if at != app.at {
        Line::from(text).dim()
      } else if app.on_page {
        Line::from(text).bold()
      } else {
        Line::from(text).reversed()
      }
    })
    .collect::<Vec<_>>();
  Paragraph::new(lines)
}

fn footer(app: &App) -> Paragraph<'static> {
  if let Some(input) = &app.input {
    return Paragraph::new(Line::from(vec![
      Span::raw(format!(" {}: ", input.ask.prompt())).dim(),
      Span::raw(input.text.clone()),
      Span::raw("▏"),
    ]));
  }
  if let Some(note) = &app.note {
    return Paragraph::new(Line::from(format!(" {note}")));
  }
  let mut spans = vec![Span::raw(" ")];
  for (key, what) in app.keys() {
    spans.push(Span::raw(key).bold());
    spans.push(Span::raw(format!(" {what}  ")).dim());
  }
  Paragraph::new(Line::from(spans))
}

fn help(frame: &mut Frame, app: &App) {
  let area = frame.area();
  let width = 56.min(area.width);
  let height = 16.min(area.height);
  let rect = Rect {
    x: area.x + (area.width - width) / 2,
    y: area.y + (area.height - height) / 2,
    width,
    height,
  };
  let mut lines = vec![
    Line::from(" Keys").bold(),
    Line::default(),
    Line::from(" ↑ ↓  j k     choose a screen, or scroll the page"),
    Line::from(" tab  ⏎  esc  move between the screens and the page"),
    Line::from(" PgUp PgDn    scroll"),
    Line::from(" r            refresh"),
    Line::from(" q  ctrl-c    quit"),
    Line::default(),
  ];
  for (key, what) in app
    .keys()
    .into_iter()
    .filter(|(k, _)| !["r", "tab", "?", "q"].contains(k))
  {
    lines.push(Line::from(format!(" {key:<12} {what}")));
  }
  lines.push(Line::default());
  lines.push(Line::from(" Spending hands the terminal to the command, which shows").dim());
  lines.push(Line::from(" its plan and asks before it sends anything.").dim());
  frame.render_widget(Clear, rect);
  frame.render_widget(Paragraph::new(lines).reversed(), rect);
}

#[cfg(test)]
mod tests {
  use {
    super::*,
    crate::app::state::{Job, Screen},
    ratatui::{Terminal, backend::TestBackend},
    serde_json::json,
  };

  fn shown(app: &App) -> String {
    let mut terminal = Terminal::new(TestBackend::new(90, 20)).unwrap();
    terminal.draw(|frame| draw(frame, app)).unwrap();
    let buffer = terminal.backend().buffer().clone();
    (0..buffer.area.height)
      .map(|y| {
        (0..buffer.area.width)
          .map(|x| buffer[(x, y)].symbol().to_string())
          .collect::<String>()
      })
      .collect::<Vec<_>>()
      .join("\n")
  }

  #[test]
  fn the_top_line_says_which_money() {
    let (app, _) = App::new("mainnet");
    let text = shown(&app);
    assert!(text.contains("noshi"), "{text}");
    assert!(text.contains("real money"), "{text}");
    let (app, _) = App::new("playground");
    assert!(shown(&app).contains("play money"));
    // and which account, when the wallet has more than one
    let (mut app, _) = App::new("playground");
    app.account = Some("account 1 · Savings".into());
    assert!(shown(&app).contains("account 1 · Savings"));
  }

  #[test]
  fn a_page_shows_the_command_lines_and_the_foot_its_keys() {
    let (mut app, _) = App::new("playground");
    let seq = app.loading(Screen::Home);
    app.loaded(
      Screen::Home,
      seq,
      &Job::Home,
      Ok((
        vec!["network       playground".into()],
        json!({ "wallet": false }),
      )),
    );
    let text = shown(&app);
    assert!(text.contains("network       playground"), "{text}");
    assert!(text.contains("create a wallet"), "{text}");
    for screen in SCREENS {
      assert!(text.contains(screen.title()), "{text}");
    }
  }

  #[test]
  fn every_screen_s_keys_fit_the_foot_of_90_columns() {
    let (mut app, _) = App::new("playground");
    // the most keys each screen offers: a site shown, a kind of file with a next page
    app.pages[Screen::Sites as usize].of = Some("moon.ltc".into());
    app.pages[Screen::Sites as usize].body = Body::Ready(vec!["v1".into()]);
    app.pages[Screen::Files as usize].of = Some("image".into());
    app.pages[Screen::Files as usize].more = Some("aai0".into());
    app.pages[Screen::Guestbooks as usize].more = Some("aai0".into());
    app.has_wallet = false;
    for (at, screen) in SCREENS.iter().enumerate() {
      app.at = at;
      let text = shown(&app);
      assert!(
        text.lines().last().unwrap_or("").contains("q quit"),
        "{}: {text}",
        screen.title()
      );
    }
  }

  #[test]
  fn long_rows_wrap_and_the_page_scrolls_to_its_last_one() {
    let (mut app, _) = App::new("mainnet");
    let seq = app.loading(Screen::Home);
    let mut lines = (0..20)
      .map(|n| format!("row {n:02} {}", "x".repeat(120)))
      .collect::<Vec<_>>();
    lines.push("the last line\u{1b}[2J".into());
    app.loaded(Screen::Home, seq, &Job::Home, Ok((lines, json!({}))));
    let most = most_scroll(&app, Rect::new(0, 0, 90, 20));
    // 20 rows of two lines each, a last one, the title and a gap, less 17 that fit
    assert_eq!(most, 43 - 17);
    app.pages[0].scroll = u16::MAX;
    app.fit(most);
    let text = shown(&app);
    assert!(text.contains("the last line\\u{1b}[2J"), "{text}");
  }
}
