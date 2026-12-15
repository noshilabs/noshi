// The New Internet as a browser sees it: Go to's input read into a
// place (a name and a file of its site, a version pinned by number or by block, an inscription id or number, an
// address, a webring's link, an about: page, the old web, or words), resolved through the mirror into a Target; files
// fetched by inscription id (a content never changes) and the files of pages shown kept on this computer; what's new
// on the network, its webrings, a random site, search and guestbooks; bookmarks and history; and each
// site served from an origin of its own (`serve`, the desktop's nisite://<host>/ protocol), never the app's.
//
//   $NI_HOME/browser/<network>/bookmarks.json   bookmarks: a name follows its newest version, a pin stays
//   $NI_HOME/browser/<network>/history.json     places visited, newest first (500 at most)
//   $NI_HOME/browser/<network>/places.json      the last answer for each place, for when the mirror is out of reach
//   $NI_HOME/cache/<network>/<site>/<id>, <id>.json
//                                               the files of the pages each site showed (its own origin's host), as
//                                               a browser shows them, and their type; 256 MB in all, the least
//                                               recently used going first (index.json)
//
// Files are kept apart by the site that asked for them, in memory and on disk, so a page can't time whether this
// computer saw another site's: a site's own files come from its own copy, or from the mirror.
//
// Browsing never spends and needs no unlocked wallet; it needs a mirror (Endpoints.indexer) and ord. The shapes are
// the interface's (apps/desktop/ui/src/backend/types.ts): camelCase, times in RFC 3339, `| null` fields always there.

use {
  crate::{
    clients::{GuestbookRules, OrdInscription, RingInfo, SiteInfo, SiteVersionBrief, base64},
    error::{Error, Result},
    network::Network,
    ni::Ni,
    site::sha256_hex,
    store::{iso_time, read_json, write_json},
  },
  bitcoin::secp256k1::rand::{Rng, thread_rng},
  futures::{StreamExt, stream},
  ni_protocol::{
    HostName, Op, Pin, host_name, is_inscription_id, normalize_name, normalize_path, parse_pin,
    site_host, trim_space,
  },
  serde::{Deserialize, Serialize},
  std::{
    collections::{BTreeMap, HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex},
  },
};

/// Places History keeps.
pub const MAX_HISTORY: usize = 500;
/// The chain an inscription only the mirror's --proxy knows is on (PROTOCOL.md: Bitcoin ids resolve through it).
const BITCOIN: &str = "bitcoin";
/// Answers kept for when the mirror is out of reach.
const MAX_PLACES: usize = 200;
/// Files kept in memory at once, in bytes: the least recently used go first.
const MEMORY_BYTES: usize = 64 << 20;
/// Files of pages shown kept on this computer at most, per network, in bytes: the least recently used go first.
const DISK_BYTES: u64 = 256 << 20;
/// Names seen behind h--… hosts kept at most (such a host can't be read back): the oldest go first.
const MAX_HOSTS: usize = 4096;
/// Where what the app looks up for itself is kept (titles, Go to's answers), apart from every site's.
const APP: &str = "app";
/// A site's files are looked up again after this long (ms): a new version shows within it.
const TREE_MS: u64 = 10_000;
/// Requests a list sends at once.
const AT_ONCE: usize = 8;
/// The first bytes of a page its title is read from, and a title's length at most (as the mirrors read them).
const TITLE_BYTES: usize = 64 << 10;
const MAX_TITLE_CHARS: usize = 128;
/// The site protocol's scheme (the desktop registers it), and the prefix of a host that is an inscription's id.
pub const SITE_SCHEME: &str = "nisite";
const ID_HOST: &str = "i--";
/// The launch webrings' titles, exactly as noshi opens them (packages/launch-kit/rings/titles.json, in order;
/// research/launch-neighborhoods.md, section 3). The project makes them as children of the network's directory;
/// where there is no directory yet, the oldest webring with one of these titles is featured on the start page.
pub const NEIGHBORHOODS: &[&str] = &[
  "Area51",
  "Arcade",
  "Litecoin",
  "Museum",
  "Open Source",
  "Chainworks",
  "Occult",
  "Demoscene",
  "Athens",
  "SoHo",
];

/// The demo network's neighborhoods (tools/seed-playground.mjs): GeoCities' 41 as the demo spells them, and three
/// of ours (Arcade, Newcomers, Lounge). Featured by title on regtest and the playground only, beside the launch
/// titles, so a demo seeded before the launch list keeps its neighborhoods.
pub const DEMO_NEIGHBORHOODS: &[&str] = &[
  "Area 51",
  "Arcade",
  "Athens",
  "Newcomers",
  "Heartland",
  "Hollywood",
  "SoHo",
  "Tokyo",
  "Paris",
  "Lounge",
  "Augusta",
  "Baja",
  "Bourbon Street",
  "Broadway",
  "Cape Canaveral",
  "Capitol Hill",
  "College Park",
  "Colosseum",
  "Enchanted Forest",
  "Eureka",
  "Fashion Avenue",
  "Hot Springs",
  "Madison Avenue",
  "Motor City",
  "Napa Valley",
  "Nashville",
  "Pentagon",
  "Petsburgh",
  "Picket Fence",
  "Pipeline",
  "Rain Forest",
  "Research Triangle",
  "Rodeo Drive",
  "Silicon Valley",
  "South Beach",
  "Sunset Strip",
  "Television City",
  "The Tropics",
  "Times Square",
  "Vienna",
  "Wall Street",
  "Wellesley",
  "West Hollywood",
  "Yosemite",
];

/// A title the start page features where the network has no directory: a launch title, or on a demo network one of
/// the demo's own.
pub fn neighborhood_title(network: Network, title: &str) -> bool {
  NEIGHBORHOODS.contains(&title)
    || (matches!(network, Network::Regtest | Network::Playground)
      && DEMO_NEIGHBORHOODS.contains(&title))
}

/// Shared parent of the launch webrings, confirmed in Litecoin block 3,230,187.
pub const MAINNET_DIRECTORY: &str =
  "f2189850d768b5f7bd81974652013980274fd739ac36bf493d5d62666cf3b150i0";

/// How long what the playground said its directory is counts.
const DIRECTORY_MS: u64 = 10 * 60 * 1000;

/// The directory of a network: an inscription the project holds, whose children are the featured neighborhoods. Only
/// its holder can make a child, so a title alone features nothing. None until the project has inscribed one there
/// (MAINNET_DIRECTORY): the oldest ring of each title is featured then. Pinned here, in the release, and in no
/// setting: a directory anyone could set would let anyone say what is featured. The playground isn't pinned: its
/// chain is made anew when it is reseeded, so its API says its own (Ni::featured_directory).
pub fn directory(network: Network) -> Option<&'static str> {
  match network {
    Network::Mainnet => Some(MAINNET_DIRECTORY).filter(|id| !id.is_empty()),
    Network::Testnet => None,
    Network::Regtest | Network::Playground => None,
  }
}

/// What an anonymous guestbook entry shows as its signer.
pub const ANONYMOUS: &str = "Anonymous";

// ---------------------------------------------------------------- places: what Go to's input is

/// A webring link's step, as mirrors serve them (/ni/ring/<id>/next?from=<name>).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RingStep {
  Next,
  Prev,
  Random,
  List,
}

impl RingStep {
  fn as_str(self) -> &'static str {
    match self {
      Self::Next => "next",
      Self::Prev => "prev",
      Self::Random => "random",
      Self::List => "list",
    }
  }

  fn parse(text: &str) -> Option<Self> {
    Some(match text {
      "next" => Self::Next,
      "prev" => Self::Prev,
      "random" => Self::Random,
      "list" => Self::List,
      _ => return None,
    })
  }
}

/// Go to's input, read (the interface's lib/location.ts reads it the same way).
#[derive(Clone, Debug, PartialEq)]
pub enum Place {
  /// a file of a name's site (index.html for "" and folders), in its newest version or a pinned one
  Name {
    name: String,
    path: String,
    pin: Pin,
  },
  /// an inscription by id, with a path in it when it is a site's root
  Id {
    id: String,
    path: Option<String>,
  },
  /// an inscription by number: `#428`
  Number(u64),
  /// a webring by its inscription's number: `ring:428`, as the bar shows a ring's page
  RingNumber(u64),
  Address(String),
  /// a webring's link: ring/<id or number>/next?from=<name>
  Ring {
    ring: String,
    step: RingStep,
    from: Option<String>,
  },
  /// the browser's own pages: about:home, about:new…
  About(String),
  /// http and https: the old web, which opens in the system's browser
  Web(String),
  /// anything else: words to search for
  Search(String),
}

/// A file's path in a site as typed: "" and folders ("photos/") are their index.html; None when it can't be a path.
pub fn site_path(raw: &str) -> Option<String> {
  let path = raw.trim_start_matches('/');
  let full = if path.is_empty() || path.ends_with('/') {
    format!("{path}index.html")
  } else {
    path.to_string()
  };
  normalize_path(&full).map(String::from)
}

/// "bob.ltc", "bob.ltc/about.html", "bob.ltc@2/", "bob.ltc@h24100/photos/": where the Go to bar says you are.
pub fn format_location(name: &str, path: &str, pin: Pin) -> String {
  let base = match pin {
    Pin::Head => name.to_string(),
    Pin::Version(n) => format!("{name}@{n}"),
    Pin::Height(h) => format!("{name}@h{h}"),
  };
  let shown = if path == "index.html" {
    ""
  } else {
    path
      .strip_suffix("index.html")
      .filter(|p| p.ends_with('/'))
      .unwrap_or(path)
  };
  match (shown.is_empty(), pin) {
    (true, Pin::Head) => base,
    (true, _) => format!("{base}/"),
    (false, _) => format!("{base}/{shown}"),
  }
}

fn strip_prefix_ignore_case<'a>(text: &'a str, prefix: &str) -> Option<&'a str> {
  let head = text.get(..prefix.len())?;
  head
    .eq_ignore_ascii_case(prefix)
    .then(|| &text[prefix.len()..])
}

/// A query string's value for `key`, percent-decoded ('+' is a space).
fn query_value(query: &str, key: &str) -> Option<String> {
  query.split('&').find_map(|pair| {
    let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
    (percent_decode(k) == key).then(|| percent_decode(v))
  })
}

fn percent_decode(text: &str) -> String {
  let bytes = text.as_bytes();
  let hex = |b: u8| char::from(b).to_digit(16);
  let mut out = Vec::with_capacity(bytes.len());
  let mut i = 0;
  while i < bytes.len() {
    match bytes[i] {
      b'+' => out.push(b' '),
      b'%' if i + 2 < bytes.len() => match (hex(bytes[i + 1]), hex(bytes[i + 2])) {
        (Some(high), Some(low)) => {
          out.push((high * 16 + low) as u8);
          i += 2;
        }
        _ => out.push(b'%'),
      },
      b => out.push(b),
    }
    i += 1;
  }
  String::from_utf8_lossy(&out).into_owned()
}

/// `@2` or `@h24100` at the end of a location's first part: the name before it and the pin. Anything else is no pin.
fn split_pin(head: &str) -> (&str, Pin) {
  if let Some(at) = head.rfind('@') {
    let tail = &head[at + 1..];
    let (height, digits) = match tail.strip_prefix(['h', 'H']) {
      Some(digits) => (true, digits),
      None => (false, tail),
    };
    if (1..=9).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()) {
      let n = digits.parse::<u64>().unwrap_or(0);
      if n > 0 {
        return (
          &head[..at],
          if height {
            Pin::Height(n)
          } else {
            Pin::Version(n)
          },
        );
      }
    }
  }
  (head, Pin::Head)
}

impl Place {
  pub fn parse(input: &str, network: Network) -> Self {
    let t = trim_space(input);
    if strip_prefix_ignore_case(t, "http://").is_some()
      || strip_prefix_ignore_case(t, "https://").is_some()
    {
      return Self::Web(t.into());
    }
    if let Some(page) = strip_prefix_ignore_case(t, "about:")
      && page.bytes().all(|b| b.is_ascii_alphabetic())
    {
      let page = page.to_ascii_lowercase();
      return Self::About(if page.is_empty() { "home".into() } else { page });
    }
    // ni://bob.ltc/… and the mirrors' /ni/bob.ltc/… are the same place as bob.ltc/…
    let rest = strip_prefix_ignore_case(t, "ni://").unwrap_or(t);
    let rest = strip_prefix_ignore_case(rest, "/ni/").unwrap_or(rest);
    if let Some(ring) = Self::ring_link(rest) {
      return ring;
    }
    if let Some(digits) = strip_prefix_ignore_case(rest, "ring:")
      && (1..=12).contains(&digits.len())
      && digits.bytes().all(|b| b.is_ascii_digit())
    {
      return Self::RingNumber(digits.parse().unwrap_or(0));
    }
    if let Some(digits) = rest.strip_prefix('#')
      && (1..=12).contains(&digits.len())
      && digits.bytes().all(|b| b.is_ascii_digit())
    {
      return Self::Number(digits.parse().unwrap_or(0));
    }
    if !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_alphanumeric()) {
      let address = rest.to_ascii_lowercase();
      if crate::address::is_address(&address, network) {
        return Self::Address(address);
      }
    }
    let before_hash = rest.split_once('#').map_or(rest, |(before, _)| before);
    let bare = before_hash
      .split_once('?')
      .map_or(before_hash, |(before, _)| before);
    let (head, tail) = bare
      .split_once('/')
      .map_or((bare, None), |(h, t)| (h, Some(t)));
    let id = head.to_ascii_lowercase();
    if is_inscription_id(&id) {
      return Self::Id {
        id,
        path: tail.and_then(site_path),
      };
    }
    if !bare.chars().any(char::is_whitespace) && head.contains('.') {
      let (who, pin) = split_pin(head);
      if let (Some(name), Some(path)) = (normalize_name(who), site_path(tail.unwrap_or(""))) {
        return Self::Name { name, path, pin };
      }
    }
    Self::Search(t.into())
  }

  /// ring/<id or number>/next|prev|random|list[/][?from=<name>]
  fn ring_link(rest: &str) -> Option<Self> {
    let rest = strip_prefix_ignore_case(rest, "ring/")?;
    let (path, query) = rest.split_once('?').unwrap_or((rest, ""));
    let path = path.strip_suffix('/').unwrap_or(path);
    let (ring, step) = path.split_once('/')?;
    let ring = ring.to_ascii_lowercase();
    let step = RingStep::parse(&step.to_ascii_lowercase())?;
    let number = (1..=12).contains(&ring.len()) && ring.bytes().all(|b| b.is_ascii_digit());
    if !is_inscription_id(&ring) && !number {
      return None;
    }
    let from = query_value(query, "from").and_then(|from| who_of(&from));
    Some(Self::Ring { ring, step, from })
  }

  /// Where the Go to bar says this place is.
  pub fn location(&self) -> String {
    match self {
      Self::Name { name, path, pin } => format_location(name, path, *pin),
      Self::Id { id, path } => match path.as_deref() {
        None | Some("index.html") => id.clone(),
        Some(path) => format!("{id}/{path}"),
      },
      Self::Number(n) => format!("#{n}"),
      Self::RingNumber(n) => format!("ring:{n}"),
      Self::Address(address) => address.clone(),
      Self::Ring { ring, step, from } => format!(
        "ring/{ring}/{}{}",
        step.as_str(),
        from
          .as_ref()
          .map(|f| format!("?from={f}"))
          .unwrap_or_default()
      ),
      Self::About(page) => format!("about:{page}"),
      Self::Web(url) | Self::Search(url) => url.clone(),
    }
  }
}

