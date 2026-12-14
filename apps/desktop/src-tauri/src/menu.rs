// The system's menu bar, as the interface gives it (noshi's shell, apps/crash/ui/src/native-menu.ts): the same menus
// its own bar draws, so there is one list of them. Choosing an item says its id back on MENU_EVENT, and the interface
// runs what it stands for.
//
// Only where the system has one menu bar for the app (macOS). On Windows and Linux a menu bar is a strip of the
// window under its title bar: there the shell's own thin bar is the window's menu bar, and `set` answers false so the
// interface keeps drawing it. What the system expects is added round the interface's menus: the app menu's Hide and
// Quit, Edit (without it Cut, Copy and Paste don't reach a text field on a Mac), and Window.

use {
  serde::Deserialize,
  tauri::{
    AppHandle, Runtime,
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
  },
};

/// The channel a chosen item's id is said on.
pub const MENU_EVENT: &str = "ni://menu";
/// Before the interface's ids, so nothing else in the menu bar is taken for one.
const OURS: &str = "ni:";

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuSpec {
  pub label: String,
  /// the app's own menu: the first, under the app's name
  #[serde(default)]
  pub app: bool,
  pub items: Vec<ItemSpec>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ItemSpec {
  #[serde(rename_all = "camelCase")]
  Item {
    id: String,
    label: String,
    /// as Tauri reads one ("CmdOrCtrl+Shift+H"); an item whose keys it can't read has none
    #[serde(default)]
    accelerator: Option<String>,
    #[serde(default)]
    disabled: bool,
    /// Some for an item that is on or off
    #[serde(default)]
    checked: Option<bool>,
  },
  Separator,
  /// a group's small heading: an item that can't be chosen
  Heading {
    label: String,
  },
}

/// What the system's own menus hold, by the names Tauri has for them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Standard {
  Services,
  Hide,
  HideOthers,
  ShowAll,
  Quit,
  Undo,
  Redo,
  Cut,
  Copy,
  Paste,
  SelectAll,
  Minimize,
  Maximize,
  Fullscreen,
  CloseWindow,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Entry {
  Ours(ItemSpec),
  Standard(Standard),
  Separator,
}

/// Whether this system has a menu bar of its own for the app (see the top of this file).
pub const fn native() -> bool {
  cfg!(target_os = "macos")
}

/// The whole menu bar: the interface's menus in their order, the app's first, with the system's items after the app
/// menu's own, Edit after File (after the app menu when there is no File), and Window last.
pub fn layout(menus: &[MenuSpec]) -> Vec<(String, Vec<Entry>)> {
  let ours = |menu: &MenuSpec| {
    menu
      .items
      .iter()
      .cloned()
      .map(Entry::Ours)
      .collect::<Vec<_>>()
  };
  let edit = || {
    (
      "Edit".to_string(),
      vec![
        Entry::Standard(Standard::Undo),
        Entry::Standard(Standard::Redo),
        Entry::Separator,
        Entry::Standard(Standard::Cut),
        Entry::Standard(Standard::Copy),
        Entry::Standard(Standard::Paste),
        Entry::Standard(Standard::SelectAll),
      ],
    )
  };
  let mut bar = Vec::new();
  let app = menus.iter().find(|menu| menu.app);
  let mut first = app.map(ours).unwrap_or_default();
  if !first.is_empty() {
    first.push(Entry::Separator);
  }
  first.extend([
    Entry::Standard(Standard::Services),
    Entry::Separator,
    Entry::Standard(Standard::Hide),
    Entry::Standard(Standard::HideOthers),
    Entry::Standard(Standard::ShowAll),
    Entry::Separator,
    Entry::Standard(Standard::Quit),
  ]);
  bar.push((
    app.map_or_else(|| "App".to_string(), |menu| menu.label.clone()),
    first,
  ));
  let rest = menus.iter().filter(|menu| !menu.app).collect::<Vec<_>>();
  let has_file = rest.iter().any(|menu| menu.label == "File");
  if !has_file {
    bar.push(edit());
  }
  for menu in rest {
    bar.push((menu.label.clone(), ours(menu)));
    if menu.label == "File" {
      bar.push(edit());
    }
  }
  bar.push((
    "Window".to_string(),
    vec![
      Entry::Standard(Standard::Minimize),
      Entry::Standard(Standard::Maximize),
      Entry::Standard(Standard::Fullscreen),
      Entry::Separator,
      Entry::Standard(Standard::CloseWindow),
    ],
  ));
  bar
}

/// The interface's id of a chosen item; None for an item that isn't the interface's.
pub fn chosen(id: &str) -> Option<&str> {
  id.strip_prefix(OURS)
}

fn standard<R: Runtime>(
  app: &AppHandle<R>,
  item: Standard,
) -> tauri::Result<PredefinedMenuItem<R>> {
  match item {
    Standard::Services => PredefinedMenuItem::services(app, None),
    Standard::Hide => PredefinedMenuItem::hide(app, None),
    Standard::HideOthers => PredefinedMenuItem::hide_others(app, None),
    Standard::ShowAll => PredefinedMenuItem::show_all(app, None),
    Standard::Quit => PredefinedMenuItem::quit(app, None),
    Standard::Undo => PredefinedMenuItem::undo(app, None),
    Standard::Redo => PredefinedMenuItem::redo(app, None),
    Standard::Cut => PredefinedMenuItem::cut(app, None),
    Standard::Copy => PredefinedMenuItem::copy(app, None),
    Standard::Paste => PredefinedMenuItem::paste(app, None),
    Standard::SelectAll => PredefinedMenuItem::select_all(app, None),
    Standard::Minimize => PredefinedMenuItem::minimize(app, None),
    Standard::Maximize => PredefinedMenuItem::maximize(app, None),
    Standard::Fullscreen => PredefinedMenuItem::fullscreen(app, None),
    Standard::CloseWindow => PredefinedMenuItem::close_window(app, None),
  }
}

fn ours<R: Runtime>(app: &AppHandle<R>, item: &ItemSpec) -> tauri::Result<Box<dyn IsMenuItem<R>>> {
  Ok(match item {
    ItemSpec::Separator => Box::new(PredefinedMenuItem::separator(app)?),
    ItemSpec::Heading { label } => Box::new(MenuItem::new(app, label, false, None::<&str>)?),
    ItemSpec::Item {
      id,
      label,
      accelerator,
      disabled,
      checked,
    } => {
      let id = format!("{OURS}{id}");
      // keys the system can't take as a menu's (or has taken already) leave the item without them, not out
      let make = |keys: Option<&str>| -> tauri::Result<Box<dyn IsMenuItem<R>>> {
        Ok(match checked {
          Some(checked) => Box::new(CheckMenuItem::with_id(
            app, &id, label, !disabled, *checked, keys,
          )?),
          None => Box::new(MenuItem::with_id(app, &id, label, !disabled, keys)?),
        })
      };
      match make(accelerator.as_deref()) {
        Ok(item) => item,
        Err(_) if accelerator.is_some() => make(None)?,
        Err(err) => return Err(err),
      }
    }
  })
}

/// Makes `menus` the app's menu bar. False, and nothing done, where the window keeps its own (`native`).
pub fn set<R: Runtime>(app: &AppHandle<R>, menus: &[MenuSpec]) -> tauri::Result<bool> {
  if !native() {
    return Ok(false);
  }
  let bar = Menu::new(app)?;
  for (label, entries) in layout(menus) {
    let menu = Submenu::new(app, label, true)?;
    for entry in entries {
      match entry {
        Entry::Ours(item) => menu.append(ours(app, &item)?.as_ref())?,
        Entry::Standard(item) => menu.append(&standard(app, item)?)?,
        Entry::Separator => menu.append(&PredefinedMenuItem::separator(app)?)?,
      }
    }
    bar.append(&menu)?;
  }
  app.set_menu(bar)?;
  Ok(true)
}

#[cfg(test)]
mod tests {
  use super::*;

  fn item(id: &str, label: &str) -> ItemSpec {
    ItemSpec::Item {
      id: id.into(),
      label: label.into(),
      accelerator: None,
      disabled: false,
      checked: None,
    }
  }

  #[test]
  fn the_interfaces_menus_as_it_sends_them() {
    let menus: Vec<MenuSpec> = serde_json::from_str(
      r#"[{ "label": "noshi", "app": true, "items": [
            { "kind": "item", "id": "0.0", "label": "About noshi" },
            { "kind": "separator" },
            { "kind": "item", "id": "0.2", "label": "Hide the Bar", "accelerator": "CmdOrCtrl+Shift+F", "checked": true },
            { "kind": "heading", "label": "Occult" },
            { "kind": "item", "id": "0.4", "label": "Next Site", "disabled": true }] }]"#,
    )
    .unwrap();
    assert!(menus[0].app);
    assert_eq!(menus[0].items[0], item("0.0", "About noshi"));
    assert_eq!(menus[0].items[1], ItemSpec::Separator);
    assert_eq!(
      menus[0].items[2],
      ItemSpec::Item {
        id: "0.2".into(),
        label: "Hide the Bar".into(),
        accelerator: Some("CmdOrCtrl+Shift+F".into()),
        disabled: false,
        checked: Some(true),
      }
    );
    assert_eq!(
      menus[0].items[3],
      ItemSpec::Heading {
        label: "Occult".into()
      }
    );
    assert!(matches!(
      &menus[0].items[4],
      ItemSpec::Item { disabled: true, .. }
    ));
  }

  #[test]
  fn the_systems_menus_go_round_the_interfaces() {
    let menu = |label: &str, app: bool| MenuSpec {
      label: label.into(),
      app,
      items: vec![item("x", "One")],
    };
    let bar = layout(&[
      menu("noshi", true),
      menu("File", false),
      menu("Go", false),
      menu("Agent", false),
    ]);
    assert_eq!(
      bar
        .iter()
        .map(|(label, _)| label.as_str())
        .collect::<Vec<_>>(),
      ["noshi", "File", "Edit", "Go", "Agent", "Window"]
    );
    // the app menu: its own items, then what every Mac app has, Quit last
    assert_eq!(bar[0].1.first(), Some(&Entry::Ours(item("x", "One"))));
    assert_eq!(bar[0].1.last(), Some(&Entry::Standard(Standard::Quit)));
    assert!(bar[0].1.contains(&Entry::Standard(Standard::Hide)));
    // Edit is the system's, whole: text fields need it
    assert!(bar[2].1.contains(&Entry::Standard(Standard::Paste)));
    assert_eq!(
      bar[5].1.last(),
      Some(&Entry::Standard(Standard::CloseWindow))
    );

    // without a File menu Edit follows the app's; without an app menu there is still one, with Quit
    let bar = layout(&[menu("Go", false)]);
    assert_eq!(
      bar
        .iter()
        .map(|(label, _)| label.as_str())
        .collect::<Vec<_>>(),
      ["App", "Edit", "Go", "Window"]
    );
    assert_eq!(bar[0].1.first(), Some(&Entry::Standard(Standard::Services)));
  }

  #[test]
  fn only_the_interfaces_items_are_said_back() {
    assert_eq!(chosen("ni:2.3"), Some("2.3"));
    assert_eq!(chosen("quit"), None);
  }
}