/// A name or a site's root, as a ring lists it or a link says it.
fn who_of(text: &str) -> Option<String> {
  let lower = text.trim().to_ascii_lowercase();
  if is_inscription_id(&lower) {
    return Some(lower);
  }
  normalize_name(text)
}

// ---------------------------------------------------------------- what a place is: Target

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TargetKind {
  /// a page of a site
  Site,
  /// any other file of one
  File,
  /// claimed, with no site yet
  Name,
  /// nobody holds the name
  Free,
  Ring,
  /// anything else inscribed
  Inscription,
  /// what an owner holds
  Address,
  #[default]
  Search,
  /// the browser's own pages
  About,
  /// the old web
  Web,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Ids {
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub registration: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub root: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub commit: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub file: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub ring: Option<String>,
}

/// Who holds a name, a site or a ring: an address, and the name they are known by when they have one.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Owner {
  pub address: String,
  pub name: Option<String>,
}

/// The version a site page shows, of how many are in blocks.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Shown {
  pub number: u64,
  pub of: u64,
  pub height: Option<u32>,
  pub message: Option<String>,
  pub at: String,
}

/// A version of a site, as Page Info's strip lists it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TargetVersion {
  pub number: u64,
  pub commit: String,
  pub height: Option<u32>,
  pub message: Option<String>,
  pub at: String,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Holds {
  pub names: Vec<String>,
  pub rings: Vec<String>,
}

/// A place, resolved: what it is, where the bar says it is, and what the browser may offer on it. The app fills in
/// what only it knows (its own site's id, draft changes, a version on its way, the page's own origin).
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Target {
  pub kind: TargetKind,
  pub location: String,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub name: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub path: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub pinned: Option<bool>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub title: Option<String>,
  pub ids: Ids,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub owner: Option<Owner>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub version: Option<Shown>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub tree: Option<BTreeMap<String, String>>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub missing: Option<bool>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub rings: Option<Vec<String>>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub upcoming: Option<u64>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub changes: Option<usize>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub site_id: Option<String>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub history: Option<Vec<TargetVersion>>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub nearby: Option<Vec<String>>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub holds: Option<Holds>,
  #[serde(skip_serializing_if = "Option::is_none")]
  pub query: Option<String>,
  /// where the page itself loads from, in an origin of its own (the desktop: nisite://<host>/<path>)
  #[serde(skip_serializing_if = "Option::is_none")]
  pub url: Option<String>,
  /// what a lone inscription says it is (text/html, image/png…): a page of one is shown as a site is
  #[serde(skip_serializing_if = "Option::is_none")]
  pub content_type: Option<String>,
  /// the chain it is on when it isn't this one: "bitcoin", an inscription only the mirror's --proxy knows
  #[serde(skip_serializing_if = "Option::is_none")]
  pub chain: Option<String>,
  /// this wallet holds it
  pub yours: bool,
  /// this wallet can publish its next version
  pub editable: bool,
  /// nobody holds the name
  pub claimable: bool,
  /// blocks the mirror is behind the chain's tip
  pub behind: u32,
  /// the block the answer is from
  pub height: u32,
}

impl Target {
  fn new(kind: TargetKind, location: impl Into<String>) -> Self {
    Self {
      kind,
      location: location.into(),
      ..Self::default()
    }
  }

  fn titled(mut self, title: impl Into<String>) -> Self {
    self.title = Some(title.into());
    self
  }

  fn named(mut self, name: &str) -> Self {
    self.name = Some(name.into());
    self
  }
}

/// The browser's own pages and their titles.
fn about_title(page: &str) -> String {
  match page {
    "home" => "The New Internet".into(),
    "new" => "What's New".into(),
    "rings" => "Webrings".into(),
    "cool" => "What's Cool".into(),
    "network" => "Litecoin, live".into(),
    "history" => "History".into(),
    "bookmarks" => "Bookmarks".into(),
    "help" => "Help".into(),
    other => format!("about:{other}"),
  }
}

/// Where the bar shows a webring: `ring:<number>`, or its id while the mirror doesn't say its number.
fn ring_location(id: &str, number: Option<i64>) -> String {
  match number {
    Some(n) if n >= 0 => format!("ring:{n}"),
    _ => id.into(),
  }
}

/// A site's name, or its root shortened, for a title when it has none.
fn location_title(location: &str) -> String {
  match is_inscription_id(location) {
    true => short_id(location),
    false => location.into(),
  }
}

/// "e5f3…a4e1i2" for a title when nothing better is known.
fn short_id(id: &str) -> String {
  match id.len() > 16 {
    true => format!("{}…{}", &id[..6], &id[id.len() - 6..]),
    false => id.into(),
  }
}

// ---------------------------------------------------------------- the browser's other shapes

/// A file as the browser loads it: by inscription id, so a copy never goes stale.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageFile {
  pub location: String,
  pub id: String,
  pub content_type: String,
  pub bytes: u64,
  /// UTF-8 text for text files, else null
  pub text: Option<String>,
  pub base64: String,
  /// "mirror", or "cache": this computer's copy, while the mirror is out of reach
  pub from: String,
  pub fetched_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FeedRingRef {
  pub id: String,
  pub title: String,
}

pub use crate::clients::{FileEntry, FilePage, FileShelf, FileType, NameEntry, NamePage};

/// A token on the network, as Files' Tokens tab lists them: a rune (ord's own index) or an LTC-20 (the mirror's,
/// counted as ord20-indexer counts them). Amounts are exact decimal text in whole tokens, so nothing here rounds.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TokenEntry {
  /// `rune` or `ltc20`
  pub standard: &'static str,
  /// a rune's spaced name (`LITECOIN•MUSIC`), an LTC-20's tick (`lite`)
  pub name: String,
  /// a rune's id (`<block>:<tx>`), an LTC-20's deploy inscription
  pub id: String,
  pub symbol: Option<String>,
  pub decimals: u8,
  /// the most there can ever be: a rune's premine and every mint its terms allow, an LTC-20's max
  pub supply: String,
  /// how much exists so far
  pub minted: String,
  /// how many addresses hold some (LTC-20 only: ord doesn't count a rune's holders)
  pub holders: Option<i64>,
  pub mints: String,
  pub height: u64,
  pub time: u64,
  /// a rune's number, an LTC-20 deploy's inscription number
  pub number: i64,
}

/// A page of tokens, newest first, and where the next one starts.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TokenPage {
  pub tokens: Vec<TokenEntry>,
  pub next: Option<String>,
}

/// What the wallet holds of one token, over all its addresses.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TokenHeld {
  pub standard: &'static str,
  pub name: String,
  pub symbol: Option<String>,
  pub amount: String,
  /// LTC-20: how much of it is written into transfers not yet sent
  pub transferable: Option<String>,
}

/// The wallet's tokens; each standard None when the mirror can't say (no rune index, or no LTC-20 count).
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct TokenHoldings {
  pub runes: Option<Vec<TokenHeld>>,
  pub ltc20: Option<Vec<TokenHeld>>,
}

/// `value` in a unit `scale` places smaller, as plain decimal text (no trailing zeros).
pub fn in_units(value: u128, scale: u8) -> String {
  let digits = value.to_string();
  let scale = usize::from(scale);
  if scale == 0 {
    return digits;
  }
  let padded = format!("{digits:0>width$}", width = scale + 1);
  let (whole, part) = padded.split_at(padded.len() - scale);
  let part = part.trim_end_matches('0');
  if part.is_empty() {
    whole.into()
  } else {
    format!("{whole}.{part}")
  }
}

/// The sum of two non-negative decimal texts, exactly (no trailing zeros); a text that isn't one counts as 0.
pub fn add_amounts(a: &str, b: &str) -> String {
  let split = |text: &str| -> (String, String) {
    let ok = !text.is_empty()
      && text.chars().all(|c| c.is_ascii_digit() || c == '.')
      && text.matches('.').count() <= 1;
    if !ok {
      return ("0".into(), String::new());
    }
    let (whole, part) = text.split_once('.').unwrap_or((text, ""));
    (
      if whole.is_empty() {
        "0".into()
      } else {
        whole.into()
      },
      part.into(),
    )
  };
  let ((aw, ap), (bw, bp)) = (split(a), split(b));
  let scale = ap.len().max(bp.len());
  let a = format!("{aw}{ap:0<scale$}");
  let b = format!("{bw}{bp:0<scale$}");
  let width = a.len().max(b.len());
  let (a, b) = (format!("{a:0>width$}"), format!("{b:0>width$}"));
  let mut out = Vec::with_capacity(width + 1);
  let mut carry = 0;
  for (x, y) in a.bytes().rev().zip(b.bytes().rev()) {
    let sum = (x - b'0') + (y - b'0') + carry;
    out.push(b'0' + sum % 10);
    carry = sum / 10;
  }
  if carry > 0 {
    out.push(b'0' + carry);
  }
  out.reverse();
  let digits = String::from_utf8(out).unwrap();
  let (whole, part) = digits.split_at(digits.len() - scale);
  let whole = whole.trim_start_matches('0');
  let whole = if whole.is_empty() { "0" } else { whole };
  let part = part.trim_end_matches('0');
  if part.is_empty() {
    whole.into()
  } else {
    format!("{whole}.{part}")
  }
}

impl TokenEntry {
  fn of_rune(id: String, rune: crate::clients::RuneListing) -> Self {
    let terms = rune.terms.as_ref();
    let amount = terms.and_then(|terms| terms.amount).unwrap_or(0);
    let cap = terms.and_then(|terms| terms.cap).unwrap_or(0);
    let supply = rune.premine.saturating_add(cap.saturating_mul(amount));
    let minted = rune
      .premine
      .saturating_add(rune.mints.saturating_mul(amount));
    Self {
      standard: "rune",
      name: rune.spaced_rune,
      id,
      symbol: rune.symbol.map(String::from),
      decimals: rune.divisibility,
      supply: in_units(supply, rune.divisibility),
      minted: in_units(minted, rune.divisibility),
      holders: None,
      mints: rune.mints.to_string(),
      height: rune.block,
      time: rune.timestamp,
      number: i64::try_from(rune.number).unwrap_or(i64::MAX),
    }
  }

  fn of_ltc20(token: crate::clients::Ltc20Token) -> Self {
    Self {
      standard: "ltc20",
      name: token.tick,
      id: token.id,
      symbol: None,
      decimals: token.dec,
      supply: token.max,
      minted: token.minted,
      holders: Some(token.holders),
      mints: token.mints.to_string(),
      height: u64::from(token.height),
      time: token.time,
      number: token.number,
    }
  }
}

/// What ord says of one inscription beyond its content: who holds it, where it sits, and what it is a child of.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileInfo {
  pub address: Option<String>,
  /// `<txid>:<vout>:<offset>`
  pub satpoint: String,
  /// the output's value, in litoshi (in sats on Bitcoin)
  pub value: Option<u64>,
  pub parents: Vec<String>,
  /// when it was inscribed (its block's time), seconds since 1970
  pub time: Option<u64>,
  /// "bitcoin" when only the mirror's --proxy knows it (Target's `chain`)
  #[serde(skip_serializing_if = "Option::is_none")]
  pub chain: Option<String>,
}

/// A mirror from before it kept files by their type.
fn files_unlisted(mirror: &str) -> Error {
  Error::Setup(format!(
    "{mirror} doesn't list files by type: it needs a newer mirror"
  ))
}

/// One line of What's New.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedEntry {
  pub id: String,
  /// site, version, ring or guestbook
  pub kind: String,
  /// the name (or the site's root) it is about
  pub name: String,
  pub title: Option<String>,
  pub note: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub version: Option<u64>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub ring: Option<FeedRingRef>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub from: Option<String>,
  pub height: u32,
  pub at: String,
}

/// A member of a webring.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RingSite {
  /// Stable identity even when the site has no name or uses an alias.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub site: Option<String>,
  pub name: String,
  pub title: Option<String>,
  pub version: Option<u64>,
  pub updated_at: Option<String>,
}

/// A webring and its current member sites.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Webring {
  pub id: String,
  pub title: String,
  pub owner: Owner,
  pub members: Vec<RingSite>,
  /// sites that list the ring but that it doesn't list yet: join requests, for its owner to add
  pub requests: Vec<RingSite>,
  pub mine: bool,
  /// featured on the start page, GeoCities style
  pub neighborhood: bool,
  pub height: Option<u32>,
}

/// A search hit across the network.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NetworkHit {
  /// site, name, ring or free
  pub kind: String,
  pub location: String,
  pub title: String,
  pub detail: String,
}

/// A guestbook entry as the interface shows it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct GuestbookEntry {
  pub id: String,
  /// the name the sign proves; None: anonymous
  pub from: Option<String>,
  pub text: String,
  pub height: u32,
  pub at: String,
}

/// A site's guestbook as the interface shows it: newest first, as its owner's rules leave it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Guestbook {
  /// the site's root
  pub site: String,
  /// the name asked for; None when asked by root
  pub name: Option<String>,
  pub rules: GuestbookRules,
  pub entries: Vec<GuestbookEntry>,
  /// the entries the rules let through, and those they leave out
  pub count: u64,
  pub hidden: u64,
  /// there are older entries: ask again with `before` the last one's id
  pub more: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bookmark {
  pub id: String,
  pub location: String,
  pub title: String,
  pub folder: Option<String>,
  /// What's New > Following reports its new versions and guestbook entries
  pub follow: bool,
  pub created_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Visit {
  pub location: String,
  pub title: String,
  pub at: String,
}

/// A change to a bookmark: what is None stays.
#[derive(Clone, Debug, Default)]
pub struct BookmarkUpdate {
  pub title: Option<String>,
  pub folder: Option<Option<String>>,
  pub follow: Option<bool>,
}

// ---------------------------------------------------------------- what is kept

/// A file, as a browser shows it (br and gzip decoded).
#[derive(Debug)]
struct Kept {
  content_type: String,
  body: Arc<Vec<u8>>,
  /// when this computer got it (ms)
  fetched_ms: u64,
}

/// Files in memory, by "<site>/<id>", with when each was last used (a count of uses).
#[derive(Default)]
struct Files {
  by_key: HashMap<String, (Arc<Kept>, u64)>,
  bytes: usize,
  uses: u64,
}

/// The files on disk (cache/<network>/index.json), by "<site>/<id>": each one's size and when it was last used (ms).
#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize)]
struct OnDisk {
  bytes: u64,
  used: u64,
}

/// Names behind h--… hosts, oldest first.
#[derive(Default)]
struct Hosts {
  by_hash: HashMap<String, String>,
  order: VecDeque<String>,
}

/// A site version's files, as the site protocol serves them.
#[derive(Clone, Debug)]
struct Tree {
  files: BTreeMap<String, String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct KeptPlace {
  target: Target,
  at: u64,
}

/// What browsing keeps between calls (one per Ni, so per network).
#[derive(Default)]
pub struct Cache {
  files: Mutex<Files>,
  titles: Mutex<HashMap<String, Option<String>>>,
  /// block heights' timestamps, Unix seconds
  times: Mutex<HashMap<u32, u64>>,
  /// a site's files by name or root and pin, and when they were looked up
  trees: Mutex<HashMap<String, (u64, Tree)>>,
  /// h--… host labels and the names they are the hash of
  hosts: Mutex<Hosts>,
  /// the files on disk, read once
  disk: Mutex<Option<BTreeMap<String, OnDisk>>>,
  /// the mirror didn't answer the last time it was asked
  offline: Mutex<bool>,
  /// one writer at a time for bookmarks, history, places and the address book (contacts.rs)
  pub(crate) writing: Mutex<()>,
}

impl Cache {
  fn set_offline(&self, offline: bool) {
    *self.offline.lock().expect("not poisoned") = offline;
  }

  fn is_offline(&self) -> bool {
    *self.offline.lock().expect("not poisoned")
  }

  fn file(&self, key: &str) -> Option<Arc<Kept>> {
    let mut files = self.files.lock().expect("not poisoned");
    files.uses += 1;
    let uses = files.uses;
    let (kept, used) = files.by_key.get_mut(key)?;
    *used = uses;
    Some(kept.clone())
  }

  fn keep_file(&self, key: &str, kept: Arc<Kept>) {
    let mut files = self.files.lock().expect("not poisoned");
    if files.by_key.contains_key(key) || kept.body.len() > MEMORY_BYTES {
      return;
    }
    files.uses += 1;
    files.bytes += kept.body.len();
    let uses = files.uses;
    files.by_key.insert(key.into(), (kept, uses));
    while files.bytes > MEMORY_BYTES {
      let Some(oldest) = files
        .by_key
        .iter()
        .min_by_key(|(_, (_, used))| *used)
        .map(|(key, _)| key.clone())
      else {
        break;
      };
      if let Some((gone, _)) = files.by_key.remove(&oldest) {
        files.bytes -= gone.body.len();
      }
    }
  }

  fn host(&self, hash: &str) -> Option<String> {
    self
      .hosts
      .lock()
      .expect("not poisoned")
      .by_hash
      .get(hash)
      .cloned()
  }

  fn keep_host(&self, hash: String, name: &str) {
    let mut hosts = self.hosts.lock().expect("not poisoned");
    if hosts.by_hash.insert(hash.clone(), name.into()).is_none() {
      hosts.order.push_back(hash);
    }
    while hosts.order.len() > MAX_HOSTS {
      if let Some(oldest) = hosts.order.pop_front() {
        hosts.by_hash.remove(&oldest);
      }
    }
  }
}

/// A page's title: the first `<title>` in the first 64 KiB of an HTML file, entities decoded, control and
/// bidirectional characters dropped, whitespace collapsed, 128 characters at most (as our ord fork and ni-indexer
/// read titles, so a site's title is the same everywhere). None when it isn't HTML or has none.
pub fn html_title(content_type: &str, body: &[u8]) -> Option<String> {
  let media = content_type.split(';').next().unwrap_or_default();
  if !trim_space(media).eq_ignore_ascii_case("text/html") {
    return None;
  }
  let text = String::from_utf8_lossy(&body[..body.len().min(TITLE_BYTES)]);
  let lower = text.to_ascii_lowercase();
  let mut from = 0;
  let open = loop {
    let at = lower[from..].find("<title")? + from;
    if matches!(
      lower.as_bytes().get(at + 6),
      Some(b'>' | b' ' | b'\t' | b'\n' | b'\r' | b'\x0c' | b'/')
    ) {
      break at;
    }
    from = at + 6;
  };
  let start = lower[open..].find('>')? + open + 1;
  let end = lower[start..].find("</title")? + start;
  let mut title = String::new();
  let mut space = false;
  for c in decode_entities(&text[start..end]).chars() {
    if c == ' ' || unshown(c) {
      space = true;
      continue;
    }
    if space && !title.is_empty() {
      title.push(' ');
    }
    space = false;
    title.push(c);
  }
  let title = title
    .chars()
    .take(MAX_TITLE_CHARS)
    .collect::<String>()
    .trim_end_matches(' ')
    .to_owned();
  (!title.is_empty()).then_some(title)
}

fn unshown(c: char) -> bool {
  matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}'..='\u{9f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// `&amp;` `&lt;` `&gt;` `&quot;` `&apos;` `&nbsp;` (a space) and numeric references; anything else as written.
fn decode_entities(raw: &str) -> String {
  let mut out = String::with_capacity(raw.len());
  let mut rest = raw;
  while let Some(at) = rest.find('&') {
    out.push_str(&rest[..at]);
    rest = &rest[at..];
    let decoded = rest[1..]
      .find(';')
      .filter(|end| *end <= 10)
      .and_then(|end| {
        let entity = &rest[1..=end];
        let c = match entity {
          "amp" => Some('&'),
          "lt" => Some('<'),
          "gt" => Some('>'),
          "quot" => Some('"'),
          "apos" => Some('\''),
          "nbsp" => Some(' '),
          _ => {
            let number = if let Some(hex) = entity
              .strip_prefix("#x")
              .or_else(|| entity.strip_prefix("#X"))
            {
              ((1..=6).contains(&hex.len()) && hex.bytes().all(|b| b.is_ascii_hexdigit()))
                .then(|| u32::from_str_radix(hex, 16).ok())
                .flatten()
            } else if let Some(decimal) = entity.strip_prefix('#') {
              ((1..=7).contains(&decimal.len()) && decimal.bytes().all(|b| b.is_ascii_digit()))
                .then(|| decimal.parse::<u32>().ok())
                .flatten()
            } else {
              None
            };
            number.and_then(char::from_u32).filter(|c| *c != '\0')
          }
        };
        c.map(|c| (c, end + 2))
      });
    match decoded {
      Some((c, len)) => {
        out.push(c);
        rest = &rest[len..];
      }
      None => {
        out.push('&');
        rest = &rest[1..];
      }
    }
  }
  out.push_str(rest);
  out
}

/// Text a page can show as it is: text/*, JSON, JavaScript, XML, SVG.
pub fn is_text_type(content_type: &str) -> bool {
  let media = trim_space(content_type.split(';').next().unwrap_or_default()).to_ascii_lowercase();
  media.starts_with("text/")
    || matches!(
      media.as_str(),
      "application/json"
        | "application/javascript"
        | "application/xml"
        | "application/xhtml+xml"
        | "image/svg+xml"
    )
}

fn is_html(content_type: &str) -> bool {
  trim_space(content_type.split(';').next().unwrap_or_default()).eq_ignore_ascii_case("text/html")
}

/// Levenshtein distance, for names one letter away.
fn edit_distance(a: &str, b: &str) -> usize {
  let b = b.chars().collect::<Vec<_>>();
  let mut row = (0..=b.len()).collect::<Vec<_>>();
  for (i, ca) in a.chars().enumerate() {
    let mut last = row[0];
    row[0] = i + 1;
    for (j, cb) in b.iter().enumerate() {
      let next = (last + usize::from(ca != *cb))
        .min(row[j] + 1)
        .min(row[j + 1] + 1);
      last = row[j + 1];
      row[j + 1] = next;
    }
  }
  row[b.len()]
}

// ---------------------------------------------------------------- each site's own origin

const BASE32: &[u8; 32] = b"abcdefghijklmnopqrstuvwxyz234567";

fn base32(bytes: &[u8]) -> String {
  let mut out = String::new();
  let (mut buffer, mut bits) = (0u32, 0u32);
  for &byte in bytes {
    buffer = (buffer << 8) | u32::from(byte);
    bits += 8;
    while bits >= 5 {
      bits -= 5;
      out.push(char::from(BASE32[((buffer >> bits) & 31) as usize]));
    }
  }
  if bits > 0 {
    out.push(char::from(BASE32[((buffer << (5 - bits)) & 31) as usize]));
  }
  out
}

fn unbase32(text: &str) -> Option<Vec<u8>> {
  let mut out = Vec::new();
  let (mut buffer, mut bits) = (0u32, 0u32);
  for c in text.bytes() {
    let value = BASE32.iter().position(|b| *b == c)? as u32;
    buffer = (buffer << 5) | value;
    bits += 5;
    if bits >= 8 {
      bits -= 8;
      out.push((buffer >> bits) as u8);
    }
  }
  Some(out)
}

/// The host of a site's own origin: a name's host label (ni-protocol's site_host: `maya.ltc` is `maya-ltc`), or for
/// a site known by its root alone (or any inscription), `i--` and the base32 of the id's txid and index, which reads
/// back one way only and fits a label (61 characters).
pub fn origin_host(who: &str) -> Option<String> {
  if is_inscription_id(who) {
    let txid = hex::decode(&who[..64]).ok()?;
    let index = who[65..].parse::<u32>().ok()?;
    let mut bytes = txid;
    bytes.extend_from_slice(&index.to_be_bytes());
    return Some(format!("{ID_HOST}{}", base32(&bytes)));
  }
  site_host(who)
}

/// What an origin's host is: a name, an inscription id, or a name's hash (looked up among the names seen).
enum HostIs {
  Name(String),
  Id(String),
  Hash(String),
}

fn host_is(host: &str) -> Option<HostIs> {
  if let Some(encoded) = host.strip_prefix(ID_HOST) {
    let bytes = unbase32(encoded).filter(|b| b.len() == 36)?;
    let id = format!(
      "{}i{}",
      hex::encode(&bytes[..32]),
      u32::from_be_bytes(bytes[32..].try_into().ok()?)
    );
    return (origin_host(&id).as_deref() == Some(host)).then_some(HostIs::Id(id));
  }
  match host_name(host)? {
    HostName::Name(name) => Some(HostIs::Name(name)),
    HostName::Hash(hash) => Some(HostIs::Hash(hash)),
  }
}

fn pin_segment(pin: Pin) -> String {
  match pin {
    Pin::Head => String::new(),
    Pin::Version(n) => format!("@{n}/"),
    Pin::Height(h) => format!("@h{h}/"),
  }
}

/// A file's URL in its site's own origin: nisite://maya-ltc/about.html, nisite://maya-ltc/@2/ (version 2),
/// nisite://i--…/ (a site by its root).
pub fn site_url(who: &str, pin: Pin, path: &str) -> Option<String> {
  let host = origin_host(who)?;
  let path = if path == "index.html" {
    ""
  } else {
    path
      .strip_suffix("index.html")
      .filter(|p| p.ends_with('/'))
      .unwrap_or(path)
  };
  Some(format!("{SITE_SCHEME}://{host}/{}{path}", pin_segment(pin)))
}

/// A location's page in its own origin (a name's or a site's; None for anything else): what the frame loads.
pub fn location_url(location: &str, network: Network) -> Option<String> {
  match Place::parse(location, network) {
    Place::Name { name, path, pin } => site_url(&name, pin, &path),
    Place::Id { id, path } => site_url(&id, Pin::Head, path.as_deref().unwrap_or("index.html")),
    _ => None,
  }
}

/// What the site protocol answers: a response in plain parts (the desktop adds the headers that keep it apart).
#[derive(Clone, Debug, PartialEq)]
pub struct Served {
  pub status: u16,
  pub content_type: String,
  pub body: Vec<u8>,
  /// this URL can only ever serve this (a file by id, a version by number of a root)
  pub immutable: bool,
  /// anything inscribed (/content/, ord's /r/): opened as a page, it gets an origin of its own, not the site's
  pub sandboxed: bool,
}

fn escape(text: &str) -> String {
  text
    .replace('&', "&amp;")
    .replace('<', "&lt;")
    .replace('>', "&gt;")
    .replace('"', "&quot;")
}

/// A page of the protocol's own, in the early web's plain style.
fn plain_page(status: u16, title: &str, lines: &[String]) -> Served {
  let body = lines
    .iter()
    .map(|line| format!("<p>{line}</p>"))
    .collect::<String>();
  Served {
    status,
    content_type: "text/html;charset=utf-8".into(),
    body: format!(
      "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>{t}</title></head>\n<body>\n<h1>{t}</h1>\n\
       {body}\n</body></html>\n",
      t = escape(title)
    )
    .into_bytes(),
    immutable: false,
    sandboxed: false,
  }
}

/// A page that moves its frame on to `url` (a meta refresh: custom protocols can't count on redirects).
pub fn moved(url: &str) -> Served {
  let url = escape(url);
  Served {
    status: 200,
    content_type: "text/html;charset=utf-8".into(),
    body: format!(
      "<!doctype html>\n<html><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0; url={url}\">\
       <title>Moving on</title></head>\n<body><p><a href=\"{url}\">Go on</a></p></body></html>\n"
    )
    .into_bytes(),
    immutable: false,
    sandboxed: false,
  }
}

fn not_here(what: &str) -> Served {
  plain_page(404, "Not here", &[escape(what)])
}

/// Added to a site's HTML page that has a link into a named frame (`target="main"`): such a link goes to that frame of
/// the page's frameset. A site's frame is sandboxed, which keeps a frame in it from moving its siblings (WebKit and
/// Chromium alike); the frameset's own page may move its frames, so the frame is found up through the parents, and set
/// from there. The walk stops at the app's page, another origin.
const FRAME_LINKS: &str = "\n<script>/* The New Internet: links into this frameset's frames */\n\
  addEventListener('click', (e) => {\n\
  const a = e.target instanceof Element ? e.target.closest('a[target]') : null;\n\
  const name = a ? a.target : '';\n\
  const named = (d) => [...d.querySelectorAll('frame, iframe')].find((f) => f.name === name);\n\
  if (!name || name[0] === '_' || e.defaultPrevented || named(document)) return;\n\
  for (let w = window; w !== w.parent; ) {\n\
  w = w.parent;\n\
  let frame;\n\
  try { frame = named(w.document); } catch (_) { return; }\n\
  if (frame) { e.preventDefault(); frame.src = a.href; return; }\n\
  }\n\
  });\n</script>\n";

/// A site's page as served: FRAME_LINKS after an HTML page with a link into a named frame, else as it is.
fn with_frame_links(content_type: &str, body: Vec<u8>) -> Vec<u8> {
  let html = content_type
    .split(';')
    .next()
    .is_some_and(|media| media.trim().eq_ignore_ascii_case("text/html"));
  let targets = html && body.windows(7).any(|w| w.eq_ignore_ascii_case(b"target="));
  match targets {
    true => [body, FRAME_LINKS.as_bytes().to_vec()].concat(),
    false => body,
  }
}

fn unreachable_page(err: &Error) -> Served {
  plain_page(
    502,
    "Can't reach the mirror",
    &[
      escape(&err.to_string()),
      "This computer has no copy of this page yet.".into(),
    ],
  )
}

/// A site URL's path: a pin first (`/@2/…`, `/@h<height>/…`), then the file's path.
fn pinned_path(path: &str) -> (Pin, &str) {
  let rest = path.trim_start_matches('/');
  let (first, more) = rest.split_once('/').unwrap_or((rest, ""));
  match parse_pin(first) {
    Pin::Head => (Pin::Head, rest),
    pin => (pin, more),
  }
}

/// Where a resolved page loads from in its own origin: a site's file at the version shown (a pin by block or commit
/// as the version's number), or an inscription that serves itself. None for anything else.
pub fn page_url(target: &Target) -> Option<String> {
  match target.kind {
    TargetKind::Site | TargetKind::File => {
      let who = target.name.as_ref().or(target.ids.root.as_ref())?;
      let pin = match (target.pinned, &target.version) {
        (Some(true), Some(version)) => Pin::Version(version.number),
        _ => Pin::Head,
      };
      site_url(who, pin, target.path.as_deref().unwrap_or("index.html"))
    }
    TargetKind::Inscription if target.tree.is_some() => {
      site_url(target.ids.file.as_ref()?, Pin::Head, "index.html")
    }
    _ => None,
  }
}

/// nisite://<host>/<path>?<query>: the host, the path (from its slash, percent-decoded) and the query.
fn split_site_url(url: &str) -> Option<(String, String, String)> {
  let rest = strip_prefix_ignore_case(url, &format!("{SITE_SCHEME}://"))?;
  let (rest, _) = rest.split_once('#').unwrap_or((rest, ""));
  let (rest, query) = rest.split_once('?').unwrap_or((rest, ""));
  let (host, path) = match rest.find('/') {
    Some(at) => (&rest[..at], &rest[at..]),
    None => (rest, "/"),
  };
  Some((
    host.to_ascii_lowercase(),
    percent_decode(&path.replace('+', "%2B")),
    query.into(),
  ))
}

// ---------------------------------------------------------------- Ni: browsing

pub(crate) fn browser_key(network: Network, file: &str) -> String {
  format!("browser/{}/{file}", network.as_str())
}

fn cache_dir(network: Network) -> String {
  format!("cache/{}", network.as_str())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeptMeta {
  content_type: String,
  fetched_at: u64,
}

/// A file a site has: from memory, this computer's cache, or ord.
#[derive(Clone, Debug)]
pub struct Page {
  pub id: String,
  pub content_type: String,
  pub body: Arc<Vec<u8>>,
  pub fetched_ms: u64,
  /// "mirror", or "cache" while the mirror is out of reach
  pub from: &'static str,
}

impl Ni {
  fn api(&self) -> Result<&crate::clients::NiApi> {
    self.chain.ni()
  }

  /// A mirror's answer, remembering whether it answered at all.
  fn answered<T>(&self, result: Result<T>) -> Result<T> {
    match &result {
      Ok(_) => self.browse.set_offline(false),
      Err(err) if err.unreachable() => self.browse.set_offline(true),
      Err(_) => {}
    }
    result
  }

  /// A file by inscription id, as a browser shows it, for the app itself (kept in memory only).
  pub async fn page(&self, id: &str) -> Result<Page> {
    self.page_in(id, APP, false).await
  }

  /// A file by inscription id, as a browser shows it, for `site` (a site's own host, or APP): its copy in memory or on
  /// disk, else ord's. `keep`: a file of a page shown, kept on disk too.
  async fn page_in(&self, id: &str, site: &str, keep: bool) -> Result<Page> {
    if !is_inscription_id(id) {
      return Err(Error::invalid(format!("{id} is not an inscription id")));
    }
    let from = |kept: &Kept| Page {
      id: id.into(),
      content_type: kept.content_type.clone(),
      body: kept.body.clone(),
      fetched_ms: kept.fetched_ms,
      from: if self.browse.is_offline() {
        "cache"
      } else {
        "mirror"
      },
    };
    let key = format!("{site}/{id}");
    if let Some(kept) = self.browse.file(&key) {
      // looked up before (Go to's answer), shown now
      if keep && !self.on_disk(|index| index.contains_key(&key)) {
        self.write_kept(&key, &kept);
      }
      return Ok(from(&kept));
    }
    if let Some(kept) = self.read_kept(&key) {
      let kept = Arc::new(kept);
      self.browse.keep_file(&key, kept.clone());
      return Ok(from(&kept));
    }
    let content =
      match self.answered(self.chain.ord()?.content(id).await)? {
        Some(content) => content,
        None => match self.chain.bitcoin() {
          Ok((btc_ord, _)) => btc_ord.content(id).await.ok().flatten().ok_or_else(|| {
            Error::not_found(format!("No inscription {id} on this network's ord"))
          })?,
          Err(_) => {
            return Err(Error::not_found(format!(
              "No inscription {id} on this network's ord"
            )));
          }
        },
      };
    let kept = Arc::new(Kept {
      content_type: content
        .content_type
        .clone()
        .unwrap_or_else(|| "application/octet-stream".into()),
      body: Arc::new(content.bytes()?),
      fetched_ms: self.now(),
    });
    if keep {
      self.write_kept(&key, &kept);
    }
    self.browse.keep_file(&key, kept.clone());
    Ok(from(&kept))
  }

  /// The files on disk, read once. A cache from before files were kept by site is let go then.
  fn on_disk<T>(&self, use_it: impl FnOnce(&mut BTreeMap<String, OnDisk>) -> T) -> T {
    let mut disk = self.browse.disk.lock().expect("not poisoned");
    let index = disk.get_or_insert_with(|| {
      let dir = cache_dir(self.network());
      match read_json::<BTreeMap<String, OnDisk>>(self.store.as_ref(), &format!("{dir}/index.json"))
      {
        Ok(Some(index)) => index,
        _ => {
          for name in self.store.list(&dir).unwrap_or_default() {
            if is_inscription_id(name.trim_end_matches(".json")) {
              let _ = self.store.remove(&format!("{dir}/{name}"));
            }
          }
          BTreeMap::new()
        }
      }
    });
    use_it(index)
  }

  fn read_kept(&self, key: &str) -> Option<Kept> {
    if !self.on_disk(|index| index.contains_key(key)) {
      return None;
    }
    let file = format!("{}/{key}", cache_dir(self.network()));
    let (Ok(Some(body)), Ok(Some(meta))) = (
      self.store.read(&file),
      read_json::<KeptMeta>(self.store.as_ref(), &format!("{file}.json")),
    ) else {
      return None;
    };
    let now = self.now();
    self.on_disk(|index| {
      if let Some(entry) = index.get_mut(key) {
        entry.used = now;
      }
    });
    Some(Kept {
      content_type: meta.content_type,
      body: Arc::new(body),
      fetched_ms: meta.fetched_at,
    })
  }

  /// Keeps a file of a page shown on disk; over DISK_BYTES, the least recently used go. A cache that can't be written
  /// is only slower.
  fn write_kept(&self, key: &str, kept: &Kept) {
    let dir = cache_dir(self.network());
    let file = format!("{dir}/{key}");
    let written = self.store.write(&file, &kept.body).and_then(|()| {
      write_json(
        self.store.as_ref(),
        &format!("{file}.json"),
        &KeptMeta {
          content_type: kept.content_type.clone(),
          fetched_at: kept.fetched_ms,
        },
      )
    });
    if written.is_err() {
      return;
    }
    let now = self.now();
    let (gone, index) = self.on_disk(|index| {
      index.insert(
        key.into(),
        OnDisk {
          bytes: kept.body.len() as u64,
          used: now,
        },
      );
      let mut gone = Vec::new();
      while index.values().map(|e| e.bytes).sum::<u64>() > DISK_BYTES {
        let Some(oldest) = index
          .iter()
          .min_by_key(|(_, e)| e.used)
          .map(|(key, _)| key.clone())
        else {
          break;
        };
        index.remove(&oldest);
        gone.push(oldest);
      }
      (gone, index.clone())
    });
    for key in gone {
      let _ = self.store.remove(&format!("{dir}/{key}"));
      let _ = self.store.remove(&format!("{dir}/{key}.json"));
    }
    let _ = write_json(self.store.as_ref(), &format!("{dir}/index.json"), &index);
  }

  /// A file as the interface loads it: by location (resolved first) or inscription id.
  pub async fn fetch(&self, location: &str) -> Result<PageFile> {
    let trimmed = trim_space(location).to_ascii_lowercase();
    let (id, site) = if is_inscription_id(&trimmed) {
      (trimmed, APP.to_string())
    } else {
      let target = self.resolve(location).await?;
      let site = target
        .name
        .as_ref()
        .or(target.ids.root.as_ref())
        .and_then(|who| origin_host(who))
        .unwrap_or_else(|| APP.into());
      let id = target
        .ids
        .file
        .ok_or_else(|| Error::not_found(format!("Nothing to show at {location}")))?;
      (id, site)
    };
    let page = self.page_in(&id, &site, true).await?;
    let text = is_text_type(&page.content_type)
      .then(|| String::from_utf8(page.body.as_ref().clone()).ok())
      .flatten();
    Ok(PageFile {
      location: location.into(),
      id,
      bytes: page.body.len() as u64,
      text,
      base64: base64(&page.body),
      content_type: page.content_type,
      from: page.from.into(),
      fetched_at: iso_time(page.fetched_ms),
    })
  }

  async fn title_of(&self, id: &str) -> Option<String> {
    if let Some(title) = self.browse.titles.lock().expect("not poisoned").get(id) {
      return title.clone();
    }
    let page = self.page(id).await.ok()?;
    let title = html_title(&page.content_type, &page.body);
    self
      .browse
      .titles
      .lock()
      .expect("not poisoned")
      .insert(id.into(), title.clone());
    title
  }

  /// A site's title: its newest version's index.html title.
  async fn site_title(&self, tree: Option<&BTreeMap<String, String>>) -> Option<String> {
    self.title_of(tree?.get("index.html")?).await
  }

  /// Blocks' timestamps (Unix seconds), from ord, kept.
  async fn block_times(&self, heights: &[u32]) -> HashMap<u32, u64> {
    let mut known = HashMap::new();
    let mut wanted = Vec::new();
    {
      let times = self.browse.times.lock().expect("not poisoned");
      for height in heights {
        match times.get(height) {
          Some(time) => {
            known.insert(*height, *time);
          }
          None => wanted.push(*height),
        }
      }
    }
    wanted.sort_unstable();
    wanted.dedup();
    let Ok(ord) = self.chain.ord() else {
      return known;
    };
    let read = stream::iter(wanted)
      .map(|height| async move {
        let info = ord.block_info(&height.to_string()).await.ok().flatten();
        info.map(|info| (height, info.timestamp))
      })
      .buffer_unordered(AT_ONCE)
      .collect::<Vec<_>>()
      .await;
    let mut times = self.browse.times.lock().expect("not poisoned");
    for (height, time) in read.into_iter().flatten() {
      times.insert(height, time);
      known.insert(height, time);
    }
    known
  }

  fn time_at(&self, times: &HashMap<u32, u64>, height: u32) -> String {
    times
      .get(&height)
      .map_or_else(|| iso_time(self.now()), |time| iso_time(time * 1000))
  }

  /// The wallet's own addresses, when there is a wallet.
  fn own(&self) -> Vec<String> {
    self.own_addresses().unwrap_or_default()
  }

  /// Go to's input, resolved: what it is, where the bar says it is, and what the browser may offer on it. When the
  /// mirror is out of reach, the last answer for the same place, if there is one.
  pub async fn resolve(&self, input: &str) -> Result<Target> {
    let place = Place::parse(input, self.network());
    let location = place.location();
    match self.answered(self.resolve_place(&place).await) {
      Ok(mut target) => {
        target.url = page_url(&target);
        if let Some(name) = &target.name {
          self.remember_host(name);
        }
        if matches!(
          target.kind,
          TargetKind::Site
            | TargetKind::File
            | TargetKind::Inscription
            | TargetKind::Name
            | TargetKind::Ring
        ) {
          self.keep_place(&location, &target);
        }
        Ok(target)
      }
      Err(err) if err.unreachable() => self.kept_place(&place, &location).ok_or(err),
      Err(err) => Err(err),
    }
  }

  async fn resolve_place(&self, place: &Place) -> Result<Target> {
    let location = place.location();
    match place {
      Place::Web(url) => {
        let mut target = Target::new(TargetKind::Web, url).titled(url.clone());
        target.query = Some(url.clone());
        return Ok(target);
      }
      Place::About(page) => {
        let mut target = Target::new(TargetKind::About, &location).titled(about_title(page));
        target.query = Some(page.clone());
        return Ok(target);
      }
      Place::Search(words) => {
        let mut target =
          Target::new(TargetKind::Search, &location).titled(format!("Search: {words}"));
        target.query = Some(words.clone());
        return Ok(target);
      }
      _ => {}
    }
    let api = self.api()?;
    let (status, tip) = futures::join!(api.status(), self.chain.tip());
    let indexed = status?
      .and_then(|status| status["height"].as_u64())
      .map(|height| height as u32);
    let mut target = match place {
      Place::Name { name, path, pin } => self.name_target(name, path, *pin).await?,
      Place::Id { id, path } => self.id_target(id, path.as_deref()).await?,
      Place::Number(number) => match self
        .chain
        .ord()?
        .inscription_json(&number.to_string())
        .await?
      {
        Some(json) if json["id"].is_string() => {
          let id = json["id"].as_str().unwrap_or_default().to_string();
          self.id_target(&id, None).await?
        }
        _ => {
          let mut target =
            Target::new(TargetKind::Search, &location).titled(format!("Inscription {location}"));
          target.query = Some(location.clone());
          target
        }
      },
      Place::Address(address) => self.address_target(address).await?,
      Place::RingNumber(number) => {
        self
          .ring_step(&number.to_string(), RingStep::List, None)
          .await?
      }
      Place::Ring { ring, step, from } => self.ring_step(ring, *step, from.as_deref()).await?,
      Place::Web(_) | Place::About(_) | Place::Search(_) => unreachable!("answered above"),
    };
    let tip = tip.ok();
    target.height = indexed.or(tip).unwrap_or_default();
    target.behind = match (tip, indexed) {
      (Some(tip), Some(indexed)) => tip.saturating_sub(indexed),
      _ => 0,
    };
    let own = self.own();
    if let Some(owner) = &target.owner
      && own.contains(&owner.address)
    {
      target.yours = true;
    }
    Ok(target)
  }

  async fn name_target(&self, name: &str, path: &str, pin: Pin) -> Result<Target> {
    let Some(info) = self.api()?.name(name).await? else {
      let mut target = Target::new(TargetKind::Free, name).named(name).titled(name);
      target.claimable = true;
      target.nearby = Some(self.nearby(name).await);
      return Ok(target);
    };
    let owner = info.registration.owner.clone();
    let mut target = match &info.set {
      None => {
        let mut target = Target::new(TargetKind::Name, name).named(name).titled(name);
        target.owner = owner.clone().map(|address| Owner {
          address,
          name: Some(name.into()),
        });
        target
      }
      Some(set) => {
        let mut target = self
          .site_page(&set.site, Some(name), path, pin, None, false)
          .await?;
        // the site's holder by this name, when they hold the name too
        if let Some(site_owner) = &mut target.owner
          && owner.as_deref() == Some(site_owner.address.as_str())
        {
          site_owner.name = Some(name.into());
        }
        target
      }
    };
    target.ids.registration = Some(info.registration.id.clone());
    Ok(target)
  }

  /// A page of a site, by root (or the inscription a name points at when it isn't a site): the version pinned or
  /// the newest, the file in it, the versions for Page Info, its webrings and who holds it.
  async fn site_page(
    &self,
    root: &str,
    name: Option<&str>,
    path: &str,
    pin: Pin,
    head: Option<SiteInfo>,
    by_commit: bool,
  ) -> Result<Target> {
    let api = self.api()?;
    let head = match head {
      Some(head) => Some(head),
      None => api.site_info(root, "").await?,
    };
    let Some(head) = head else {
      return self.lone_inscription(root, name, path).await;
    };
    let versions = &head.versions;
    let chosen = match pin {
      Pin::Head => versions.last(),
      Pin::Version(n) => usize::try_from(n)
        .ok()
        .and_then(|n| n.checked_sub(1))
        .and_then(|i| versions.get(i)),
      Pin::Height(h) => versions.iter().rev().find(|v| u64::from(v.height) <= h),
    };
    let location = match (name, chosen) {
      (Some(name), _) => format_location(name, path, pin),
      (None, Some(chosen)) if by_commit => match path {
        "index.html" => chosen.id.clone(),
        path => format!("{}/{path}", chosen.id),
      },
      (None, _) => match path {
        "index.html" => root.into(),
        path => format!("{root}/{path}"),
      },
    };
    let mut target = Target::new(TargetKind::Site, location);
    target.name = name.map(String::from);
    target.path = Some(path.into());
    target.pinned = (pin != Pin::Head || by_commit).then_some(true);
    target.ids.root = Some(root.into());
    let heights = versions.iter().map(|v| v.height).collect::<Vec<_>>();
    let detail = match chosen {
      Some(chosen) if head.version.as_ref().is_some_and(|v| v.id == chosen.id) => {
        head.version.clone()
      }
      Some(chosen) => api
        .site_info(root, &format!("?v={}", chosen.number))
        .await?
        .and_then(|site| site.version),
      None => None,
    };
    let (times, rings, owner, site_title) = futures::join!(
      self.block_times(&heights),
      self.member_rings(root),
      self.owner_named(head.owner.as_deref(), name),
      self.site_title(head.version.as_ref().map(|v| &v.tree)),
    );
    target.history = Some(
      versions
        .iter()
        .map(|v| self.version_line(v, &times))
        .collect(),
    );
    target.rings = Some(rings);
    target.owner = owner;
    target.title = site_title.clone();
    let (Some(chosen), Some(detail)) = (chosen, detail) else {
      target.missing = Some(!versions.is_empty());
      return Ok(target);
    };
    target.ids.commit = Some(chosen.id.clone());
    target.version = Some(Shown {
      number: chosen.number,
      of: versions.len() as u64,
      height: Some(chosen.height),
      message: chosen.message.clone(),
      at: self.time_at(&times, chosen.height),
    });
    match detail.tree.get(path) {
      None => target.missing = Some(true),
      Some(file) => {
        target.ids.file = Some(file.clone());
        let site = origin_host(name.unwrap_or(root)).unwrap_or_else(|| APP.into());
        if let Ok(page) = self.page_in(file, &site, false).await {
          if !is_html(&page.content_type) {
            target.kind = TargetKind::File;
          }
          target.title = html_title(&page.content_type, &page.body).or(site_title);
        }
      }
    }
    target.tree = Some(detail.tree);
    Ok(target)
  }

  fn version_line(&self, version: &SiteVersionBrief, times: &HashMap<u32, u64>) -> TargetVersion {
    TargetVersion {
      number: version.number,
      commit: version.id.clone(),
      height: Some(version.height),
      message: version.message.clone(),
      at: self.time_at(times, version.height),
    }
  }

  /// What a name points at when it isn't a site with versions: an inscription, which serves itself.
  async fn lone_inscription(&self, id: &str, name: Option<&str>, path: &str) -> Result<Target> {
    let location = name.map_or_else(|| id.to_string(), String::from);
    let Some((inscription, chain)) = self.seen(id).await? else {
      let mut target = Target::new(
        if name.is_some() {
          TargetKind::Name
        } else {
          TargetKind::Inscription
        },
        location,
      );
      target.name = name.map(String::from);
      target.missing = Some(true);
      target.title = Some(name.map_or_else(|| short_id(id), String::from));
      return Ok(target);
    };
    let content_type = inscription.content_type.clone().unwrap_or_default();
    let kind = match (name, is_html(&content_type)) {
      (None, _) => TargetKind::Inscription,
      (Some(_), true) => TargetKind::Site,
      (Some(_), false) => TargetKind::File,
    };
    let mut target = Target::new(kind, location);
    target.name = name.map(String::from);
    target.path = Some(path.into());
    target.ids.file = Some(id.into());
    target.tree = Some(BTreeMap::from([("index.html".to_string(), id.to_string())]));
    target.content_type = Some(content_type.clone());
    if path != "index.html" {
      target.missing = Some(true);
    }
    target.owner = match (inscription.address.as_deref(), &chain) {
      (Some(address), None) => self.owner_named(Some(address), name).await,
      // names are this chain's: a Bitcoin address holds none of them
      (Some(address), Some(_)) => Some(Owner {
        address: address.into(),
        name: None,
      }),
      (None, _) => None,
    };
    target.chain = chain;
    target.title = Some(match is_html(&content_type) {
      true => self
        .title_of(id)
        .await
        .unwrap_or_else(|| name.map_or_else(|| short_id(id), String::from)),
      false => name.map_or_else(|| short_id(id), String::from),
    });
    Ok(target)
  }

  /// An inscription as ord describes it, and the chain it is on when it isn't this one: this chain's, or else one
  /// only the mirror's --proxy knows (Bitcoin's). None when neither has it.
  async fn seen(&self, id: &str) -> Result<Option<(OrdInscription, Option<String>)>> {
    let ord = self.chain.ord()?;
    if let Some(inscription) = ord.inscription(id).await? {
      return Ok(Some((inscription, None)));
    }
    // our Bitcoin mirror, if there is one and it has it; down or behind, the gateway's proxy is asked instead
    if let Some((bitcoin, _)) = &self.chain.bitcoin
      && let Ok(Some(inscription)) = bitcoin.inscription(id).await
    {
      return Ok(Some((inscription, Some(BITCOIN.to_string()))));
    }
    // a gateway without a proxy, or one that can't be reached, leaves it missing
    Ok(
      ord
        .inscription_elsewhere(id)
        .await
        .ok()
        .flatten()
        .map(|inscription| (inscription, Some(BITCOIN.to_string()))),
    )
  }

  /// An owner and the name they are known by: the first name the mirror says the address holds, other than `named`
  /// (the name being looked at: a site isn't made by itself) while they hold another.
  async fn owner_named(&self, address: Option<&str>, named: Option<&str>) -> Option<Owner> {
    let address = address?;
    let name = match self.api() {
      Err(_) => None,
      Ok(api) => api
        .owner_info(address)
        .await
        .ok()
        .flatten()
        .and_then(|info| {
          let names: Vec<String> = info.names.into_iter().map(|n| n.name).collect();
          names
            .iter()
            .find(|n| Some(n.as_str()) != named)
            .or(names.first())
            .cloned()
        }),
    };
    Some(Owner {
      address: address.into(),
      name,
    })
  }

  /// The current version opts into neighborhoods. Other rings must also list the site.
  async fn member_rings(&self, root: &str) -> Vec<String> {
    let Ok(api) = self.api() else {
      return Vec::new();
    };
    let Ok(Some(view)) = api.site_rings(root).await else {
      return Vec::new();
    };
    if view.rings.iter().all(|r| r.member) {
      return view.rings.into_iter().map(|r| r.id).collect();
    }
    let open = self.open_ring_ids().await;
    view
      .rings
      .into_iter()
      .filter(|r| r.member || open.contains(&r.id))
      .map(|r| r.id)
      .collect()
  }

  async fn id_target(&self, id: &str, path: Option<&str>) -> Result<Target> {
    let api = self.api()?;
    let (ring, site) = futures::join!(api.ring_info(id), api.site_info(id, ""));
    if let Some(ring) = ring? {
      return Ok(self.ring_target(ring).await);
    }
    if let Some(site) = site? {
      return self
        .site_page(
          id,
          None,
          path.unwrap_or("index.html"),
          Pin::Head,
          Some(site),
          false,
        )
        .await;
    }
    let ord = self.chain.ord()?;
    let Some(inscription) = ord.inscription(id).await? else {
      // not this chain's: maybe another's, through the mirror's --proxy, else missing
      return self.lone_inscription(id, None, "index.html").await;
    };
    let candidate = inscription.content_type.as_deref().is_some_and(|ct| {
      let media = ct
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
      media == "application/json" || media == "text/plain"
    });
    let op = match candidate {
      true => ord.content(id).await?.and_then(|content| content.op()),
      false => None,
    };
    match op {
      // a version of a site: that site, pinned at it
      Some(Op::Commit { .. }) => {
        if let Some(root) = inscription.parents.first()
          && let Some(site) = api.site_info(root, "").await?
          && let Some(version) = site.versions.iter().find(|v| v.id == id)
        {
          let number = version.number;
          return self
            .site_page(
              root,
              None,
              path.unwrap_or("index.html"),
              Pin::Version(number),
              Some(site),
              true,
            )
            .await;
        }
      }
      // a name's registration: the name, when it is the winning one
      Some(Op::Name { name }) => {
        if let Some(name) = normalize_name(&name)
          && api
            .name(&name)
            .await?
            .is_some_and(|info| info.registration.id == id)
        {
          return self
            .name_target(&name, path.unwrap_or("index.html"), Pin::Head)
            .await;
        }
      }
      // a ring's new member list: the ring
      Some(Op::Ring { .. }) => {
        if let Some(parent) = inscription.parents.first()
          && let Some(ring) = api.ring_info(parent).await?
        {
          return Ok(self.ring_target(ring).await);
        }
      }
      _ => {}
    }
    self.lone_inscription(id, None, "index.html").await
  }

  async fn ring_target(&self, ring: RingInfo) -> Target {
    let mut target = Target::new(TargetKind::Ring, ring_location(&ring.id, ring.number))
      .titled(format!("{} webring", ring.title));
    target.ids.ring = Some(ring.id.clone());
    target.owner = self.owner_named(ring.owner.as_deref(), None).await;
    target
  }

  async fn address_target(&self, address: &str) -> Result<Target> {
    let info = self.api()?.owner_info(address).await?.unwrap_or_default();
    let name = info.names.first().map(|n| n.name.clone());
    let mut target = Target::new(TargetKind::Address, address)
      .titled(name.clone().unwrap_or_else(|| short_id(address)));
    target.holds = Some(Holds {
      names: info.names.into_iter().map(|n| n.name).collect(),
      rings: info.rings,
    });
    target.owner = Some(Owner {
      address: address.into(),
      name,
    });
    Ok(target)
  }

  /// Directory membership is determined by parent inscription, never by a matching title.
  pub async fn open_ring_ids(&self) -> HashSet<String> {
    match self.featured_directory().await {
      Some(id) => self.directory_children(&id).await,
      None => HashSet::new(),
    }
  }

  /// Keep CLI and agent lookups compatible with mirrors predating open neighborhoods.
  pub async fn ring_view(&self, id: &str) -> Result<Option<serde_json::Value>> {
    let Some(mut view) = self.api()?.ring(id).await? else {
      return Ok(None);
    };
    if view.get("open").is_none()
      && view["id"].as_str() == Some(id)
      && self.open_ring_ids().await.contains(id)
    {
      let mut info: RingInfo = serde_json::from_value(view.clone())
        .map_err(|_| Error::invalid("Invalid webring response"))?;
      info.include_joins();
      let mut members = view["members"].as_array().cloned().unwrap_or_default();
      let mut seen: HashSet<String> = members
        .iter()
        .filter_map(|m| m["site"].as_str().map(str::to_owned))
        .collect();
      for join in view["asking"].as_array().into_iter().flatten() {
        if let Some(root) = join["site"].as_str()
          && is_inscription_id(root)
          && seen.insert(root.to_owned())
        {
          members.push(join.clone());
        }
      }
      view["open"] = true.into();
      view["asking"] = serde_json::json!([]);
      view["sites"] = serde_json::json!(info.sites);
      view["members"] = members.into();
    }
    Ok(Some(view))
  }

  /// Active sites, in navigation order.
  async fn ring_members(&self, ring: &str) -> Result<(RingInfo, Vec<String>)> {
    let mut info = self
      .api()?
      .ring_info(ring)
      .await?
      .ok_or_else(|| Error::not_found("There is no such webring"))?;
    if !info.asking.is_empty() && self.open_ring_ids().await.contains(&info.id) {
      info.include_joins();
    }
    let members = info
      .sites
      .iter()
      .filter(|site| site.listed)
      .map(|site| site.member.clone())
      .collect();
    Ok((info, members))
  }

  /// A webring's link: the ring's page (list), or the member after `from`, before it, or any other (the first or the
  /// last when `from` isn't in it).
  async fn ring_step(&self, ring: &str, step: RingStep, from: Option<&str>) -> Result<Target> {
    let (info, members) = self.ring_members(ring).await?;
    if step == RingStep::List || members.is_empty() {
      return Ok(self.ring_target(info).await);
    }
    let pick = pick_member(&members, step, from);
    match Place::parse(&pick, self.network()) {
      Place::Name { name, .. } => self.name_target(&name, "index.html", Pin::Head).await,
      Place::Id { id, .. } => self.id_target(&id, None).await,
      _ => Ok(self.ring_target(info).await),
    }
  }

  /// Names close to a free one that have sites: the same name with another ending, or one letter away.
  async fn nearby(&self, name: &str) -> Vec<String> {
    let label = name.split('.').next().unwrap_or(name).to_string();
    let Ok(api) = self.api() else {
      return Vec::new();
    };
    let mut close = Vec::new();
    // a prefix of the label finds the names one letter longer or changed at the end
    let short = label
      .chars()
      .take(label.chars().count().saturating_sub(1).max(1))
      .collect::<String>();
    for q in [label.as_str(), short.as_str()] {
      let Ok(Some(hits)) = api.search(q, Some(50)).await else {
        continue;
      };
      for hit in hits.names.into_iter().filter(|h| h.site.is_some()) {
        let other = hit.name.split('.').next().unwrap_or_default();
        if hit.name != name
          && (other == label || edit_distance(other, &label) == 1)
          && !close.contains(&hit.name)
        {
          close.push(hit.name);
        }
      }
    }
    close.sort_by_key(|n: &String| (n.split('.').next() != Some(label.as_str()), n.clone()));
    close.truncate(4);
    close
  }

  // --- answers kept for when the mirror is out of reach ---

  fn keep_place(&self, location: &str, target: &Target) {
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let key = browser_key(self.network(), "places.json");
    let mut places = read_json::<BTreeMap<String, KeptPlace>>(self.store.as_ref(), &key)
      .ok()
      .flatten()
      .unwrap_or_default();
    places.insert(
      location.into(),
      KeptPlace {
        target: target.clone(),
        at: self.now(),
      },
    );
    while places.len() > MAX_PLACES {
      let Some(oldest) = places
        .iter()
        .min_by_key(|(_, p)| p.at)
        .map(|(k, _)| k.clone())
      else {
        break;
      };
      places.remove(&oldest);
    }
    let _ = write_json(self.store.as_ref(), &key, &places);
  }

  /// The last answer for a place; for a file of a site, the site's last answer with that file in it.
  fn kept_place(&self, place: &Place, location: &str) -> Option<Target> {
    let places = read_json::<BTreeMap<String, KeptPlace>>(
      self.store.as_ref(),
      &browser_key(self.network(), "places.json"),
    )
    .ok()
    .flatten()?;
    if let Some(kept) = places.get(location) {
      return Some(kept.target.clone());
    }
    let Place::Name { name, path, pin } = place else {
      return None;
    };
    let mut target = places
      .get(&format_location(name, "index.html", *pin))?
      .target
      .clone();
    let file = target.tree.as_ref()?.get(path).cloned();
    target.location = location.into();
    target.path = Some(path.clone());
    target.missing = file.is_none().then_some(true);
    target.ids.file = file;
    Some(target)
  }

  // --- a site's files, as the site protocol serves them ---

  /// A site's files by name or root, at a pin: kept for TREE_MS. None when it has none (a free name, a name with no
  /// site, an id that isn't a site).
  async fn tree(&self, who: &str, pin: Pin) -> Result<Option<Tree>> {
    let key = format!("{who}{}", pin_segment(pin));
    if let Some((at, tree)) = self.browse.trees.lock().expect("not poisoned").get(&key)
      && self.now().saturating_sub(*at) < TREE_MS
    {
      return Ok(Some(tree.clone()));
    }
    let found = self.answered(self.look_up_tree(who, pin).await);
    let tree = match found {
      Ok(tree) => tree,
      Err(err) if err.unreachable() => {
        // this computer's last answer for the place
        let location = match is_inscription_id(who) {
          true => who.to_string(),
          false => format_location(who, "index.html", pin),
        };
        let place = Place::parse(&location, self.network());
        match self.kept_place(&place, &location).and_then(|t| t.tree) {
          Some(files) => Some(Tree { files }),
          None => return Err(err),
        }
      }
      Err(err) => return Err(err),
    };
    if let Some(tree) = &tree {
      self
        .browse
        .trees
        .lock()
        .expect("not poisoned")
        .insert(key, (self.now(), tree.clone()));
    }
    Ok(tree)
  }

  async fn look_up_tree(&self, who: &str, pin: Pin) -> Result<Option<Tree>> {
    let api = self.api()?;
    let root = match is_inscription_id(who) {
      true => who.to_string(),
      false => match api.name(who).await?.and_then(|info| info.set) {
        Some(set) => set.site,
        None => return Ok(None),
      },
    };
    let query = match pin {
      Pin::Head => String::new(),
      Pin::Version(n) => format!("?v={n}"),
      Pin::Height(h) => format!("?h={h}"),
    };
    if let Some(site) = api.site_info(&root, &query).await? {
      return Ok(site.version.map(|v| Tree { files: v.tree }));
    }
    // a site with no versions (or none at that pin), or an inscription that serves itself, unpinned
    if pin == Pin::Head
      && api.site_info(&root, "").await?.is_none()
      && self.chain.ord()?.inscription(&root).await?.is_some()
    {
      return Ok(Some(Tree {
        files: BTreeMap::from([("index.html".to_string(), root)]),
      }));
    }
    Ok(None)
  }

  /// The site protocol: nisite://<host>/<path> (GET). The host is a name's (or a root's) own origin; under it, the
  /// site's files (`/@2/…` and `/@h<height>/…` pin a version), and what pages ask for themselves on any mirror:
  /// /content/<id> and ord's /r/ (recursion), the mirror's /ni/api/, and links to other sites (/ni/<name>/…, ring
  /// links, /ni/random), which move the frame to that site's own origin.
  pub async fn serve(&self, url: &str) -> Served {
    let Some((host, path, query)) = split_site_url(url) else {
      return not_here("That isn't a site's address.");
    };
    // the path is decoded, so `..%2F` is a segment of its own here: refused, or a page's /r/ and /ni/api/ would
    // climb to any path of the mirror (whose URL parser reads a backslash as a slash)
    if path.contains('\\') || path.split('/').any(|s| s == "." || s == "..") {
      return not_here("No page is called that.");
    }
    let Some(is) = host_is(&host) else {
      return not_here("That isn't a site's address.");
    };
    if let Some(id) = path.strip_prefix("/content/") {
      // anything inscribed, which a page loads for itself: kept in memory only, apart from every other site's, and
      // opened as a page it gets an origin of its own (sandboxed)
      return match self.page_in(id, &host, false).await {
        Ok(page) => Served {
          status: 200,
          content_type: page.content_type,
          body: page.body.as_ref().clone(),
          immutable: true,
          sandboxed: true,
        },
        Err(err) if err.unreachable() => unreachable_page(&err),
        Err(err) => not_here(&err.to_string()),
      };
    }
    let path_and_query = match query.is_empty() {
      true => path.clone(),
      false => format!("{path}?{query}"),
    };
    if path.starts_with("/r/") || path.starts_with("/ni/api/") {
      // ord's recursion, and the mirror's answers (our fork serves both, and /r/ni/…; ni-indexer its /ni/api/ and
      // /r/ni/…): read-only, as on any mirror
      let asked = match (
        path.starts_with("/r/") && !path.starts_with("/r/ni/"),
        self.chain.ord(),
        self.api(),
      ) {
        (true, Ok(ord), _) => ord.raw(&path_and_query).await,
        (false, _, Ok(api)) => api.raw(&path_and_query).await,
        (true, Err(err), _) | (false, _, Err(err)) => Err(err),
      };
      return match self.answered(asked) {
        Ok((status, content_type, body)) => Served {
          status,
          content_type: content_type.unwrap_or_else(|| "application/json".into()),
          body,
          immutable: false,
          // ord's /r/ serves contents too (undelegated, a sat's): a page of their own, like /content/
          sandboxed: path.starts_with("/r/"),
        },
        Err(err) => unreachable_page(&err),
      };
    }
    if let Some(link) = path.strip_prefix("/ni/") {
      return self.serve_link(link, &query).await;
    }
    let who = match is {
      HostIs::Name(name) => name,
      HostIs::Id(id) => id,
      HostIs::Hash(hash) => match self.browse.host(&hash) {
        Some(name) => name,
        None => return not_here("Open this site from Go to first."),
      },
    };
    let (pin, rest) = pinned_path(&path);
    let Some(file_path) = site_path(rest) else {
      return not_here(&format!("No page called {rest}."));
    };
    let tree = match self.tree(&who, pin).await {
      Ok(Some(tree)) => tree,
      Ok(None) => return not_here(&format!("{who} has no site here.")),
      Err(err) if err.unreachable() => return unreachable_page(&err),
      Err(err) => return not_here(&err.to_string()),
    };
    let Some(id) = tree.files.get(&file_path) else {
      return not_here(&format!("{who} has no page called {file_path}."));
    };
    match self.page_in(id, &host, true).await {
      Ok(page) => Served {
        status: 200,
        body: with_frame_links(&page.content_type, page.body.as_ref().clone()),
        content_type: page.content_type,
        // a version by number on a root never changes; a name may point elsewhere, and a block pin moves on
        immutable: matches!(pin, Pin::Version(_)) && is_inscription_id(&who),
        sandboxed: false,
      },
      Err(err) if err.unreachable() => unreachable_page(&err),
      Err(err) => not_here(&err.to_string()),
    }
  }

  /// /ni/<name or root>[@pin]/<path>, /ni/ring/<id>/<step>?from=…, /ni/random: on to that site's own origin.
  async fn serve_link(&self, link: &str, query: &str) -> Served {
    if link == "random" || link == "random/" {
      return match self.api() {
        Ok(api) => match self.answered(api.random(&[]).await) {
          Ok(Some(site)) => site_url(&site.name, Pin::Head, "index.html")
            .map_or_else(|| not_here("No site to visit."), |u| moved(&u)),
          Ok(None) => not_here("Nowhere to go yet: no site has a name and a version."),
          Err(err) => unreachable_page(&err),
        },
        Err(err) => not_here(&err.to_string()),
      };
    }
    if let Some(ring) = link.strip_prefix("ring/") {
      let place = Place::ring_link(&format!(
        "ring/{ring}{}",
        if query.is_empty() {
          String::new()
        } else {
          format!("?{query}")
        }
      ));
      let Some(Place::Ring { ring, step, from }) = place else {
        return not_here("No such webring link.");
      };
      return match self.answered(self.ring_members(&ring).await) {
        Ok((info, members)) if step == RingStep::List => self.ring_list(&info, &members),
        Ok((info, members)) if members.is_empty() => plain_page(
          404,
          &info.title,
          &[format!(
            "The {} webring has no sites yet.",
            escape(&info.title)
          )],
        ),
        Ok((_, members)) => {
          let pick = pick_member(&members, step, from.as_deref());
          site_url(&pick, Pin::Head, "index.html")
            .map_or_else(|| not_here("No such site."), |u| moved(&u))
        }
        Err(err) if err.unreachable() => unreachable_page(&err),
        Err(err) => not_here(&err.to_string()),
      };
    }
    let (head, rest) = link.split_once('/').unwrap_or((link, ""));
    let (who, pin) = split_pin(head);
    let Some(who) = who_of(who) else {
      return not_here("That link doesn't go to a name.");
    };
    let path = site_path(rest).unwrap_or_else(|| "index.html".into());
    self.remember_host(&who);
    match site_url(&who, pin, &path) {
      Some(url) => moved(&match query.is_empty() {
        true => url,
        false => format!("{url}?{query}"),
      }),
      None => not_here("That link doesn't go to a name."),
    }
  }

  fn ring_list(&self, info: &RingInfo, members: &[String]) -> Served {
    let items = members
      .iter()
      .filter_map(|member| {
        let url = site_url(member, Pin::Head, "index.html")?;
        Some(format!(
          "<a href=\"{}\">{}</a><br>",
          escape(&url),
          escape(member)
        ))
      })
      .collect::<Vec<_>>();
    plain_page(200, &format!("The {} webring", info.title), &items)
  }

  /// Where the Go to bar says a site's page is, from its URL in the site's own origin: nisite://maya-ltc/@2/about.html
  /// is maya.ltc@2/about.html. None for what isn't a page of a site (its /content/ and /r/, the mirror's /ni/ paths).
  pub fn location_of(&self, url: &str) -> Option<String> {
    let (host, path, _) = split_site_url(url)?;
    if ["/content/", "/r/", "/ni/"]
      .iter()
      .any(|p| path.starts_with(p))
    {
      return None;
    }
    let who = match host_is(&host)? {
      HostIs::Name(name) => name,
      HostIs::Id(id) => id,
      HostIs::Hash(hash) => self.browse.host(&hash)?,
    };
    let (pin, rest) = pinned_path(&path);
    let path = site_path(rest)?;
    Some(match is_inscription_id(&who) {
      // a root's pins have no location of their own (a version's is its commit id): the root's
      true => Place::Id {
        id: who,
        path: Some(path),
      }
      .location(),
      false => format_location(&who, &path, pin),
    })
  }

  /// Remembers a name whose origin host is a hash, so the site protocol can serve it (h--… can't be read back); the
  /// newest MAX_HOSTS.
  pub fn remember_host(&self, name: &str) {
    if let Some(host) = site_host(name)
      && let Some(HostIs::Hash(hash)) = host_is(&host)
    {
      self.browse.keep_host(hash, name);
    }
  }

  // --- the network's lists ---

  /// The network's files by what they are, newest first, from the mirror (Bitcoin's from the Bitcoin mirror, `chain`
  /// "bitcoin"): every one, or `of` a kind or a type; `before` a file's id. They are inscriptions like any other:
  /// `fetch` reads one by its id.
  pub async fn files(
    &self,
    chain: Option<&str>,
    of: Option<&str>,
    before: Option<&str>,
    limit: u32,
  ) -> Result<FilePage> {
    let (_, api) = self.lists(chain)?;
    self
      .answered_on(chain, api.files(of, before, limit.clamp(1, 1000)).await)?
      .ok_or_else(|| files_unlisted(api.base()))
  }

  /// Where a chain's lists come from: this network's mirror, or the Bitcoin mirror for "bitcoin".
  fn lists(&self, chain: Option<&str>) -> Result<(&crate::clients::Ord, &crate::clients::NiApi)> {
    match chain {
      None => Ok((self.chain.ord()?, self.api()?)),
      Some(BITCOIN) => self.chain.bitcoin(),
      Some(other) => Err(Error::invalid(format!("no such chain: {other}"))),
    }
  }

  /// `answered` for this network's mirror; the Bitcoin mirror being down doesn't make the browser offline.
  fn answered_on<T>(&self, chain: Option<&str>, result: Result<T>) -> Result<T> {
    match chain {
      None => self.answered(result),
      Some(_) => result,
    }
  }

  /// The network's names, newest first, from the mirror; `before` a registration's id.
  pub async fn names(&self, before: Option<&str>, limit: u32) -> Result<NamePage> {
    let api = self.api()?;
    self
      .answered(api.names(before, limit.clamp(1, 1000)).await)?
      .ok_or_else(|| {
        Error::Setup(format!(
          "{} doesn't list names: it needs a newer mirror",
          api.base()
        ))
      })
  }

  /// The network's tokens of one standard (`rune` or `ltc20`), newest first, from `cursor` (the last page's `next`).
  pub async fn tokens(&self, standard: &str, cursor: Option<&str>) -> Result<TokenPage> {
    match standard {
      "rune" => {
        let page = cursor
          .and_then(|cursor| cursor.parse::<u32>().ok())
          .unwrap_or(0);
        let ord = self.chain.ord()?;
        let unlisted = || {
          Error::Setup(format!(
            "{} doesn't count runes yet: it needs an ord with --index-runes",
            ord.base()
          ))
        };
        let runes = self.answered(ord.runes(page).await)?.ok_or_else(unlisted)?;
        // an ord without a rune index lists none rather than saying so: its status tells
        if page == 0 && runes.entries.is_empty() {
          let status = self.answered(ord.status().await)?;
          if status.is_none_or(|status| status["rune_index"].as_bool() != Some(true)) {
            return Err(unlisted());
          }
        }
        Ok(TokenPage {
          next: runes.more.then(|| (page + 1).to_string()),
          tokens: runes
            .entries
            .into_iter()
            .map(|(id, rune)| TokenEntry::of_rune(id, rune))
            .collect(),
        })
      }
      "ltc20" => {
        let api = self.api()?;
        let page = self
          .answered(api.ltc20_tokens(cursor, 50).await)?
          .ok_or_else(|| {
            Error::Setup(format!(
              "{} doesn't count LTC-20 tokens: it needs a newer mirror",
              api.base()
            ))
          })?;
        Ok(TokenPage {
          next: page
            .more
            .then(|| page.tokens.last().map(|token| token.tick.clone()))
            .flatten(),
          tokens: page.tokens.into_iter().map(TokenEntry::of_ltc20).collect(),
        })
      }
      other => Err(Error::Setup(format!("no such kind of token: {other}"))),
    }
  }

  /// What these addresses hold of each token, added up; a standard is None when the mirror can't say.
  pub async fn token_holdings(&self, addresses: &[String]) -> Result<TokenHoldings> {
    let ord = self.chain.ord()?;
    let api = self.api()?;
    let mut runes: Option<Vec<TokenHeld>> = Some(Vec::new());
    let mut ltc20: Option<Vec<TokenHeld>> = Some(Vec::new());
    for address in addresses {
      match self.answered(ord.address_runes(address).await)? {
        None => runes = None,
        Some(held) => {
          if let Some(runes) = runes.as_mut() {
            for held in held {
              match runes.iter_mut().find(|r| r.name == held.rune) {
                Some(r) => r.amount = add_amounts(&r.amount, &held.amount),
                None => runes.push(TokenHeld {
                  standard: "rune",
                  name: held.rune,
                  symbol: held.symbol.map(String::from),
                  amount: add_amounts(&held.amount, "0"),
                  transferable: None,
                }),
              }
            }
          }
        }
      }
      match self.answered(api.ltc20_balances(address).await)? {
        None => ltc20 = None,
        Some(held) => {
          if let Some(ltc20) = ltc20.as_mut() {
            for held in held {
              match ltc20.iter_mut().find(|t| t.name == held.tick) {
                Some(t) => {
                  t.amount = add_amounts(&t.amount, &held.total);
                  t.transferable = Some(add_amounts(
                    t.transferable.as_deref().unwrap_or("0"),
                    &held.transferable,
                  ));
                }
                None => ltc20.push(TokenHeld {
                  standard: "ltc20",
                  name: held.tick,
                  symbol: None,
                  amount: held.total,
                  transferable: Some(held.transferable),
                }),
              }
            }
          }
        }
      }
    }
    Ok(TokenHoldings { runes, ltc20 })
  }

  /// A file's holder and place, as ord's own page for it says; None when ord doesn't know the id.
  pub async fn file_info(&self, id: &str) -> Result<Option<FileInfo>> {
    let seen = self.answered(self.seen(id).await)?;
    Ok(seen.map(|(inscription, chain)| FileInfo {
      address: inscription.address,
      satpoint: inscription.satpoint,
      value: inscription.value,
      parents: inscription.parents,
      time: inscription.timestamp,
      chain,
    }))
  }

  /// The first file inscribed after `time` (seconds since 1970), as the place to list files from (`files`' `before`
  /// lists those older than it): Files' scrubber goes to a date by it. Found by the inscriptions' numbers, which follow
  /// the order they were made in, guessing from the times on either side so that it takes a few questions of ord, not
  /// twenty-five. None when nothing was inscribed after `time`; the first inscription when `time` is before it.
  pub async fn file_after(&self, chain: Option<&str>, time: u64) -> Result<Option<String>> {
    let (ord, _) = self.lists(chain)?;
    let status = self
      .answered_on(chain, ord.status().await)?
      .unwrap_or_default();
    let Some(count) = status["blessed_inscriptions"].as_u64().filter(|&n| n > 0) else {
      return Ok(None);
    };
    let at = |number: u64| async move {
      let found = self.answered_on(chain, ord.inscription_json(&number.to_string()).await)?;
      let found = found.ok_or_else(|| Error::NotFound(format!("inscription {number}")))?;
      let id = found["id"].as_str().unwrap_or_default().to_string();
      Ok::<_, Error>((found["timestamp"].as_u64().unwrap_or(0), id))
    };
    let (mut lo, mut hi) = (0, count - 1);
    let (mut lo_time, first) = at(lo).await?;
    let (mut hi_time, _) = at(hi).await?;
    if time < lo_time {
      return Ok(Some(first));
    }
    if time >= hi_time {
      return Ok(None);
    }
    // lo was made at or before `time`, hi after it
    let mut after = None;
    while hi - lo > 1 {
      let span = hi - lo;
      let guess = lo
        + (span as u128 * u128::from(time - lo_time) / u128::from((hi_time - lo_time).max(1)))
          as u64;
      // a guess near either end moves it at least a sixteenth: a few steps even where blocks bunch up
      let mid = guess
        .clamp(lo + 1.max(span / 16), hi - 1.max(span / 16))
        .clamp(lo + 1, hi - 1);
      let (made, id) = at(mid).await?;
      if made <= time {
        (lo, lo_time) = (mid, made);
      } else {
        (hi, hi_time, after) = (mid, made, Some(id));
      }
    }
    match after {
      Some(id) => Ok(Some(id)),
      None => Ok(Some(at(hi).await?.1)),
    }
  }

  /// The network's files by kind (Bitcoin's, `chain` "bitcoin"): how many of each, and each kind's fullest types.
  pub async fn file_types(&self, chain: Option<&str>) -> Result<Vec<FileShelf>> {
    let (_, api) = self.lists(chain)?;
    self
      .answered_on(chain, api.file_types().await)?
      .ok_or_else(|| files_unlisted(api.base()))
  }

  /// What's New, newest first: new sites and versions with their notes, from the mirror; `before` a height.
  pub async fn feed(&self, before: Option<u32>, limit: u32) -> Result<Vec<FeedEntry>> {
    let api = self.api()?;
    let feed = self
      .answered(
        api
          .feed(
            before.map(|h| h.to_string()).as_deref(),
            Some(limit.clamp(1, 1000)),
          )
          .await,
      )?
      .ok_or_else(|| {
        Error::Setup(format!(
          "{} doesn't list what's new: it needs a newer mirror",
          api.base()
        ))
      })?;
    Ok(
      feed
        .items
        .into_iter()
        .filter_map(|item| {
          let (kind, v) = match item {
            crate::clients::FeedItem::Site(v) => ("site", v),
            crate::clients::FeedItem::Version(v) => ("version", v),
            // a webring made or changed: the mirror doesn't say who joined, which is what the line says
            crate::clients::FeedItem::Ring(_) => return None,
          };
          Some(FeedEntry {
            id: v.id,
            kind: kind.into(),
            name: v.names.first().cloned().unwrap_or_else(|| v.site.clone()),
            title: v.title,
            note: v.message,
            version: Some(v.version),
            ring: None,
            from: None,
            height: v.height,
            at: iso_time(v.time * 1000),
          })
        })
        .collect(),
    )
  }

  /// A site's guestbook as the interface shows it, by a name pointing at the site or its root id: newest first,
  /// `limit` entries (100 when None), older than the sign `before` when given.
  pub async fn guestbook_page(
    &self,
    site: &str,
    before: Option<&str>,
    limit: Option<u32>,
  ) -> Result<Guestbook> {
    let book = self
      .answered(
        self
          .guestbook(site, limit.map(|n| n.clamp(1, 1000)), before)
          .await,
      )?
      .ok_or_else(|| Error::not_found(format!("No guestbook for {site} on this mirror")))?;
    Ok(Guestbook {
      site: book.site,
      name: book.name,
      rules: book.rules,
      entries: book
        .entries
        .into_iter()
        .map(|entry| GuestbookEntry {
          at: entry
            .time
            .map_or_else(|| iso_time(self.now()), |t| iso_time(t * 1000)),
          from: entry.name,
          id: entry.id,
          text: entry.message,
          height: entry.height,
        })
        .collect(),
      count: book.count,
      hidden: book.hidden,
      more: book.more,
    })
  }

  /// A site's newest guestbook entries, newest first.
  pub async fn guestbook_entries(&self, site: &str, limit: u32) -> Result<Vec<GuestbookEntry>> {
    Ok(self.guestbook_page(site, None, Some(limit)).await?.entries)
  }

  /// A ring's member as a webring's page shows it: its title, newest version and when.
  async fn ring_site(&self, member: &str, site: Option<&str>) -> RingSite {
    let mut out = RingSite {
      site: None,
      name: member.into(),
      title: None,
      version: None,
      updated_at: None,
    };
    let Ok(api) = self.api() else {
      return out;
    };
    let root = match site {
      Some(site) => Some(site.to_string()),
      None if is_inscription_id(member) => Some(member.to_string()),
      None => api
        .name(member)
        .await
        .ok()
        .flatten()
        .and_then(|i| i.set)
        .map(|s| s.site),
    };
    let Some(root) = root else {
      return out;
    };
    out.site = Some(root.clone());
    let Ok(Some(info)) = api.site_info(&root, "").await else {
      return out;
    };
    if let Some(head) = info.versions.last() {
      out.version = Some(head.number);
      let times = self.block_times(&[head.height]).await;
      out.updated_at = times.get(&head.height).map(|t| iso_time(t * 1000));
    }
    out.title = self
      .site_title(info.version.as_ref().map(|v| &v.tree))
      .await;
    out
  }

  /// The directory pinned for this network, or set (set_directory).
  pub fn directory(&self) -> Option<&str> {
    self.directory.as_deref()
  }

  /// The directory whose children are featured: the pinned one, else what the playground's API says its own is,
  /// asked again every ten minutes (a reseed makes a new one). None where there is none: the oldest ring of each
  /// title is featured then. A playground that doesn't answer keeps the directory it said last.
  pub async fn featured_directory(&self) -> Option<String> {
    if let Some(directory) = &self.directory {
      return Some(directory.clone());
    }
    let playground = self.chain.playground.as_ref()?;
    let now = self.now_ms();
    let known = self
      .playground_directory
      .lock()
      .expect("not poisoned")
      .clone();
    if let Some((directory, at)) = &known
      && now < at + DIRECTORY_MS
    {
      return directory.clone();
    }
    match playground.settings().await {
      Ok(settings) => {
        let directory = settings.directory.filter(|id| is_inscription_id(id));
        *self.playground_directory.lock().expect("not poisoned") = Some((directory.clone(), now));
        directory
      }
      Err(_) => known.and_then(|(directory, _)| directory),
    }
  }

  /// Features the children of another inscription (a network of one's own, a test); None for the oldest of each title.
  pub fn set_directory(&mut self, directory: Option<String>) {
    self.directory = directory;
  }

  /// Every child of the directory. Empty when ord can't say: nothing is featured rather than a ring by its title.
  async fn directory_children(&self, directory: &str) -> HashSet<String> {
    let mut out = HashSet::new();
    let Ok(ord) = self.chain.ord() else {
      return out;
    };
    for page in 0.. {
      let Ok(children) = ord.children(directory, page).await else {
        break;
      };
      out.extend(children.children.into_iter().map(|child| child.id));
      if !children.more {
        break;
      }
    }
    out
  }

  /// Every webring on the network with its members. Featured: the children of the network's directory; where there
  /// is none yet, the oldest ring of each neighborhood's title.
  pub async fn webrings(&self) -> Result<Vec<Webring>> {
    let api = self.api()?;
    let rings = self.answered(api.rings().await)?.ok_or_else(|| {
      Error::Setup(format!(
        "{} doesn't list webrings: it needs a newer mirror",
        api.base()
      ))
    })?;
    let directory = self.featured_directory().await;
    let featured = match &directory {
      Some(directory) => self.directory_children(directory).await,
      None => {
        let mut oldest = HashMap::new();
        // newest first: the last of each title is its oldest
        for ring in &rings {
          if neighborhood_title(self.network(), &ring.title) {
            oldest.insert(ring.title.clone(), ring.id.clone());
          }
        }
        oldest.into_values().collect()
      }
    };
    let own = self.own();
    // owned values in the streams: a future that holds closures over borrowed ones isn't Send
    let ids = rings.iter().map(|r| r.id.clone()).collect::<Vec<_>>();
    let infos = stream::iter(ids)
      .map(|id| async move { api.ring_info(&id).await.ok().flatten() })
      .buffered(AT_ONCE)
      .collect::<Vec<_>>()
      .await;
    let mut out = Vec::new();
    for (brief, info) in rings.iter().zip(infos) {
      let Some(mut info) = info else {
        continue;
      };
      let titles: HashMap<_, _> = info
        .asking
        .iter()
        .filter_map(|a| Some((a.site.clone(), a.title.clone()?)))
        .collect();
      if directory.is_some() && featured.contains(&info.id) {
        info.include_joins();
      }
      let listed = info
        .sites
        .iter()
        .filter(|s| s.listed)
        .map(|s| (s.member.clone(), s.site.clone()))
        .collect::<Vec<_>>();
      let asking = info
        .asking
        .into_iter()
        .map(|a| (a.name.unwrap_or_else(|| a.site.clone()), Some(a.site)))
        .collect::<Vec<_>>();
      let load = |rows: Vec<(String, Option<String>)>| {
        stream::iter(rows)
          .map(|(member, site)| async move { self.ring_site(&member, site.as_deref()).await })
          .buffered(AT_ONCE)
          .collect::<Vec<_>>()
      };
      let mut members = load(listed).await;
      let mut requests = load(asking).await;
      for row in members.iter_mut().chain(&mut requests) {
        if row.title.is_none()
          && let Some(root) = &row.site
        {
          row.title = titles.get(root).cloned();
        }
      }
      let owner = self
        .owner_named(info.owner.as_deref(), None)
        .await
        .unwrap_or(Owner {
          address: String::new(),
          name: None,
        });
      out.push(Webring {
        mine: !owner.address.is_empty() && own.contains(&owner.address),
        neighborhood: featured.contains(&info.id),
        height: brief.height.or(info.height),
        id: info.id,
        title: info.title,
        owner,
        members,
        requests,
      });
    }
    Ok(out)
  }

  /// A random site with a name and a version: none of `not`; within `ring` when given. None when there is none.
  pub async fn random_site(&self, not: &[String], ring: Option<&str>) -> Result<Option<String>> {
    if let Some(ring) = ring {
      let (_, members) = self.answered(self.ring_members(ring).await)?;
      let left = members
        .into_iter()
        .filter(|m| !not.contains(m))
        .collect::<Vec<_>>();
      return Ok(match left.len() {
        0 => None,
        n => Some(left[thread_rng().gen_range(0..n)].clone()),
      });
    }
    let api = self.api()?;
    let not = not.iter().take(100).cloned().collect::<Vec<_>>();
    match self.answered(api.random(&not).await)? {
      Some(site) => Ok(Some(site.name)),
      None => Ok(None),
    }
  }

  /// Search across the network: names (prefix, then substring), site titles, webrings; a free name last.
  pub async fn search_network(&self, query: &str, limit: usize) -> Result<Vec<NetworkHit>> {
    let q = trim_space(query).to_ascii_lowercase();
    if q.is_empty() {
      return Ok(Vec::new());
    }
    let api = self.api()?;
    let q = q.chars().take(64).collect::<String>();
    let hits = self
      .answered(api.search(&q, Some(limit.clamp(1, 100) as u32)).await)?
      .ok_or_else(|| {
        Error::Setup(format!(
          "{} doesn't search: it needs a newer mirror",
          api.base()
        ))
      })?;
    let mut out: Vec<NetworkHit> = Vec::new();
    let mut push = |hit: NetworkHit| {
      if !out.iter().any(|h| h.location == hit.location) {
        out.push(hit);
      }
    };
    let site_of = |root: &str| hits.sites.iter().find(|s| s.site == root);
    for name in &hits.names {
      match name.site.as_deref() {
        Some(root) => {
          let site = site_of(root);
          push(NetworkHit {
            kind: "site".into(),
            location: name.name.clone(),
            title: site
              .and_then(|s| s.title.clone())
              .unwrap_or_else(|| name.name.clone()),
            detail: match site {
              Some(site) => format!("{} · version {}", name.name, site.version),
              None => name.name.clone(),
            },
          });
        }
        None => push(NetworkHit {
          kind: "name".into(),
          location: name.name.clone(),
          title: name.name.clone(),
          detail: "Claimed, no site yet".into(),
        }),
      }
    }
    for site in &hits.sites {
      let location = site
        .names
        .first()
        .cloned()
        .unwrap_or_else(|| site.site.clone());
      // found by its description or keywords: the description says why
      let why = match (site.matched.as_deref(), &site.description) {
        (Some("description" | "keywords"), Some(description)) => format!(" · {description}"),
        _ => String::new(),
      };
      push(NetworkHit {
        kind: "site".into(),
        detail: match site.names.first() {
          Some(name) => format!("{name} · version {}{why}", site.version),
          None => format!("version {}{why}", site.version),
        },
        title: site
          .title
          .clone()
          .unwrap_or_else(|| location_title(&location)),
        location,
      });
    }
    for ring in &hits.rings {
      let location = ring_location(&ring.id, ring.number);
      push(NetworkHit {
        kind: "ring".into(),
        title: format!("{} webring", ring.title),
        detail: format!(
          "{} site{}{}",
          ring.members,
          if ring.members == 1 { "" } else { "s" },
          match location.starts_with("ring:") {
            true => format!(" · {location}"),
            false => String::new(),
          }
        ),
        location,
      });
    }
    if let Some(name) = (!q.contains(' ')).then(|| normalize_name(&q)).flatten()
      && !hits.names.iter().any(|n| n.name == name)
      && api.name(&name).await.ok().flatten().is_none()
    {
      push(NetworkHit {
        kind: "free".into(),
        location: name.clone(),
        title: format!("{name} is free"),
        detail: "Nobody lives here yet".into(),
      });
    }
    out.truncate(limit);
    Ok(out)
  }

  // --- bookmarks and history, on this computer ---

  pub fn bookmarks(&self) -> Result<Vec<Bookmark>> {
    Ok(
      read_json::<Vec<Bookmark>>(
        self.store.as_ref(),
        &browser_key(self.network(), "bookmarks.json"),
      )?
      .unwrap_or_default(),
    )
  }

  fn save_bookmarks(&self, marks: &[Bookmark]) -> Result<()> {
    write_json(
      self.store.as_ref(),
      &browser_key(self.network(), "bookmarks.json"),
      &marks,
    )
  }

  pub fn add_bookmark(
    &self,
    location: &str,
    title: &str,
    folder: Option<String>,
    follow: bool,
  ) -> Result<Bookmark> {
    let location = trim_space(location);
    if location.is_empty() {
      return Err(Error::invalid("A bookmark needs a place"));
    }
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut marks = self.bookmarks()?;
    let id = format!(
      "bm_{}",
      &sha256_hex(format!("{}{location}{}", self.now(), marks.len()).as_bytes())[..12]
    );
    let title = trim_space(title);
    let mark = Bookmark {
      id,
      location: location.into(),
      title: if title.is_empty() {
        location.into()
      } else {
        title.into()
      },
      folder: folder.filter(|f| !trim_space(f).is_empty()),
      follow,
      created_at: iso_time(self.now()),
    };
    marks.push(mark.clone());
    self.save_bookmarks(&marks)?;
    Ok(mark)
  }

  pub fn update_bookmark(&self, id: &str, update: BookmarkUpdate) -> Result<Bookmark> {
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut marks = self.bookmarks()?;
    let mark = marks
      .iter_mut()
      .find(|m| m.id == id)
      .ok_or_else(|| Error::not_found("That bookmark is gone"))?;
    if let Some(title) = update.title {
      let title = trim_space(&title);
      mark.title = if title.is_empty() {
        mark.location.clone()
      } else {
        title.into()
      };
    }
    if let Some(folder) = update.folder {
      mark.folder = folder.filter(|f| !trim_space(f).is_empty());
    }
    if let Some(follow) = update.follow {
      mark.follow = follow;
    }
    let mark = mark.clone();
    self.save_bookmarks(&marks)?;
    Ok(mark)
  }

  pub fn remove_bookmark(&self, id: &str) -> Result<()> {
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut marks = self.bookmarks()?;
    marks.retain(|m| m.id != id);
    self.save_bookmarks(&marks)
  }

  /// Places visited, newest first.
  pub fn history(&self, limit: usize) -> Result<Vec<Visit>> {
    let mut visits = read_json::<Vec<Visit>>(
      self.store.as_ref(),
      &browser_key(self.network(), "history.json"),
    )?
    .unwrap_or_default();
    visits.truncate(limit);
    Ok(visits)
  }

  pub fn record_visit(&self, location: &str, title: &str) -> Result<()> {
    let location = trim_space(location);
    if location.is_empty() {
      return Ok(());
    }
    let _writing = self.browse.writing.lock().expect("not poisoned");
    let mut visits = self.history(MAX_HISTORY)?;
    if visits.first().is_some_and(|v| v.location == location) {
      visits.remove(0);
    }
    visits.insert(
      0,
      Visit {
        location: location.into(),
        title: title.into(),
        at: iso_time(self.now()),
      },
    );
    visits.truncate(MAX_HISTORY);
    write_json(
      self.store.as_ref(),
      &browser_key(self.network(), "history.json"),
      &visits,
    )
  }

  pub fn clear_history(&self) -> Result<()> {
    let _writing = self.browse.writing.lock().expect("not poisoned");
    write_json(
      self.store.as_ref(),
      &browser_key(self.network(), "history.json"),
      &Vec::<Visit>::new(),
    )
  }
}

/// A ring's member after `from`, before it, or any other (the first or the last when `from` isn't in it), as the
/// mirrors' ring links pick.
fn pick_member(members: &[String], step: RingStep, from: Option<&str>) -> String {
  let n = members.len();
  let at = from.and_then(|from| members.iter().position(|m| m == from));
  let i = match step {
    RingStep::Next => at.map_or(0, |i| (i + 1) % n),
    RingStep::Prev => at.map_or(n - 1, |i| (i + n - 1) % n),
    RingStep::Random | RingStep::List => match at {
      Some(i) if n > 1 => {
        let pick = thread_rng().gen_range(0..n - 1);
        if pick >= i { pick + 1 } else { pick }
      }
      _ => thread_rng().gen_range(0..n),
    },
  };
  members[i].clone()
}

/// A link to share a site: its own host on the network's sites domain when there is one (PROTOCOL.md, Site hosts),
/// else the mirror's /ni/<name>/, which any browser opens.
pub fn share_link(who: &str, sites_domain: Option<&str>, mirror: Option<&str>) -> Option<String> {
  let who = who_of(who)?;
  if let Some(domain) = sites_domain.map(str::trim).filter(|d| !d.is_empty())
    && !is_inscription_id(&who)
  {
    return Some(format!(
      "https://{}.{}/",
      site_host(&who)?,
      domain.trim_matches('.')
    ));
  }
  Some(format!("{}/ni/{who}/", mirror?.trim_end_matches('/')))
}

#[cfg(test)]
mod tests {
  use super::*;

  const ID: &str = "9f3c0e1d2b4a59687766554433221100ffeeddccbbaa99887766554433221100i2";

  #[test]
  fn neighborhoods_cover_geocities() {
    // the demo's: GeoCities had 41 (Computer History Museum, "A Tale of Deleted Cities"); Arcade, Newcomers and
    // Lounge are ours
    assert_eq!(DEMO_NEIGHBORHOODS.len(), 44);
    let unique: std::collections::BTreeSet<_> = DEMO_NEIGHBORHOODS.iter().collect();
    assert_eq!(unique.len(), DEMO_NEIGHBORHOODS.len());
    for title in [
      "Times Square",
      "Silicon Valley",
      "Petsburgh",
      "West Hollywood",
      "Yosemite",
    ] {
      assert!(DEMO_NEIGHBORHOODS.contains(&title), "{title}");
    }
    // the launch titles, spelled as the rings open (Area51, not Area 51), the demo's only on demo networks
    assert_eq!(NEIGHBORHOODS.len(), 10);
    assert!(neighborhood_title(Network::Mainnet, "Open Source"));
    assert!(neighborhood_title(Network::Mainnet, "Area51"));
    assert!(!neighborhood_title(Network::Mainnet, "Area 51"));
    assert!(neighborhood_title(Network::Playground, "Area 51"));
    assert!(neighborhood_title(Network::Regtest, "Demoscene"));
    assert!(!neighborhood_title(Network::Mainnet, "Plain Text"));
  }

  /// The fallback is the launch kit's directory titles, in its order, exactly.
  #[test]
  fn neighborhoods_are_the_launch_rings() {
    let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
      .join("../../packages/launch-kit/rings/titles.json");
    let Ok(text) = std::fs::read_to_string(&manifest) else {
      return; // a copy of the crate without the launch kit beside it
    };
    let titles: Vec<&str> = serde_json::from_str(&text).unwrap();
    assert_eq!(titles, NEIGHBORHOODS);
  }

  /// The mainnet directory is pinned by one line: empty until the project inscribes it, then an inscription id.
  #[test]
  fn the_mainnet_directory_is_one_line() {
    match MAINNET_DIRECTORY {
      "" => assert_eq!(directory(Network::Mainnet), None),
      id => {
        assert!(is_inscription_id(id), "{id}");
        assert_eq!(directory(Network::Mainnet), Some(id));
      }
    }
    assert_eq!(directory(Network::Testnet), None);
    assert_eq!(directory(Network::Playground), None);
  }

  #[test]
  fn places() {
    let n = Network::Regtest;
    let name = |name: &str, path: &str, pin| Place::Name {
      name: name.into(),
      path: path.into(),
      pin,
    };
    assert_eq!(
      Place::parse(" Bob.LTC ", n),
      name("bob.ltc", "index.html", Pin::Head)
    );
    assert_eq!(
      Place::parse("bob.ltc/about.html", n),
      name("bob.ltc", "about.html", Pin::Head)
    );
    assert_eq!(
      Place::parse("ni://bob.ltc@2/", n),
      name("bob.ltc", "index.html", Pin::Version(2))
    );
    assert_eq!(
      Place::parse("/ni/bob.ltc@h24100/photos/", n),
      name("bob.ltc", "photos/index.html", Pin::Height(24100))
    );
    assert_eq!(
      Place::parse("bob.ltc/a b", n),
      Place::Search("bob.ltc/a b".into())
    );
    assert_eq!(
      Place::parse("bob.ltc/../x", n),
      Place::Search("bob.ltc/../x".into())
    );
    assert_eq!(
      Place::parse(&ID.to_uppercase().replace('I', "i"), n),
      Place::Id {
        id: ID.into(),
        path: None
      }
    );
    assert_eq!(
      Place::parse(&format!("{ID}/about.html"), n),
      Place::Id {
        id: ID.into(),
        path: Some("about.html".into())
      }
    );
    assert_eq!(Place::parse("#428", n), Place::Number(428));
    // a webring by its number, as the bar shows it, and its links by number
    assert_eq!(Place::parse("Ring:428", n), Place::RingNumber(428));
    assert_eq!(Place::parse("ring:428", n).location(), "ring:428");
    assert_eq!(
      Place::parse("/ni/ring/428/random", n),
      Place::Ring {
        ring: "428".into(),
        step: RingStep::Random,
        from: None
      }
    );
    assert_eq!(Place::parse("ring:", n), Place::Search("ring:".into()));
    assert_eq!(Place::parse("about:", n), Place::About("home".into()));
    assert_eq!(Place::parse("about:New", n), Place::About("new".into()));
    assert_eq!(
      Place::parse("https://example.com/x", n),
      Place::Web("https://example.com/x".into())
    );
    assert_eq!(
      Place::parse("pixel cooking", n),
      Place::Search("pixel cooking".into())
    );
    assert_eq!(
      Place::parse(&format!("ring/{ID}/next?from=Bob.ltc"), n),
      Place::Ring {
        ring: ID.into(),
        step: RingStep::Next,
        from: Some("bob.ltc".into())
      }
    );
    assert_eq!(
      Place::parse(&format!("/ni/ring/{ID}/list/"), n).location(),
      format!("ring/{ID}/list")
    );
    let address = crate::keys::Wallet::from_mnemonic_with(
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
      n,
      &Default::default(),
    )
    .unwrap()
    .receive(0)
    .address;
    assert_eq!(
      Place::parse(&address.to_uppercase(), n),
      Place::Address(address.clone())
    );
    // locations as the bar shows them
    assert_eq!(
      format_location("bob.ltc", "index.html", Pin::Head),
      "bob.ltc"
    );
    assert_eq!(
      format_location("bob.ltc", "index.html", Pin::Version(2)),
      "bob.ltc@2/"
    );
    assert_eq!(
      format_location("bob.ltc", "photos/index.html", Pin::Height(9)),
      "bob.ltc@h9/photos/"
    );
    assert_eq!(
      format_location("bob.ltc", "about.html", Pin::Head),
      "bob.ltc/about.html"
    );
    for typed in [
      "bob.ltc",
      "bob.ltc@2/",
      "bob.ltc/about.html",
      ID,
      "#7",
      "about:new",
    ] {
      assert_eq!(Place::parse(typed, n).location(), typed);
    }
  }

  #[test]
  fn origins() {
    assert_eq!(origin_host("maya.ltc").as_deref(), Some("maya-ltc"));
    let host = origin_host(ID).unwrap();
    assert!(host.starts_with("i--") && host.len() == 61, "{host}");
    assert!(matches!(host_is(&host), Some(HostIs::Id(id)) if id == ID));
    assert!(matches!(host_is("maya-ltc"), Some(HostIs::Name(name)) if name == "maya.ltc"));
    let hashed = origin_host("my-site.ltc").unwrap();
    assert!(matches!(host_is(&hashed), Some(HostIs::Hash(_))));
    assert!(host_is("i--zz").is_none() && host_is("not.a.label").is_none());
    assert_eq!(
      site_url("maya.ltc", Pin::Head, "index.html").as_deref(),
      Some("nisite://maya-ltc/")
    );
    assert_eq!(
      site_url("maya.ltc", Pin::Version(2), "about.html").as_deref(),
      Some("nisite://maya-ltc/@2/about.html")
    );
    assert_eq!(
      location_url("maya.ltc@h9/photos/", Network::Regtest).as_deref(),
      Some("nisite://maya-ltc/@h9/photos/")
    );
    assert_eq!(location_url("pixel cooking", Network::Regtest), None);
    assert_eq!(
      split_site_url("nisite://Maya-LTC/a%20b.html?x=1#top"),
      Some(("maya-ltc".into(), "/a b.html".into(), "x=1".into()))
    );
    assert_eq!(
      share_link(
        "maya.ltc",
        Some("sites.example"),
        Some("https://mirror.example/")
      )
      .as_deref(),
      Some("https://maya-ltc.sites.example/")
    );
    assert_eq!(
      share_link("maya.ltc", None, Some("https://mirror.example/")).as_deref(),
      Some("https://mirror.example/ni/maya.ltc/")
    );
    assert_eq!(share_link(ID, Some("sites.example"), None), None);
    assert_eq!(share_link("maya.ltc", None, None), None);
  }

  #[test]
  fn links_into_frames() {
    let menu = b"<a href=\"main.html\" TARGET=\"main\">Main</a>".to_vec();
    let served = with_frame_links("text/html;charset=utf-8", menu.clone());
    assert!(served.starts_with(&menu) && served.ends_with(FRAME_LINKS.as_bytes()));
    // every other page and file as it is
    let plain = b"<a href=\"about.html\">About</a>".to_vec();
    assert_eq!(with_frame_links("text/html", plain.clone()), plain);
    assert_eq!(with_frame_links("text/plain", menu.clone()), menu);
  }

  #[test]
  fn titles_and_words() {
    let title = |body: &str| html_title("text/html;charset=utf-8", body.as_bytes());
    assert_eq!(
      title("<html><head><TITLE>Bob's  Bait\n Shop</title>"),
      Some("Bob's Bait Shop".into())
    );
    assert_eq!(
      title("<title lang=en>Fish &amp; Chips &#38; &lt;3&nbsp;!</title>"),
      Some("Fish & Chips & <3 !".into())
    );
    assert_eq!(
      title("<title>a\u{202e}b\u{7}c</title>"),
      Some("a b c".into())
    );
    assert_eq!(
      title("<titles>no</titles><title>yes</title>"),
      Some("yes".into())
    );
    assert_eq!(title("<title>   </title>"), None);
    assert_eq!(html_title("text/plain", b"<title>x</title>"), None);
    assert!(
      is_text_type("text/html;charset=utf-8")
        && is_text_type("image/svg+xml")
        && !is_text_type("image/png")
    );
    assert_eq!(edit_distance("helo", "hello"), 1);
    assert_eq!(edit_distance("hallo", "hello"), 1);
    assert_eq!(edit_distance("abc", "xyz"), 3);
    let members = ["a.ltc", "b.ltc", "c.ltc"].map(String::from);
    assert_eq!(
      pick_member(&members, RingStep::Next, Some("c.ltc")),
      "a.ltc"
    );
    assert_eq!(
      pick_member(&members, RingStep::Prev, Some("a.ltc")),
      "c.ltc"
    );
    assert_eq!(
      pick_member(&members, RingStep::Next, Some("zed.ltc")),
      "a.ltc"
    );
    assert_eq!(pick_member(&members, RingStep::Prev, None), "c.ltc");
    for _ in 0..20 {
      assert_ne!(
        pick_member(&members, RingStep::Random, Some("b.ltc")),
        "b.ltc"
      );
    }
    assert_eq!(percent_decode("a%20b+c%zz"), "a b c%zz");
    assert_eq!(
      query_value("x=1&from=bob%2Eltc", "from").as_deref(),
      Some("bob.ltc")
    );
  }
}

#[cfg(test)]
mod token_tests {
  use super::*;

  #[test]
  fn amounts_in_whole_units_exactly() {
    assert_eq!(in_units(0, 8), "0");
    assert_eq!(in_units(150_000_000, 8), "1.5");
    assert_eq!(in_units(1, 8), "0.00000001");
    assert_eq!(in_units(u128::MAX, 0), u128::MAX.to_string());
    assert_eq!(in_units(1000, 0), "1000");
  }

  #[test]
  fn adds_decimal_text_exactly() {
    assert_eq!(add_amounts("1.5", "2.75"), "4.25");
    assert_eq!(add_amounts("999", "1"), "1000");
    assert_eq!(add_amounts("0.1", "0.9"), "1");
    assert_eq!(
      add_amounts("340282366920938463463374607431768211455", "1"),
      "340282366920938463463374607431768211456"
    );
    assert_eq!(add_amounts("007.50", "0"), "7.5");
    assert_eq!(add_amounts("nope", "2"), "2");
  }
}
