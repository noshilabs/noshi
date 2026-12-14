// The app's state and what each key does, with no terminal in it: a key gives effects (load a screen, hand the
// terminal to a command, quit), a load's result fills a page. The loop (mod.rs) carries the effects out; the tests
// drive this directly.

use {
  ratatui::crossterm::event::{KeyCode, KeyEvent, KeyModifiers},
  serde_json::Value,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Screen {
  Home,
  Names,
  Files,
  Sites,
  Guestbooks,
  Webrings,
  Runes,
  Ltc20,
  Activity,
  Approvals,
  Wallet,
  Settings,
}

/// In the order of the enum, which the tests index pages by.
pub const SCREENS: [Screen; 12] = [
  Screen::Home,
  Screen::Names,
  Screen::Files,
  Screen::Sites,
  Screen::Guestbooks,
  Screen::Webrings,
  Screen::Runes,
  Screen::Ltc20,
  Screen::Activity,
  Screen::Approvals,
  Screen::Wallet,
  Screen::Settings,
];

impl Screen {
  pub fn title(self) -> &'static str {
    match self {
      Self::Home => "Home",
      Self::Names => "Names",
      Self::Files => "Files",
      Self::Sites => "Sites",
      Self::Guestbooks => "Guestbooks",
      Self::Webrings => "Webrings",
      Self::Runes => "Runes",
      Self::Ltc20 => "LTC-20",
      Self::Activity => "Activity",
      Self::Approvals => "Approvals",
      Self::Wallet => "Wallet",
      Self::Settings => "Settings",
    }
  }

  fn index(self) -> usize {
    SCREENS
      .iter()
      .position(|s| *s == self)
      .expect("every screen is listed")
  }

  /// What the screen shows when it opens; Names waits for a name, Sites and Guestbooks for a site.
  fn first(self) -> Option<Job> {
    match self {
      Self::Home => Some(Job::Home),
      Self::Names => None,
      Self::Files => Some(Job::FileKinds),
      Self::Sites => None,
      Self::Guestbooks => None,
      Self::Webrings => Some(Job::Rings),
      Self::Runes => Some(Job::Runes),
      Self::Ltc20 => Some(Job::Ltc20),
      Self::Activity => Some(Job::Activity),
      Self::Approvals => Some(Job::Approvals),
      Self::Wallet => Some(Job::Wallet),
      Self::Settings => Some(Job::Config),
    }
  }
}

/// Something to read (or a small act that needs no prompt), shown on a screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Job {
  Home,
  Name(String),
  /// the network's names, newest first, from an older registration on for the next page
  Names {
    before: Option<String>,
  },
  FileKinds,
  Files {
    of: String,
    before: Option<String>,
  },
  /// a site's versions: a folder, a root id or a name
  SiteLog(String),
  /// a page as text (`noshi open`): a name, name/path, a root or a file id
  Open(String),
  /// a starter home page written to a folder (no spend, no prompt)
  SiteInit(String),
  /// a site's guestbook (a name or a root id), from an older entry on for the next page
  Guestbook {
    site: String,
    before: Option<String>,
  },
  Rings,
  /// the sites this wallet holds (`noshi site list`)
  OwnSites,
  /// the webrings this wallet holds (`noshi ring list --mine`)
  OwnRings,
  /// the wallet's coins that hold runes
  Runes,
  /// what the wallet holds of each LTC-20 token
  Ltc20,
  Activity,
  /// every unfinished operation moved along one step (a reveal held back goes out once it can count)
  Advance,
  Approvals,
  Deny(String),
  Wallet,
  Faucet,
  /// coin control, as typed: freeze or thaw coins, or label one (no spend, no prompt)
  Coin(String),
  Config,
  /// a key of the config set (no spend, no prompt); no value clears it
  ConfigSet {
    key: String,
    value: Option<String>,
  },
}

/// A command that talks to the person itself (its plan, "Go ahead?", the passphrase): the app gives it the terminal.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Handoff {
  Create,
  Import,
  Register(String),
  Send {
    to: String,
    amount: String,
  },
  Backup,
  Approve(String),
  /// a folder: a new site the first time, its next version after that
  Publish(Publishing),
  Restore {
    site: String,
    version: u64,
  },
  Inscribe(String),
  /// a file with the options asked for
  InscribeWith(Inscribing),
  Sign {
    site: String,
    message: String,
    /// a name of the wallet's to sign as; anonymous when None
    from: Option<String>,
  },
  /// the owner's rules of a guestbook: hide entries (sign ids or names), or show them again
  GuestbookHide {
    site: String,
    entries: Vec<String>,
    hide: bool,
  },
  /// the owner's rules of a guestbook: who may sign (anyone, names or nobody)
  GuestbookSigners {
    site: String,
    signers: String,
  },
  RingCreate {
    title: String,
    members: Vec<String>,
  },
  RingUpdate {
    ring: String,
    title: String,
    members: Vec<String>,
  },
  /// a site's next version lists the ring, or no longer does: its files and other rings stay (`ring join`, `leave`);
  /// the site is a folder, a root or a name, or None for this folder or the one site the wallet holds
  RingJoin {
    ring: String,
    site: Option<String>,
  },
  RingLeave {
    ring: String,
    site: Option<String>,
  },
  /// rings the wallet holds, each given the sites asking to join (`ring keep`)
  RingKeep {
    rings: Vec<String>,
  },
  /// once, or several times (UniSat's repeat mint): a transaction each
  RuneMint {
    rune: String,
    times: u32,
  },
  /// to one recipient, or several in one transaction (an output each): each its address and amount
  RuneSend {
    rune: String,
    recipients: Vec<(String, String)>,
  },
  Etch(Etching),
  /// an etching whose commit is maturing, given up (its operation id, or its rune)
  Abandon(String),
  Deploy {
    tick: String,
    max: String,
    lim: Option<String>,
    dec: Option<u8>,
  },
  /// once, or several times at once (one reveal, each on its own output)
  Ltc20Mint {
    tick: String,
    amount: String,
    times: usize,
  },
  /// one transfer, or several at once (one reveal, each on its own output)
  Ltc20Transfer {
    tick: String,
    amounts: Vec<String>,
  },
  /// a transfer inscription, sent to the recipient
  Ltc20Send {
    inscription: String,
    to: String,
  },
}

/// A file to inscribe and the options asked for it, one at a time; what is left out is `noshi inscribe`'s default.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Inscribing {
  pub file: String,
  pub content_type: Option<String>,
  /// br or gzip
  pub compress: Option<String>,
  pub parents: Vec<String>,
  /// JSON, or @file.json
  pub metadata: Option<String>,
}

/// A new rune and its terms, asked one at a time.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Etching {
  pub rune: String,
  pub symbol: Option<char>,
  pub divisibility: u8,
  pub premine: Option<String>,
  /// an open mint: what each mint gets, and how many there can be
  pub mint: Option<(String, u128)>,
  /// when the mint opens and closes (the close not included): at a block, or blocks after the etching
  pub start: Option<Opens>,
  pub end: Option<Opens>,
  /// a file to inscribe with it; its name, as text, when None
  pub file: Option<String>,
  /// inscriptions this wallet holds that its inscription is a child of
  pub parents: Vec<String>,
  /// it takes part in future runestone upgrades (ord's --turbo)
  pub turbo: bool,
}

/// One end of an open mint: a block, or a number of blocks after the etching (`+N`, as typed).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Opens {
  Height(u64),
  Offset(u64),
}

impl Opens {
  /// `120000` is a block, `+10` blocks after the etching; `-` is no end.
  fn read(text: &str) -> Result<Option<Self>, ()> {
    match text.strip_prefix('+') {
      _ if text == "-" => Ok(None),
      Some(blocks) => blocks
        .parse()
        .map(|n| Some(Self::Offset(n)))
        .map_err(|_| ()),
      None => text.parse().map(|n| Some(Self::Height(n))).map_err(|_| ()),
    }
  }
}

/// A folder to publish and what was asked for it: the version's message, aliases, and a new site's credits (Dublin
/// Core, kept in its root for good), the keys `noshi site publish` takes.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Publishing {
  pub dir: String,
  pub message: Option<String>,
  /// ALIAS=PATH, as --alias takes them
  pub aliases: Vec<String>,
  pub creator: Option<String>,
  pub created: Option<String>,
  pub source: Option<String>,
  pub rights: Option<String>,
}

impl Handoff {
  pub fn title(&self) -> String {
    match self {
      Self::Create => "a new wallet".into(),
      Self::Import => "import a wallet".into(),
      Self::Register(name) => format!("register {name}"),
      Self::Send { to, amount } => format!("send {amount} LTC to {to}"),
      Self::Backup => "the recovery phrase".into(),
      Self::Approve(id) => format!("approve {id}"),
      Self::Publish(publishing) => format!("publish {}", publishing.dir),
      Self::Restore { site, version } => format!("restore version {version} of {site}"),
      Self::Inscribe(file) => format!("inscribe {file}"),
      Self::InscribeWith(inscribing) => format!("inscribe {} with options", inscribing.file),
      Self::Sign { site, .. } => format!("sign the guestbook of {site}"),
      Self::GuestbookHide { site, hide, .. } => format!(
        "{} entries of {site}'s guestbook",
        if *hide { "hide" } else { "unhide" }
      ),
      Self::GuestbookSigners { site, signers } => {
        format!("{site}'s guestbook: {signers} may sign")
      }
      Self::RingCreate { title, .. } => format!("create the webring {title}"),
      Self::RingUpdate { ring, .. } => format!("update the webring {ring}"),
      Self::RingJoin { ring, .. } => format!("join the webring {ring}"),
      Self::RingLeave { ring, .. } => format!("leave the webring {ring}"),
      Self::RingKeep { rings } => match rings.as_slice() {
        [ring] => format!("keep the webring {ring}"),
        _ => format!("keep {} webrings", rings.len()),
      },
      Self::RuneMint { rune, times: 1 } => format!("mint {rune}"),
      Self::RuneMint { rune, times } => format!("mint {rune} {times} times"),
      Self::RuneSend { rune, recipients } => match recipients.as_slice() {
        [(to, amount)] => format!("send {amount} {rune} to {to}"),
        _ => format!("send {rune} to {} recipients", recipients.len()),
      },
      Self::Etch(etching) => format!("etch {}", etching.rune),
      Self::Abandon(etching) => format!("give up the etching {etching}"),
      Self::Deploy { tick, .. } => format!("deploy the LTC-20 token {tick}"),
      Self::Ltc20Mint {
        tick,
        amount,
        times: 1,
      } => format!("mint {amount} {tick}"),
      Self::Ltc20Mint {
        tick,
        amount,
        times,
      } => format!("mint {amount} {tick} {times} times"),
      Self::Ltc20Transfer { tick, amounts } => match amounts.as_slice() {
        [amount] => format!("a transfer of {amount} {tick}"),
        _ => format!("{} transfers of {tick}", amounts.len()),
      },
      Self::Ltc20Send { inscription, to } => format!("send {inscription} to {to}"),
    }
  }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Effect {
  Load(Screen, Job),
  Hand(Handoff),
  /// another network for the rest of this session, as typed (the loop checks it)
  Switch(String),
  Quit,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Ask {
  Name,
  Register,
  Kind,
  SendTo,
  SendAmount {
    to: String,
  },
  Approve,
  Deny,
  Site,
  Open,
  Init,
  PublishDir,
  PublishMessage {
    dir: String,
  },
  PublishAliases(Publishing),
  PublishCreator(Publishing),
  PublishCreated(Publishing),
  PublishSource(Publishing),
  PublishRights(Publishing),
  Restore {
    site: String,
  },
  Inscribe,
  /// inscribe with options: the file, then each option in turn
  Options,
  OptionsType(Inscribing),
  OptionsCompress(Inscribing),
  OptionsParents(Inscribing),
  OptionsMetadata(Inscribing),
  Guestbook,
  SignSite,
  SignMessage {
    site: String,
  },
  SignFrom {
    site: String,
    message: String,
  },
  RulesSite,
  Rules {
    site: String,
  },
  RingTitle,
  RingMembers {
    title: String,
  },
  RingUpdate,
  RingUpdateTitle {
    ring: String,
  },
  RingUpdateMembers {
    ring: String,
    title: String,
  },
  RingJoin,
  RingJoinSite {
    ring: String,
  },
  RingLeave,
  RingLeaveSite {
    ring: String,
  },
  RingKeep,
  RuneMint,
  /// how many times, UniSat's repeat mint
  RuneMintTimes {
    rune: String,
  },
  RuneSend,
  RuneAmount {
    rune: String,
  },
  RuneTo {
    rune: String,
    amount: String,
  },
  /// more recipients in the same transaction, after the first
  RuneMore {
    rune: String,
    first: (String, String),
  },
  EtchRune,
  EtchSymbol(Etching),
  EtchDivisibility(Etching),
  EtchPremine(Etching),
  EtchMint(Etching),
  EtchWindow(Etching),
  EtchTurbo(Etching),
  EtchFile(Etching),
  EtchParents(Etching),
  Abandon,
  DeployTick,
  DeployMax {
    tick: String,
  },
  DeployLim {
    tick: String,
    max: String,
  },
  DeployDec {
    tick: String,
    max: String,
    lim: Option<String>,
  },
  MintTick,
  MintAmount {
    tick: String,
  },
  /// how many times, UniSat's repeat mint
  MintTimes {
    tick: String,
    amount: String,
  },
  TransferTick,
  TransferAmount {
    tick: String,
  },
  Ltc20Send,
  Ltc20To {
    inscription: String,
  },
  Coin,
  ConfigKey,
  ConfigValue {
    key: String,
  },
  Network,
}

impl Ask {
  pub fn prompt(&self) -> &'static str {
    match self {
      Self::Name => "Look up a name",
      Self::Register => "Register a name",
      Self::Kind => "A kind (image, text, video) or a type (image/png)",
      Self::SendTo => "Send to (a Litecoin address)",
      Self::SendAmount { .. } => "How much LTC",
      Self::Approve => "Approve which request (its id)",
      Self::Deny => "Deny which request (its id)",
      Self::Site => "Show a site (a folder, a root id or a name)",
      Self::Open => "Open which page as text (a name, name/path, a root or a file id)",
      Self::Init => "Start a site in which folder",
      Self::PublishDir => "Publish which folder",
      Self::PublishMessage { .. } => "The version's message (Enter for none)",
      Self::PublishAliases(_) => {
        "Aliases, ALIAS=PATH with spaces between: a second path for a file (Enter: none)"
      }
      Self::PublishCreator(_) => {
        "A new site's credits, kept in its root: who made it (Enter: none)"
      }
      Self::PublishCreated(_) => "When it was made, as its makers date it (Enter: none)",
      Self::PublishSource(_) => "Where it comes from: a URL, an archive's record (Enter: none)",
      Self::PublishRights(_) => "Who holds its rights, or its license (Enter: none)",
      Self::Restore { .. } => "Restore which version (its number)",
      Self::Inscribe => "Inscribe which file",
      Self::Options => "Inscribe which file (its options next)",
      Self::OptionsType(_) => "Content type (Enter: by its extension)",
      Self::OptionsCompress(_) => "Compress it: br or gzip (Enter: no)",
      Self::OptionsParents(_) => "Child of (inscription ids this wallet holds; Enter: none)",
      Self::OptionsMetadata(_) => "Metadata as JSON, or @file.json (Enter: none)",
      Self::Guestbook => "Show the guestbook of (a name or a site's root id)",
      Self::SignSite => "Sign the guestbook of (a name or a site's root id)",
      Self::SignMessage { .. } => "Your message (1 to 280 characters)",
      Self::SignFrom { .. } => "Sign as which of your names (Enter: anonymously)",
      Self::RulesSite => "Rules of which guestbook (your site: a name or its root id)",
      Self::Rules { .. } => {
        "hide <sign|name>…, unhide <sign|name>…, or signers anyone, names or nobody"
      }
      Self::RingTitle => "The new webring's title",
      Self::RingMembers { .. } => {
        "Its members (names or site root ids, spaces between; Enter: none yet, sites ask to join)"
      }
      Self::RingUpdate => "Update which webring (its id)",
      Self::RingUpdateTitle { .. } => "Its title (said again each time)",
      Self::RingUpdateMembers { .. } => "Every member (names or site root ids, spaces between)",
      Self::RingJoin => "Join which webring (its id)",
      Self::RingJoinSite { .. } | Self::RingLeaveSite { .. } => {
        "With which site (a folder, a root id or a name; Enter: the one you hold)"
      }
      Self::RingLeave => "Leave which webring (its id)",
      Self::RingKeep => "Keep which of your webrings (ids, spaces between): add the sites asking",
      Self::RuneMint => "Mint which rune (its name or id)",
      Self::RuneMintTimes { .. } => "How many times, a transaction each, at most 100 (Enter: once)",
      Self::RuneSend => "Send which rune (its name or id)",
      Self::RuneAmount { .. } => "How much, in the rune's own units",
      Self::RuneTo { .. } => "To (a Litecoin address)",
      Self::RuneMore { .. } => {
        "More recipients in the same transaction: ADDRESS:AMOUNT, spaces between (Enter: none)"
      }
      Self::EtchRune => "Etch which rune (capitals, • between words: NOSHI•PLAYGROUND•RUNE)",
      Self::EtchSymbol(_) => "Its symbol, one character (Enter: none)",
      Self::EtchDivisibility(_) => "Decimals, 0 to 38 (Enter: 0)",
      Self::EtchPremine(_) => "What you get at once, in its own units (Enter: none)",
      Self::EtchMint(_) => {
        "An open mint: each mint's amount and how many, like 10 1000 (Enter: none)"
      }
      Self::EtchWindow(_) => {
        "Open from and to: blocks, or +N after the etching, like 120000 +1000 (Enter: always)"
      }
      Self::EtchTurbo(_) => "Turbo: take part in future runestone upgrades, as ord's --turbo? y/N",
      Self::EtchFile(_) => "A file to inscribe with it (Enter: its name, as text)",
      Self::EtchParents(_) => "Child of (inscription ids this wallet holds; Enter: none)",
      Self::Abandon => "Give up which etching (its id, or its rune)",
      Self::DeployTick => "Deploy which tick (4 letters or digits)",
      Self::DeployMax { .. } => "Its supply",
      Self::DeployLim { .. } => "The most one mint may take (Enter: no limit)",
      Self::DeployDec { .. } => "Decimals, 0 to 18 (Enter: 18)",
      Self::MintTick => "Mint which token (its tick)",
      Self::MintAmount { .. } => "How much",
      Self::MintTimes { .. } => "How many times, all in one reveal, at most 1000 (Enter: once)",
      Self::TransferTick => "A transfer of which token (its tick)",
      Self::TransferAmount { .. } => {
        "How much (several amounts, spaces between: one transfer each)"
      }
      Self::Ltc20Send => "Send which transfer (its inscription id)",
      Self::Ltc20To { .. } => "To (a Litecoin address)",
      Self::Coin => "freeze <coin>…, thaw <coin>… or label <coin> <text> (a coin is txid:vout)",
      Self::ConfigKey => {
        "Set which key (network, ord, rpc, indexer, esplora, faucet, netview, feeRate, maxFee, market)"
      }
      Self::ConfigValue { .. } => "Its value (Enter clears it: back to the default)",
      Self::Network => "Switch this session to (mainnet, testnet, regtest or playground)",
    }
  }

  /// Enter alone is an answer here (none, the default, anonymous); anywhere else it cancels.
  fn optional(&self) -> bool {
    matches!(
      self,
      Self::PublishMessage { .. }
        | Self::PublishAliases(_)
        | Self::PublishCreator(_)
        | Self::PublishCreated(_)
        | Self::PublishSource(_)
        | Self::PublishRights(_)
        | Self::OptionsType(_)
        | Self::OptionsCompress(_)
        | Self::OptionsParents(_)
        | Self::OptionsMetadata(_)
        | Self::SignFrom { .. }
        | Self::RingMembers { .. }
        | Self::RingJoinSite { .. }
        | Self::RingLeaveSite { .. }
        | Self::DeployLim { .. }
        | Self::DeployDec { .. }
        | Self::EtchSymbol(_)
        | Self::EtchDivisibility(_)
        | Self::EtchPremine(_)
        | Self::EtchMint(_)
        | Self::EtchWindow(_)
        | Self::EtchTurbo(_)
        | Self::EtchFile(_)
        | Self::RuneMore { .. }
        | Self::RuneMintTimes { .. }
        | Self::MintTimes { .. }
        | Self::EtchParents(_)
        | Self::ConfigValue { .. }
    )
  }
}

pub struct Input {
  pub ask: Ask,
  pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Body {
  /// nothing asked yet: what to press
  Hint(&'static str),
  Loading,
  Ready(Vec<String>),
  Failed(String),
}

pub struct Page {
  pub body: Body,
  pub scroll: u16,
  /// Files: the kind shown, and the id to page on from; Names: the next page of names; Sites: the page opened
  pub of: Option<String>,
  pub more: Option<String>,
  /// Sites and Webrings: the wallet's own are shown (r lists them again)
  pub mine: bool,
  /// the newest load; an older one's result is dropped
  seq: u64,
}

impl Page {
  fn new(screen: Screen) -> Self {
    let body = match screen {
      Screen::Names => {
        Body::Hint("Press l to list the network's names, / to look up a name, n to register one.")
      }
      Screen::Sites => Body::Hint(
        "Press l to list your sites, / to show a site's versions, o to open a page as text, i to start a site in a \
         folder, p to publish a folder.",
      ),
      Screen::Guestbooks => Body::Hint(
        "Press / to show a site's guestbook, s to sign one, h to set your own site's rules (hide, unhide, who \
         signs).",
      ),
      _ => Body::Hint(""),
    };
    Self {
      body,
      scroll: 0,
      of: None,
      more: None,
      mine: false,
      seq: 0,
    }
  }
}

pub struct App {
  pub network: String,
  pub at: usize,
  /// the page has the keys, not the list of screens
  pub on_page: bool,
  pub pages: Vec<Page>,
  pub input: Option<Input>,
  pub help: bool,
  /// one line at the foot: what just happened
  pub note: Option<String>,
  pub has_wallet: bool,
  /// the wallet account in use, as the header says it, when the wallet has more than one
  pub account: Option<String>,
  pub quit: bool,
  seq: u64,
}

impl App {
  pub fn new(network: &str) -> (Self, Vec<Effect>) {
    let app = Self {
      network: network.to_string(),
      at: 0,
      on_page: false,
      pages: SCREENS.iter().map(|s| Page::new(*s)).collect(),
      input: None,
      help: false,
      note: None,
      has_wallet: true,
      account: None,
      quit: false,
      seq: 0,
    };
    (app, vec![Effect::Load(Screen::Home, Job::Home)])
  }

  pub fn mainnet(&self) -> bool {
    self.network == "mainnet"
  }

  pub fn playground(&self) -> bool {
    self.network == "playground"
  }

  pub fn screen(&self) -> Screen {
    SCREENS[self.at]
  }

  pub fn page(&self, screen: Screen) -> &Page {
    &self.pages[screen.index()]
  }

  fn page_mut(&mut self, screen: Screen) -> &mut Page {
    &mut self.pages[screen.index()]
  }

  /// A load starts: the page says so, and only this load's result will count.
  pub fn loading(&mut self, screen: Screen) -> u64 {
    self.seq += 1;
    let seq = self.seq;
    let page = self.page_mut(screen);
    page.body = Body::Loading;
    page.scroll = 0;
    page.seq = seq;
    seq
  }

  /// A load's result: the command's lines and --json, or its error.
  pub fn loaded(
    &mut self,
    screen: Screen,
    seq: u64,
    job: &Job,
    result: Result<(Vec<String>, Value), String>,
  ) -> Vec<Effect> {
    if self.page(screen).seq != seq {
      return Vec::new();
    }
    match job {
      // small acts: a note, then the screen again (a new network, when that was the key set)
      Job::Deny(_) | Job::Faucet | Job::Coin(_) | Job::ConfigSet { .. } => {
        self.note = Some(match &result {
          Ok((lines, _)) => lines.first().cloned().unwrap_or_else(|| "Done.".into()),
          Err(message) => message.clone(),
        });
        if let (
          Job::ConfigSet {
            key,
            value: Some(network),
          },
          Ok(_),
        ) = (job, &result)
          && key == "network"
        {
          return vec![Effect::Switch(network.clone())];
        }
        let again = match job {
          Job::Deny(_) => Job::Approvals,
          Job::ConfigSet { .. } => Job::Config,
          _ => Job::Wallet,
        };
        return vec![Effect::Load(screen, again)];
      }
      Job::Home => {
        if let Ok((_, json)) = &result {
          self.has_wallet = json["wallet"].as_bool().unwrap_or(true);
        }
      }
      _ => {}
    }
    let page = self.page_mut(screen);
    // the wallet's own sites or rings: r lists them again, and l on Webrings goes back to every ring
    page.mine = matches!(job, Job::OwnSites | Job::OwnRings);
    match job {
      Job::OwnSites => {
        page.of = None;
        page.more = None;
      }
      // r looks it up again
      Job::Name(name) | Job::SiteLog(name) => {
        page.of = Some(name.clone());
        page.more = None;
      }
      // r lists them again; ] goes on after the last one shown, when the mirror has older ones
      Job::Names { .. } => {
        page.of = None;
        page.more = result
          .as_ref()
          .ok()
          .and_then(|(_, json)| json["before"].as_str().map(str::to_string));
      }
      // r opens it again; no site's versions are shown, so there is nothing to restore
      Job::Open(place) => {
        page.of = None;
        page.more = Some(place.clone());
      }
      // what init wrote and what to do next is the page; no site is shown
      Job::SiteInit(_) => page.of = None,
      Job::Files { of, .. } => {
        page.of = Some(of.clone());
        page.more = result
          .as_ref()
          .ok()
          .and_then(|(_, json)| json["before"].as_str().map(str::to_string));
      }
      Job::FileKinds => {
        page.of = None;
        page.more = None;
      }
      // the next page starts after the last entry shown, when the mirror says there are older ones
      Job::Guestbook { site, .. } => {
        page.of = Some(site.clone());
        page.more = result.as_ref().ok().and_then(|(_, json)| {
          if json["more"].as_bool() != Some(true) {
            return None;
          }
          json["entries"].as_array()?.last()?["id"]
            .as_str()
            .map(str::to_string)
        });
      }
      _ => {}
    }
    page.body = match result {
      Ok((lines, _)) => Body::Ready(lines),
      Err(message) => Body::Failed(message),
    };
    Vec::new()
  }

  /// What the screen shows again on r: Files keeps its kind.
  fn again(&self) -> Option<Job> {
    let screen = self.screen();
    let page = self.page(screen);
    match screen {
      Screen::Files => Some(match &page.of {
        Some(of) => Job::Files {
          of: of.clone(),
          before: None,
        },
        None => Job::FileKinds,
      }),
      Screen::Names => match (&page.of, &page.body) {
        (Some(name), _) => Some(Job::Name(name.clone())),
        (None, Body::Hint(_)) => None,
        (None, _) => Some(Job::Names { before: None }),
      },
      Screen::Sites => match (&page.of, &page.more) {
        (Some(site), _) => Some(Job::SiteLog(site.clone())),
        (None, Some(place)) => Some(Job::Open(place.clone())),
        _ if page.mine => Some(Job::OwnSites),
        _ => None,
      },
      Screen::Webrings if page.mine => Some(Job::OwnRings),
      Screen::Guestbooks => page
        .of
        .clone()
        .map(|site| Job::Guestbook { site, before: None }),
      _ => screen.first(),
    }
  }

  /// Where the next page of names starts, while a page of them is shown and the mirror has older ones.
  fn names_more(&self) -> Option<String> {
    let page = self.page(Screen::Names);
    match (&page.body, &page.of) {
      (Body::Ready(_), None) => page.more.clone(),
      _ => None,
    }
  }

  /// The site whose guestbook is shown, to sign it without typing it again.
  fn guestbook_shown(&self) -> Option<String> {
    let page = self.page(Screen::Guestbooks);
    match page.body {
      Body::Ready(_) => page.of.clone(),
      _ => None,
    }
  }

  /// Another network for the rest of the session (the loop checked it): every page starts over on the same screen,
  /// and a load still on its way from the old network is dropped (the count of loads goes on).
  pub fn switched(&mut self, network: &str) -> Vec<Effect> {
    self.network = network.to_string();
    self.pages = SCREENS.iter().map(|s| Page::new(*s)).collect();
    self.input = None;
    self.has_wallet = true;
    self.note = Some(format!("Now on {network} for this session"));
    let mut effects = vec![Effect::Load(Screen::Home, Job::Home)];
    if let Some(job) = self
      .screen()
      .first()
      .filter(|_| self.screen() != Screen::Home)
    {
      effects.push(Effect::Load(self.screen(), job));
    }
    effects
  }

  /// The site whose versions Sites shows; none while it loads or when it failed, so there is nothing to restore.
  fn site_shown(&self) -> Option<String> {
    let page = self.page(Screen::Sites);
    match page.body {
      Body::Ready(_) => page.of.clone(),
      _ => None,
    }
  }

  /// The page can't scroll past its end (`most`, from the terminal's size), so Up answers at once.
  pub fn fit(&mut self, most: u16) {
    let screen = self.screen();
    let page = self.page_mut(screen);
    page.scroll = page.scroll.min(most);
  }

  fn go_to(&mut self, at: usize) -> Vec<Effect> {
    self.at = at;
    let screen = self.screen();
    match (&self.page(screen).body, screen.first()) {
      (Body::Hint(_), Some(job)) => vec![Effect::Load(screen, job)],
      _ => Vec::new(),
    }
  }

  fn ask(&mut self, ask: Ask) -> Vec<Effect> {
    self.input = Some(Input {
      ask,
      text: String::new(),
    });
    Vec::new()
  }

  /// After a command had the terminal: the screen and Home again, as either may have changed.
  pub fn after_handoff(&mut self) -> Vec<Effect> {
    let mut effects = vec![Effect::Load(Screen::Home, Job::Home)];
    if let Some(job) = self.again().filter(|_| self.screen() != Screen::Home) {
      effects.push(Effect::Load(self.screen(), job));
    }
    effects
  }

  pub fn key(&mut self, key: KeyEvent) -> Vec<Effect> {
    if key.modifiers.contains(KeyModifiers::CONTROL) && key.code == KeyCode::Char('c') {
      self.quit = true;
      return vec![Effect::Quit];
    }
    if self.input.is_some() {
      return self.typing(key);
    }
    if self.help {
      self.help = false;
      return Vec::new();
    }
    self.note = None;
    let screen = self.screen();
    match key.code {
      KeyCode::Char('q') => {
        self.quit = true;
        return vec![Effect::Quit];
      }
      KeyCode::Char('?') => self.help = true,
      KeyCode::Tab | KeyCode::BackTab => self.on_page = !self.on_page,
      KeyCode::Enter | KeyCode::Right if !self.on_page => self.on_page = true,
      KeyCode::Esc | KeyCode::Left if self.on_page => self.on_page = false,
      KeyCode::Up | KeyCode::Char('k') if !self.on_page => {
        return self.go_to((self.at + SCREENS.len() - 1) % SCREENS.len());
      }
      KeyCode::Down | KeyCode::Char('j') if !self.on_page => {
        return self.go_to((self.at + 1) % SCREENS.len());
      }
      KeyCode::Up | KeyCode::Char('k') => self.scroll(-1),
      KeyCode::Down | KeyCode::Char('j') => self.scroll(1),
      KeyCode::PageUp => self.scroll(-10),
      KeyCode::PageDown | KeyCode::Char(' ') => self.scroll(10),
      KeyCode::Char('r') => {
        if let Some(job) = self.again() {
          return vec![Effect::Load(screen, job)];
        }
      }
      KeyCode::Char(c) => return self.screen_key(screen, c),
      _ => {}
    }
    Vec::new()
  }

  fn scroll(&mut self, by: i32) {
    let screen = self.screen();
    let page = self.page_mut(screen);
    page.scroll = (page.scroll as i32 + by).max(0) as u16;
  }

  fn screen_key(&mut self, screen: Screen, c: char) -> Vec<Effect> {
    match (screen, c) {
      (Screen::Home, 'c') if !self.has_wallet => vec![Effect::Hand(Handoff::Create)],
      (Screen::Home, 'i') if !self.has_wallet => vec![Effect::Hand(Handoff::Import)],
      (Screen::Names, '/') => self.ask(Ask::Name),
      (Screen::Names, 'n') => self.ask(Ask::Register),
      (Screen::Names, 'l') => vec![Effect::Load(screen, Job::Names { before: None })],
      (Screen::Names, ']') => match self.names_more() {
        Some(before) => vec![Effect::Load(
          screen,
          Job::Names {
            before: Some(before),
          },
        )],
        None => Vec::new(),
      },
      (Screen::Files, '/') => self.ask(Ask::Kind),
      (Screen::Files, ']') => match (&self.page(screen).of, &self.page(screen).more) {
        (Some(of), Some(more)) => vec![Effect::Load(
          screen,
          Job::Files {
            of: of.clone(),
            before: Some(more.clone()),
          },
        )],
        _ => Vec::new(),
      },
      (Screen::Files, '[') => vec![Effect::Load(screen, Job::FileKinds)],
      (Screen::Files, 'n') => self.ask(Ask::Inscribe),
      (Screen::Files, 'o') => self.ask(Ask::Options),
      (Screen::Sites, 'l') => vec![Effect::Load(screen, Job::OwnSites)],
      (Screen::Sites, '/') => self.ask(Ask::Site),
      (Screen::Sites, 'o') => self.ask(Ask::Open),
      (Screen::Sites, 'i') => self.ask(Ask::Init),
      (Screen::Sites, 'p') => self.ask(Ask::PublishDir),
      (Screen::Sites, 'v') => match self.site_shown() {
        Some(site) => self.ask(Ask::Restore { site }),
        None => Vec::new(),
      },
      (Screen::Guestbooks, '/') => self.ask(Ask::Guestbook),
      (Screen::Guestbooks, 's') => match self.guestbook_shown() {
        Some(site) => self.ask(Ask::SignMessage { site }),
        None => self.ask(Ask::SignSite),
      },
      (Screen::Guestbooks, 'h') => match self.guestbook_shown() {
        Some(site) => self.ask(Ask::Rules { site }),
        None => self.ask(Ask::RulesSite),
      },
      (Screen::Guestbooks, ']') => match (&self.page(screen).of, &self.page(screen).more) {
        (Some(site), Some(more)) => vec![Effect::Load(
          screen,
          Job::Guestbook {
            site: site.clone(),
            before: Some(more.clone()),
          },
        )],
        _ => Vec::new(),
      },
      (Screen::Webrings, 'l') => match self.page(screen).mine {
        true => vec![Effect::Load(screen, Job::Rings)],
        false => vec![Effect::Load(screen, Job::OwnRings)],
      },
      (Screen::Webrings, 'c') => self.ask(Ask::RingTitle),
      (Screen::Webrings, 'u') => self.ask(Ask::RingUpdate),
      (Screen::Webrings, 'a') => self.ask(Ask::RingJoin),
      (Screen::Webrings, 'd') => self.ask(Ask::RingLeave),
      (Screen::Webrings, 'e') => self.ask(Ask::RingKeep),
      (Screen::Runes, 'm') => self.ask(Ask::RuneMint),
      (Screen::Runes, 's') => self.ask(Ask::RuneSend),
      (Screen::Runes, 'e') => self.ask(Ask::EtchRune),
      (Screen::Runes | Screen::Activity, 'x') => self.ask(Ask::Abandon),
      (Screen::Activity, 'a') => vec![Effect::Load(screen, Job::Advance)],
      (Screen::Ltc20, 'd') => self.ask(Ask::DeployTick),
      (Screen::Ltc20, 'm') => self.ask(Ask::MintTick),
      (Screen::Ltc20, 't') => self.ask(Ask::TransferTick),
      (Screen::Ltc20, 's') => self.ask(Ask::Ltc20Send),
      (Screen::Approvals, 'a') => self.ask(Ask::Approve),
      (Screen::Approvals, 'd') => self.ask(Ask::Deny),
      (Screen::Wallet, 's') => self.ask(Ask::SendTo),
      (Screen::Wallet, 'b') => vec![Effect::Hand(Handoff::Backup)],
      (Screen::Wallet, 'f') if self.playground() => vec![Effect::Load(screen, Job::Faucet)],
      (Screen::Wallet, 'c') => self.ask(Ask::Coin),
      (Screen::Settings, 's') => self.ask(Ask::ConfigKey),
      (Screen::Settings, 'n') => self.ask(Ask::Network),
      _ => Vec::new(),
    }
  }

  fn typing(&mut self, key: KeyEvent) -> Vec<Effect> {
    let input = self.input.as_mut().expect("typing has an input");
    match key.code {
      KeyCode::Esc => self.input = None,
      KeyCode::Backspace => {
        input.text.pop();
      }
      KeyCode::Char(c) if !c.is_control() => input.text.push(c),
      KeyCode::Enter => {
        let Input { ask, text } = self.input.take().expect("typing has an input");
        let text = text.trim().to_string();
        let screen = self.screen();
        // what may be left out says so in its prompt; anything else empty cancels
        if text.is_empty() && !ask.optional() {
          return Vec::new();
        }
        let given = (!text.is_empty()).then(|| text.clone());
        return match ask {
          Ask::Name => vec![Effect::Load(screen, Job::Name(text))],
          Ask::Register => vec![Effect::Hand(Handoff::Register(text))],
          Ask::Kind => vec![Effect::Load(
            screen,
            Job::Files {
              of: text,
              before: None,
            },
          )],
          Ask::SendTo => self.ask(Ask::SendAmount { to: text }),
          Ask::SendAmount { to } => vec![Effect::Hand(Handoff::Send { to, amount: text })],
          Ask::Approve => vec![Effect::Hand(Handoff::Approve(text))],
          Ask::Deny => vec![Effect::Load(screen, Job::Deny(text))],
          Ask::Site => vec![Effect::Load(screen, Job::SiteLog(text))],
          Ask::Open => vec![Effect::Load(screen, Job::Open(text))],
          Ask::Init => vec![Effect::Load(screen, Job::SiteInit(text))],
          Ask::PublishDir => self.ask(Ask::PublishMessage { dir: text }),
          Ask::PublishMessage { dir } => self.ask(Ask::PublishAliases(Publishing {
            dir,
            message: given,
            ..Publishing::default()
          })),
          Ask::PublishAliases(publishing) => {
            let aliases = words(&text);
            if let Some(bad) = aliases.iter().find(|alias| !alias.contains('=')) {
              self.note = Some(format!(
                "\"{bad}\" isn't an alias: ALIAS=PATH, a second path for one of the folder's files"
              ));
              return Vec::new();
            }
            let publishing = Publishing {
              aliases,
              ..publishing
            };
            // a new site's root says who made it, for good; a folder published before has its root already
            match published(&publishing.dir) {
              true => vec![Effect::Hand(Handoff::Publish(publishing))],
              false => self.ask(Ask::PublishCreator(publishing)),
            }
          }
          Ask::PublishCreator(publishing) => self.ask(Ask::PublishCreated(Publishing {
            creator: given,
            ..publishing
          })),
          Ask::PublishCreated(publishing) => self.ask(Ask::PublishSource(Publishing {
            created: given,
            ..publishing
          })),
          Ask::PublishSource(publishing) => self.ask(Ask::PublishRights(Publishing {
            source: given,
            ..publishing
          })),
          Ask::PublishRights(publishing) => vec![Effect::Hand(Handoff::Publish(Publishing {
            rights: given,
            ..publishing
          }))],
          Ask::Restore { site } => match text.trim_start_matches('v').parse::<u64>() {
            Ok(version) => vec![Effect::Hand(Handoff::Restore { site, version })],
            Err(_) => {
              self.note = Some(format!(
                "\"{text}\" isn't a version: a number from the list, like 2"
              ));
              Vec::new()
            }
          },
          Ask::Inscribe => vec![Effect::Hand(Handoff::Inscribe(text))],
          Ask::Options => self.ask(Ask::OptionsType(Inscribing {
            file: text,
            ..Inscribing::default()
          })),
          Ask::OptionsType(inscribing) => self.ask(Ask::OptionsCompress(Inscribing {
            content_type: given,
            ..inscribing
          })),
          Ask::OptionsCompress(inscribing) => match given.as_deref() {
            None | Some("br" | "gzip") => self.ask(Ask::OptionsParents(Inscribing {
              compress: given,
              ..inscribing
            })),
            Some(other) => {
              self.note = Some(format!(
                "\"{other}\" isn't a compression: br or gzip, or Enter for none"
              ));
              Vec::new()
            }
          },
          Ask::OptionsParents(inscribing) => self.ask(Ask::OptionsMetadata(Inscribing {
            parents: words(&text),
            ..inscribing
          })),
          Ask::OptionsMetadata(inscribing) => {
            vec![Effect::Hand(Handoff::InscribeWith(Inscribing {
              metadata: given,
              ..inscribing
            }))]
          }
          Ask::Guestbook => vec![Effect::Load(
            screen,
            Job::Guestbook {
              site: text,
              before: None,
            },
          )],
          Ask::SignSite => self.ask(Ask::SignMessage { site: text }),
          Ask::SignMessage { site } => self.ask(Ask::SignFrom {
            site,
            message: text,
          }),
          Ask::SignFrom { site, message } => vec![Effect::Hand(Handoff::Sign {
            site,
            message,
            from: given,
          })],
          Ask::RulesSite => self.ask(Ask::Rules { site: text }),
          Ask::Rules { site } => {
            let mut said = words(&text).into_iter();
            match (said.next().as_deref(), said.collect::<Vec<_>>()) {
              (Some(act @ ("hide" | "unhide")), entries) if !entries.is_empty() => {
                vec![Effect::Hand(Handoff::GuestbookHide {
                  site,
                  entries,
                  hide: act == "hide",
                })]
              }
              (Some("signers"), who) if matches!(who.as_slice(), [one] if ["anyone", "names", "nobody"].contains(&one.as_str())) =>
              {
                vec![Effect::Hand(Handoff::GuestbookSigners {
                  site,
                  signers: who[0].clone(),
                })]
              }
              _ => {
                self.note = Some(format!(
                  "\"{text}\": hide or unhide, then sign ids or names; or signers, then anyone, names or nobody"
                ));
                Vec::new()
              }
            }
          }
          Ask::RingTitle => self.ask(Ask::RingMembers { title: text }),
          Ask::RingMembers { title } => vec![Effect::Hand(Handoff::RingCreate {
            title,
            members: words(&text),
          })],
          Ask::RingUpdate => self.ask(Ask::RingUpdateTitle { ring: text }),
          Ask::RingUpdateTitle { ring } => self.ask(Ask::RingUpdateMembers { ring, title: text }),
          Ask::RingUpdateMembers { ring, title } => vec![Effect::Hand(Handoff::RingUpdate {
            ring,
            title,
            members: words(&text),
          })],
          Ask::RingJoin => self.ask(Ask::RingJoinSite { ring: text }),
          Ask::RingJoinSite { ring } => vec![Effect::Hand(Handoff::RingJoin { ring, site: given })],
          Ask::RingLeave => self.ask(Ask::RingLeaveSite { ring: text }),
          Ask::RingLeaveSite { ring } => {
            vec![Effect::Hand(Handoff::RingLeave { ring, site: given })]
          }
          Ask::RingKeep => vec![Effect::Hand(Handoff::RingKeep {
            rings: words(&text),
          })],
          Ask::RuneMint => self.ask(Ask::RuneMintTimes { rune: text }),
          Ask::RuneMintTimes { rune } => match times(&text, ni_core::runes::MOST_MINTS as usize) {
            Some(times) => vec![Effect::Hand(Handoff::RuneMint {
              rune,
              times: times as u32,
            })],
            None => {
              self.note = Some(format!(
                "\"{text}\" isn't how many times: 1 to {}, or Enter for once",
                ni_core::runes::MOST_MINTS
              ));
              self.ask(Ask::RuneMintTimes { rune })
            }
          },
          Ask::RuneSend => self.ask(Ask::RuneAmount { rune: text }),
          Ask::RuneAmount { rune } => self.ask(Ask::RuneTo { rune, amount: text }),
          Ask::RuneTo { rune, amount } => self.ask(Ask::RuneMore {
            rune,
            first: (text, amount),
          }),
          Ask::RuneMore { rune, first } => {
            let more = words(&text)
              .iter()
              .map(|word| match word.rsplit_once(':') {
                Some((to, amount)) if !to.is_empty() && !amount.is_empty() => {
                  Ok((to.to_string(), amount.to_string()))
                }
                _ => Err(word.clone()),
              })
              .collect::<Result<Vec<_>, _>>();
            match more {
              Ok(more) => vec![Effect::Hand(Handoff::RuneSend {
                rune,
                recipients: std::iter::once(first).chain(more).collect(),
              })],
              Err(bad) => {
                self.note = Some(format!(
                  "\"{bad}\" isn't a recipient: ADDRESS:AMOUNT, like ltc1p…:12.5"
                ));
                Vec::new()
              }
            }
          }
          Ask::EtchRune => self.ask(Ask::EtchSymbol(Etching {
            rune: text,
            ..Etching::default()
          })),
          Ask::EtchSymbol(etching) => {
            let mut chars = text.chars();
            match (chars.next(), chars.next()) {
              (symbol, None) => self.ask(Ask::EtchDivisibility(Etching { symbol, ..etching })),
              _ => {
                self.note = Some(format!("\"{text}\" isn't one character"));
                Vec::new()
              }
            }
          }
          Ask::EtchDivisibility(etching) => match given.as_deref().map(str::parse::<u8>) {
            None => self.ask(Ask::EtchPremine(etching)),
            Some(Ok(divisibility)) if divisibility <= 38 => self.ask(Ask::EtchPremine(Etching {
              divisibility,
              ..etching
            })),
            Some(_) => {
              self.note = Some(format!(
                "\"{text}\" isn't a number of decimals: 0 to 38, or Enter for 0"
              ));
              Vec::new()
            }
          },
          Ask::EtchPremine(etching) => self.ask(Ask::EtchMint(Etching {
            premine: given,
            ..etching
          })),
          Ask::EtchMint(etching) => {
            let terms = words(&text);
            match terms.as_slice() {
              [] => self.ask(Ask::EtchTurbo(etching)),
              [amount, cap] if cap.parse::<u128>().is_ok_and(|cap| cap > 0) => {
                self.ask(Ask::EtchWindow(Etching {
                  mint: Some((amount.clone(), cap.parse().expect("checked"))),
                  ..etching
                }))
              }
              _ => {
                self.note = Some(format!(
                  "\"{text}\" isn't an open mint: each mint's amount, then how many, like 10 1000"
                ));
                Vec::new()
              }
            }
          }
          Ask::EtchWindow(etching) => {
            let ends = words(&text);
            let read = ends
              .iter()
              .map(|end| Opens::read(end))
              .collect::<Result<Vec<_>, _>>();
            match read.as_deref() {
              Ok([]) => self.ask(Ask::EtchTurbo(etching)),
              Ok([start]) => self.ask(Ask::EtchTurbo(Etching {
                start: *start,
                ..etching
              })),
              Ok([start, end]) => self.ask(Ask::EtchTurbo(Etching {
                start: *start,
                end: *end,
                ..etching
              })),
              _ => {
                self.note = Some(format!(
                  "\"{text}\" isn't when a mint is open: from and to, each a block or +N blocks after the \
                   etching (- for none), like 120000 +1000"
                ));
                Vec::new()
              }
            }
          }
          Ask::EtchTurbo(etching) => match text.to_lowercase().as_str() {
            "" | "n" | "no" => self.ask(Ask::EtchFile(etching)),
            "y" | "yes" => self.ask(Ask::EtchFile(Etching {
              turbo: true,
              ..etching
            })),
            _ => {
              self.note = Some(format!("\"{text}\": y for turbo, or Enter for no"));
              Vec::new()
            }
          },
          Ask::EtchFile(etching) => self.ask(Ask::EtchParents(Etching {
            file: given,
            ..etching
          })),
          Ask::EtchParents(etching) => vec![Effect::Hand(Handoff::Etch(Etching {
            parents: words(&text),
            ..etching
          }))],
          Ask::Abandon => vec![Effect::Hand(Handoff::Abandon(text))],
          Ask::DeployTick => self.ask(Ask::DeployMax { tick: text }),
          Ask::DeployMax { tick } => self.ask(Ask::DeployLim { tick, max: text }),
          Ask::DeployLim { tick, max } => self.ask(Ask::DeployDec {
            tick,
            max,
            lim: given,
          }),
          Ask::DeployDec { tick, max, lim } => match given.as_deref().map(str::parse::<u8>) {
            None => vec![Effect::Hand(Handoff::Deploy {
              tick,
              max,
              lim,
              dec: None,
            })],
            Some(Ok(dec)) if dec <= 18 => vec![Effect::Hand(Handoff::Deploy {
              tick,
              max,
              lim,
              dec: Some(dec),
            })],
            Some(_) => {
              self.note = Some(format!(
                "\"{text}\" isn't a number of decimals: 0 to 18, or Enter for 18"
              ));
              Vec::new()
            }
          },
          Ask::MintTick => self.ask(Ask::MintAmount { tick: text }),
          Ask::MintAmount { tick } => self.ask(Ask::MintTimes { tick, amount: text }),
          Ask::MintTimes { tick, amount } => match times(&text, ni_core::ltc20::MOST_MINTS) {
            Some(times) => vec![Effect::Hand(Handoff::Ltc20Mint {
              tick,
              amount,
              times,
            })],
            None => {
              self.note = Some(format!(
                "\"{text}\" isn't how many times: 1 to {}, or Enter for once",
                ni_core::ltc20::MOST_MINTS
              ));
              self.ask(Ask::MintTimes { tick, amount })
            }
          },
          Ask::TransferTick => self.ask(Ask::TransferAmount { tick: text }),
          Ask::TransferAmount { tick } => vec![Effect::Hand(Handoff::Ltc20Transfer {
            tick,
            amounts: words(&text),
          })],
          Ask::Ltc20Send => self.ask(Ask::Ltc20To { inscription: text }),
          Ask::Ltc20To { inscription } => vec![Effect::Hand(Handoff::Ltc20Send {
            inscription,
            to: text,
          })],
          Ask::Coin => vec![Effect::Load(screen, Job::Coin(text))],
          Ask::ConfigKey => self.ask(Ask::ConfigValue { key: text }),
          Ask::ConfigValue { key } => {
            vec![Effect::Load(screen, Job::ConfigSet { key, value: given })]
          }
          Ask::Network => vec![Effect::Switch(text)],
        };
      }
      _ => {}
    }
    Vec::new()
  }

  /// The keys the foot of the screen offers here.
  pub fn keys(&self) -> Vec<(&'static str, &'static str)> {
    let mut keys = match self.screen() {
      Screen::Home if !self.has_wallet => vec![("c", "create a wallet"), ("i", "import one")],
      Screen::Names => {
        let mut keys = vec![("l", "list"), ("/", "look up"), ("n", "register")];
        if self.names_more().is_some() {
          keys.push(("]", "older"));
        }
        keys
      }
      Screen::Files => {
        let page = self.page(Screen::Files);
        let mut keys = vec![("/", "kind")];
        if page.more.is_some() {
          keys.push(("]", "next page"));
        }
        if page.of.is_some() {
          keys.push(("[", "kinds"));
        }
        keys.extend([("n", "inscribe"), ("o", "options")]);
        keys
      }
      Screen::Sites => {
        let mut keys = vec![
          ("l", "yours"),
          ("/", "show"),
          ("o", "open"),
          ("i", "new"),
          ("p", "publish"),
        ];
        if self.site_shown().is_some() {
          keys.push(("v", "restore"));
        }
        keys
      }
      Screen::Guestbooks => {
        let mut keys = vec![("/", "show"), ("s", "sign"), ("h", "rules")];
        if self.page(Screen::Guestbooks).more.is_some() {
          keys.push(("]", "older"));
        }
        keys
      }
      Screen::Webrings => vec![
        match self.page(Screen::Webrings).mine {
          true => ("l", "every ring"),
          false => ("l", "yours"),
        },
        ("c", "create"),
        ("u", "update"),
        ("a", "join"),
        ("d", "leave"),
        ("e", "keep"),
      ],
      Screen::Runes => vec![
        ("m", "mint"),
        ("s", "send"),
        ("e", "etch"),
        ("x", "give up"),
      ],
      Screen::Activity => vec![("a", "advance"), ("x", "give up")],
      Screen::Ltc20 => vec![
        ("d", "deploy"),
        ("m", "mint"),
        ("t", "transfer"),
        ("s", "send"),
      ],
      Screen::Approvals => vec![("a", "approve"), ("d", "deny")],
      Screen::Wallet => {
        let mut keys = vec![("s", "send"), ("b", "backup")];
        if self.playground() {
          keys.push(("f", "play coins"));
        }
        keys.push(("c", "coin control"));
        keys
      }
      Screen::Settings => vec![("s", "set a key"), ("n", "network")],
      _ => Vec::new(),
    };
    keys.extend([
      ("r", "refresh"),
      ("tab", "page"),
      ("?", "keys"),
      ("q", "quit"),
    ]);
    keys
  }
}

/// Whether a folder was published before (its .ni.json says which site it is): its next version, not a new site.
fn published(dir: &str) -> bool {
  super::jobs::path(dir).join(".ni.json").is_file()
}

/// Names, ids or coins typed with spaces or commas between them.
/// How many times a mint is asked for: Enter is once, else a whole number from 1 to `most`.
fn times(text: &str, most: usize) -> Option<usize> {
  match text.trim() {
    "" => Some(1),
    text => text.parse().ok().filter(|n| (1..=most).contains(n)),
  }
}

fn words(text: &str) -> Vec<String> {
  text
    .split([' ', ','])
    .filter(|word| !word.is_empty())
    .map(str::to_string)
    .collect()
}

#[cfg(test)]
mod tests {
  use {super::*, ratatui::crossterm::event::KeyEvent, serde_json::json};

  fn press(app: &mut App, code: KeyCode) -> Vec<Effect> {
    app.key(KeyEvent::from(code))
  }

  fn typed(app: &mut App, text: &str) -> Vec<Effect> {
    for c in text.chars() {
      press(app, KeyCode::Char(c));
    }
    press(app, KeyCode::Enter)
  }

  #[test]
  fn opens_on_home_and_loads_a_screen_the_first_time_it_is_shown() {
    let (mut app, effects) = App::new("playground");
    assert_eq!(effects, vec![Effect::Load(Screen::Home, Job::Home)]);
    assert_eq!(press(&mut app, KeyCode::Down), Vec::new()); // Names waits for a name
    assert_eq!(
      press(&mut app, KeyCode::Down),
      vec![Effect::Load(Screen::Files, Job::FileKinds)]
    );
    let seq = app.loading(Screen::Files);
    app.loaded(
      Screen::Files,
      seq,
      &Job::FileKinds,
      Ok((vec!["image 3".into()], json!({}))),
    );
    press(&mut app, KeyCode::Up);
    assert_eq!(press(&mut app, KeyCode::Down), Vec::new()); // shown already
  }

  #[test]
  fn names_are_listed_page_by_page_and_a_page_is_opened_as_text() {
    let (mut app, _) = App::new("playground");
    press(&mut app, KeyCode::Down);
    // nothing shown yet: r has nothing to do again, and there is no next page
    assert_eq!(press(&mut app, KeyCode::Char('r')), Vec::new());
    assert_eq!(press(&mut app, KeyCode::Char(']')), Vec::new());
    let first = Job::Names { before: None };
    assert_eq!(
      press(&mut app, KeyCode::Char('l')),
      vec![Effect::Load(Screen::Names, first.clone())]
    );
    let seq = app.loading(Screen::Names);
    app.loaded(
      Screen::Names,
      seq,
      &first,
      Ok((
        vec!["moon.ltc".into()],
        json!({ "more": true, "before": "abci0" }),
      )),
    );
    assert!(app.keys().contains(&("]", "older")));
    let next = Job::Names {
      before: Some("abci0".into()),
    };
    assert_eq!(
      press(&mut app, KeyCode::Char(']')),
      vec![Effect::Load(Screen::Names, next.clone())]
    );
    let seq = app.loading(Screen::Names);
    app.loaded(
      Screen::Names,
      seq,
      &next,
      Ok((
        vec!["sun.ltc".into()],
        json!({ "more": false, "before": null }),
      )),
    );
    assert!(!app.keys().contains(&("]", "older")));
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Names, first)]
    );

    // Sites: o opens a page as text, r opens it again, and v (restore) needs a site's versions
    app.at = Screen::Sites.index();
    press(&mut app, KeyCode::Char('o'));
    let open = Job::Open("moon.ltc/about.html".into());
    assert_eq!(
      typed(&mut app, "moon.ltc/about.html"),
      vec![Effect::Load(Screen::Sites, open.clone())]
    );
    let seq = app.loading(Screen::Sites);
    app.loaded(
      Screen::Sites,
      seq,
      &open,
      Ok((vec!["About".into()], json!({}))),
    );
    assert!(!app.keys().contains(&("v", "restore")));
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Sites, open)]
    );
  }

  #[test]
  fn a_name_is_looked_up_and_a_registration_is_handed_to_the_command() {
    let (mut app, _) = App::new("playground");
    press(&mut app, KeyCode::Down);
    press(&mut app, KeyCode::Char('/'));
    assert_eq!(
      typed(&mut app, "moon.ltc"),
      vec![Effect::Load(Screen::Names, Job::Name("moon.ltc".into()))]
    );
    press(&mut app, KeyCode::Char('n'));
    assert_eq!(
      typed(&mut app, "sun.ltc"),
      vec![Effect::Hand(Handoff::Register("sun.ltc".into()))]
    );
    press(&mut app, KeyCode::Char('n'));
    press(&mut app, KeyCode::Esc);
    assert!(app.input.is_none());
    // r looks the last name up again
    let job = Job::Name("moon.ltc".into());
    let seq = app.loading(Screen::Names);
    app.loaded(
      Screen::Names,
      seq,
      &job,
      Ok((vec!["moon.ltc is not registered".into()], json!({}))),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Names, job)]
    );
  }

  #[test]
  fn sending_asks_where_and_how_much_then_hands_over() {
    let (mut app, _) = App::new("mainnet");
    app.at = Screen::Wallet.index();
    press(&mut app, KeyCode::Char('s'));
    assert!(typed(&mut app, "ltc1qexample").is_empty());
    assert_eq!(
      typed(&mut app, "0.01"),
      vec![Effect::Hand(Handoff::Send {
        to: "ltc1qexample".into(),
        amount: "0.01".into()
      })]
    );
    // play coins only on the playground
    assert!(press(&mut app, KeyCode::Char('f')).is_empty());
  }

  #[test]
  fn a_wallet_is_made_only_when_there_is_none() {
    let (mut app, _) = App::new("playground");
    assert!(press(&mut app, KeyCode::Char('c')).is_empty());
    let seq = app.loading(Screen::Home);
    app.loaded(
      Screen::Home,
      seq,
      &Job::Home,
      Ok((vec![], json!({ "wallet": false }))),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('c')),
      vec![Effect::Hand(Handoff::Create)]
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('i')),
      vec![Effect::Hand(Handoff::Import)]
    );
  }

  #[test]
  fn files_page_on_and_an_older_load_is_dropped() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Files.index();
    press(&mut app, KeyCode::Char('/'));
    let job = Job::Files {
      of: "image".into(),
      before: None,
    };
    assert_eq!(
      typed(&mut app, "image"),
      vec![Effect::Load(Screen::Files, job.clone())]
    );
    let old = app.loading(Screen::Files);
    let new = app.loading(Screen::Files);
    app.loaded(
      Screen::Files,
      old,
      &job,
      Ok((vec!["old".into()], json!({}))),
    );
    assert_eq!(app.page(Screen::Files).body, Body::Loading);
    app.loaded(
      Screen::Files,
      new,
      &job,
      Ok((vec!["a".into()], json!({ "before": "aai0" }))),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char(']')),
      vec![Effect::Load(
        Screen::Files,
        Job::Files {
          of: "image".into(),
          before: Some("aai0".into())
        }
      )]
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('[')),
      vec![Effect::Load(Screen::Files, Job::FileKinds)]
    );
  }

  #[test]
  fn denying_notes_it_and_shows_the_requests_again() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Approvals.index();
    press(&mut app, KeyCode::Char('d'));
    let effects = typed(&mut app, "r1");
    assert_eq!(
      effects,
      vec![Effect::Load(Screen::Approvals, Job::Deny("r1".into()))]
    );
    let seq = app.loading(Screen::Approvals);
    let again = app.loaded(
      Screen::Approvals,
      seq,
      &Job::Deny("r1".into()),
      Ok((vec!["Denied r1".into()], json!({}))),
    );
    assert_eq!(again, vec![Effect::Load(Screen::Approvals, Job::Approvals)]);
    assert_eq!(app.note.as_deref(), Some("Denied r1"));
  }

  #[test]
  fn sites_show_start_and_publish_with_or_without_a_message() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Sites.index();
    // nothing to restore until a site is shown
    assert!(press(&mut app, KeyCode::Char('v')).is_empty());
    assert!(app.input.is_none());
    press(&mut app, KeyCode::Char('i'));
    assert_eq!(
      typed(&mut app, "~/mysite"),
      vec![Effect::Load(
        Screen::Sites,
        Job::SiteInit("~/mysite".into())
      )]
    );
    // init's own lines are the page, not a note
    let seq = app.loading(Screen::Sites);
    let effects = app.loaded(
      Screen::Sites,
      seq,
      &Job::SiteInit("~/mysite".into()),
      Ok((
        vec!["Wrote 1 files".into(), "Edit them, then: …".into()],
        json!({}),
      )),
    );
    assert!(effects.is_empty());
    assert_eq!(
      app.page(Screen::Sites).body,
      Body::Ready(vec!["Wrote 1 files".into(), "Edit them, then: …".into()])
    );
    // a new site (no .ni.json in the folder): its message, aliases, then its credits, each left out with Enter
    press(&mut app, KeyCode::Char('p'));
    assert!(typed(&mut app, "~/noshi-no-such-site").is_empty());
    assert!(typed(&mut app, "").is_empty());
    assert!(typed(&mut app, "home=index.html").is_empty());
    assert_eq!(
      app.input.as_ref().map(|i| i.ask.prompt()),
      Some("A new site's credits, kept in its root: who made it (Enter: none)")
    );
    assert!(typed(&mut app, "Ada").is_empty());
    assert!(typed(&mut app, "1996").is_empty());
    assert!(typed(&mut app, "").is_empty());
    assert_eq!(
      typed(&mut app, "CC0"),
      vec![Effect::Hand(Handoff::Publish(Publishing {
        dir: "~/noshi-no-such-site".into(),
        aliases: vec!["home=index.html".into()],
        creator: Some("Ada".into()),
        created: Some("1996".into()),
        rights: Some("CC0".into()),
        ..Publishing::default()
      }))]
    );
    // an alias needs its path
    press(&mut app, KeyCode::Char('p'));
    typed(&mut app, "mysite");
    typed(&mut app, "");
    assert!(typed(&mut app, "home").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("ALIAS=PATH"));
    // a folder published before: its next version, so no credits are asked (its root has them)
    let folder = std::env::temp_dir().join(format!("noshi-published-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join(".ni.json"), "{}").unwrap();
    let dir = folder.to_string_lossy().into_owned();
    press(&mut app, KeyCode::Char('p'));
    typed(&mut app, &dir);
    typed(&mut app, "new links");
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::Publish(Publishing {
        dir: dir.clone(),
        message: Some("new links".into()),
        ..Publishing::default()
      }))]
    );
    std::fs::remove_dir_all(&folder).unwrap();
    // an empty folder cancels
    press(&mut app, KeyCode::Char('p'));
    assert!(typed(&mut app, "").is_empty());
    assert!(app.input.is_none());
  }

  #[test]
  fn a_shown_site_is_restored_by_its_version_number() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Sites.index();
    press(&mut app, KeyCode::Char('/'));
    let job = Job::SiteLog("moon.ltc".into());
    assert_eq!(
      typed(&mut app, "moon.ltc"),
      vec![Effect::Load(Screen::Sites, job.clone())]
    );
    let seq = app.loading(Screen::Sites);
    app.loaded(
      Screen::Sites,
      seq,
      &job,
      Ok((vec!["v1 …".into()], json!({}))),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Sites, job)]
    );
    assert!(app.keys().contains(&("v", "restore")));
    // a site that failed to show has nothing to restore
    let seq = app.loading(Screen::Sites);
    let bad = Job::SiteLog("nowhere".into());
    app.loaded(
      Screen::Sites,
      seq,
      &bad,
      Err("nowhere is not a site".into()),
    );
    assert!(!app.keys().contains(&("v", "restore")));
    assert!(press(&mut app, KeyCode::Char('v')).is_empty());
    let seq = app.loading(Screen::Sites);
    app.loaded(
      Screen::Sites,
      seq,
      &Job::SiteLog("moon.ltc".into()),
      Ok((vec!["v1 …".into()], json!({}))),
    );
    press(&mut app, KeyCode::Char('v'));
    assert!(typed(&mut app, "two").is_empty());
    assert!(
      app
        .note
        .as_deref()
        .unwrap_or("")
        .contains("isn't a version")
    );
    press(&mut app, KeyCode::Char('v'));
    assert_eq!(
      typed(&mut app, "v2"),
      vec![Effect::Hand(Handoff::Restore {
        site: "moon.ltc".into(),
        version: 2
      })]
    );
  }

  #[test]
  fn a_file_is_inscribed_from_files() {
    let (mut app, _) = App::new("mainnet");
    app.at = Screen::Files.index();
    press(&mut app, KeyCode::Char('n'));
    assert_eq!(
      typed(&mut app, "~/art.png"),
      vec![Effect::Hand(Handoff::Inscribe("~/art.png".into()))]
    );
  }

  #[test]
  fn a_guestbook_is_shown_paged_and_signed() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Guestbooks.index();
    // nothing shown: s asks whose guestbook first
    press(&mut app, KeyCode::Char('s'));
    assert_eq!(app.input.as_ref().map(|i| &i.ask), Some(&Ask::SignSite));
    assert!(typed(&mut app, "bob.ltc").is_empty());
    assert!(typed(&mut app, "Love the stars!").is_empty());
    // Enter alone signs anonymously
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::Sign {
        site: "bob.ltc".into(),
        message: "Love the stars!".into(),
        from: None
      })]
    );
    press(&mut app, KeyCode::Char('/'));
    let job = Job::Guestbook {
      site: "bob.ltc".into(),
      before: None,
    };
    assert_eq!(
      typed(&mut app, "bob.ltc"),
      vec![Effect::Load(Screen::Guestbooks, job.clone())]
    );
    let seq = app.loading(Screen::Guestbooks);
    app.loaded(
      Screen::Guestbooks,
      seq,
      &job,
      Ok((
        vec!["Guestbook  bob.ltc, 2 entries".into()],
        json!({ "more": true, "entries": [{ "id": "aai0" }, { "id": "bbi0" }] }),
      )),
    );
    assert!(app.keys().contains(&("]", "older")));
    assert_eq!(
      press(&mut app, KeyCode::Char(']')),
      vec![Effect::Load(
        Screen::Guestbooks,
        Job::Guestbook {
          site: "bob.ltc".into(),
          before: Some("bbi0".into())
        }
      )]
    );
    // a guestbook shown is signed without typing the site again, as a name of the wallet's
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "Hi Bob");
    assert_eq!(
      typed(&mut app, "alice.ltc"),
      vec![Effect::Hand(Handoff::Sign {
        site: "bob.ltc".into(),
        message: "Hi Bob".into(),
        from: Some("alice.ltc".into())
      })]
    );
    // an empty message cancels; r shows the first page again
    press(&mut app, KeyCode::Char('s'));
    assert!(typed(&mut app, "").is_empty());
    assert!(app.input.is_none());
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Guestbooks, job)]
    );
    // the last page offers no older one
    let seq = app.loading(Screen::Guestbooks);
    app.loaded(
      Screen::Guestbooks,
      seq,
      &Job::Guestbook {
        site: "bob.ltc".into(),
        before: Some("bbi0".into()),
      },
      Ok((
        vec![],
        json!({ "more": false, "entries": [{ "id": "cci0" }] }),
      )),
    );
    assert!(!app.keys().contains(&("]", "older")));
  }

  #[test]
  fn a_guestbook_s_rules_are_set_by_its_owner() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Guestbooks.index();
    // nothing shown: h asks whose guestbook first
    press(&mut app, KeyCode::Char('h'));
    assert_eq!(app.input.as_ref().map(|i| &i.ask), Some(&Ask::RulesSite));
    typed(&mut app, "alice.ltc");
    assert_eq!(
      typed(&mut app, "hide aai0 spam.ltc"),
      vec![Effect::Hand(Handoff::GuestbookHide {
        site: "alice.ltc".into(),
        entries: vec!["aai0".into(), "spam.ltc".into()],
        hide: true
      })]
    );
    press(&mut app, KeyCode::Char('h'));
    typed(&mut app, "alice.ltc");
    assert_eq!(
      typed(&mut app, "unhide aai0"),
      vec![Effect::Hand(Handoff::GuestbookHide {
        site: "alice.ltc".into(),
        entries: vec!["aai0".into()],
        hide: false
      })]
    );
    // a guestbook shown: its rules without typing the site again
    let job = Job::Guestbook {
      site: "alice.ltc".into(),
      before: None,
    };
    press(&mut app, KeyCode::Char('/'));
    typed(&mut app, "alice.ltc");
    let seq = app.loading(Screen::Guestbooks);
    app.loaded(
      Screen::Guestbooks,
      seq,
      &job,
      Ok((vec!["Guestbook  alice.ltc".into()], json!({}))),
    );
    press(&mut app, KeyCode::Char('h'));
    assert_eq!(
      typed(&mut app, "signers names"),
      vec![Effect::Hand(Handoff::GuestbookSigners {
        site: "alice.ltc".into(),
        signers: "names".into()
      })]
    );
    // anything else is said again, with what it takes
    for wrong in ["signers everyone", "hide", "delete aai0"] {
      press(&mut app, KeyCode::Char('h'));
      assert!(typed(&mut app, wrong).is_empty(), "{wrong}");
      assert!(
        app
          .note
          .as_deref()
          .unwrap_or("")
          .contains("signers, then anyone")
      );
    }
  }

  #[test]
  fn ltc20_messages_are_asked_for_and_handed_over() {
    let (mut app, effects) = App::new("playground");
    assert_eq!(effects, vec![Effect::Load(Screen::Home, Job::Home)]);
    app.at = Screen::Ltc20.index() - 1;
    assert_eq!(
      press(&mut app, KeyCode::Down),
      vec![Effect::Load(Screen::Ltc20, Job::Ltc20)]
    );
    press(&mut app, KeyCode::Char('d'));
    typed(&mut app, "lite");
    typed(&mut app, "21000000");
    // no limit, 18 decimals: the command's defaults
    assert!(typed(&mut app, "").is_empty());
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::Deploy {
        tick: "lite".into(),
        max: "21000000".into(),
        lim: None,
        dec: None
      })]
    );
    press(&mut app, KeyCode::Char('d'));
    typed(&mut app, "coin");
    typed(&mut app, "100");
    typed(&mut app, "10");
    assert_eq!(
      typed(&mut app, "0"),
      vec![Effect::Hand(Handoff::Deploy {
        tick: "coin".into(),
        max: "100".into(),
        lim: Some("10".into()),
        dec: Some(0)
      })]
    );
    press(&mut app, KeyCode::Char('d'));
    typed(&mut app, "coin");
    typed(&mut app, "100");
    typed(&mut app, "");
    assert!(typed(&mut app, "19").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("0 to 18"));
    press(&mut app, KeyCode::Char('m'));
    typed(&mut app, "lite");
    assert!(typed(&mut app, "1000").is_empty());
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::Ltc20Mint {
        tick: "lite".into(),
        amount: "1000".into(),
        times: 1
      })]
    );
    // several times at once: a number from 1 to 1000, asked again past it
    press(&mut app, KeyCode::Char('m'));
    typed(&mut app, "lite");
    typed(&mut app, "1000");
    assert!(typed(&mut app, "1001").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("1 to 1000"));
    assert_eq!(
      typed(&mut app, "5"),
      vec![Effect::Hand(Handoff::Ltc20Mint {
        tick: "lite".into(),
        amount: "1000".into(),
        times: 5
      })]
    );
    press(&mut app, KeyCode::Char('t'));
    typed(&mut app, "lite");
    assert_eq!(
      typed(&mut app, "250"),
      vec![Effect::Hand(Handoff::Ltc20Transfer {
        tick: "lite".into(),
        amounts: vec!["250".into()]
      })]
    );
    // several amounts: several transfers at once
    press(&mut app, KeyCode::Char('t'));
    typed(&mut app, "lite");
    assert_eq!(
      typed(&mut app, "100 100, 50"),
      vec![Effect::Hand(Handoff::Ltc20Transfer {
        tick: "lite".into(),
        amounts: vec!["100".into(), "100".into(), "50".into()]
      })]
    );
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "aai0");
    assert_eq!(
      typed(&mut app, "rltc1qexample"),
      vec![Effect::Hand(Handoff::Ltc20Send {
        inscription: "aai0".into(),
        to: "rltc1qexample".into()
      })]
    );
  }

  #[test]
  fn runes_are_minted_and_sent_by_handing_over() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Runes.index();
    press(&mut app, KeyCode::Char('m'));
    assert!(typed(&mut app, "UNCOMMON•GOODS").is_empty());
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::RuneMint {
        rune: "UNCOMMON•GOODS".into(),
        times: 1
      })]
    );
    // several times, UniSat's repeat mint: 1 to 100, asked again otherwise
    press(&mut app, KeyCode::Char('m'));
    typed(&mut app, "UNCOMMON•GOODS");
    for wrong in ["0", "101", "ten"] {
      assert!(typed(&mut app, wrong).is_empty());
      assert!(app.note.as_deref().unwrap_or("").contains("1 to 100"));
      assert!(matches!(
        app.input.as_ref().map(|input| &input.ask),
        Some(Ask::RuneMintTimes { .. })
      ));
    }
    assert_eq!(
      typed(&mut app, "10"),
      vec![Effect::Hand(Handoff::RuneMint {
        rune: "UNCOMMON•GOODS".into(),
        times: 10
      })]
    );
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "2675600:1");
    typed(&mut app, "12.5");
    assert!(typed(&mut app, "rltc1qexample").is_empty());
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::RuneSend {
        rune: "2675600:1".into(),
        recipients: vec![("rltc1qexample".into(), "12.5".into())],
      })]
    );
    // more recipients in the same transaction, ord's split: the first as asked, then each ADDRESS:AMOUNT
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "UNCOMMON•GOODS");
    typed(&mut app, "12.5");
    typed(&mut app, "rltc1qone");
    assert!(typed(&mut app, "rltc1qtwo:3 rltc1qthree").is_empty());
    assert!(
      app
        .note
        .as_deref()
        .unwrap_or("")
        .contains("isn't a recipient: ADDRESS:AMOUNT")
    );
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "UNCOMMON•GOODS");
    typed(&mut app, "12.5");
    typed(&mut app, "rltc1qone");
    let effects = typed(&mut app, "rltc1qtwo:3  rltc1qthree:0.5");
    assert_eq!(
      effects,
      vec![Effect::Hand(Handoff::RuneSend {
        rune: "UNCOMMON•GOODS".into(),
        recipients: vec![
          ("rltc1qone".into(), "12.5".into()),
          ("rltc1qtwo".into(), "3".into()),
          ("rltc1qthree".into(), "0.5".into()),
        ],
      })]
    );
    let Effect::Hand(handoff) = &effects[0] else {
      unreachable!()
    };
    assert_eq!(handoff.title(), "send UNCOMMON•GOODS to 3 recipients");
    // the amount can't be left out
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "2675600:1");
    assert!(typed(&mut app, "").is_empty());
    assert!(app.input.is_none());
  }

  #[test]
  fn a_rune_is_etched_by_handing_over_and_its_reveal_moved_along() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Runes.index();
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "NOSHI•PLAYGROUND•RUNE");
    assert!(typed(&mut app, "ab").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("one character"));
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "NOSHI•PLAYGROUND•RUNE");
    typed(&mut app, "⧉");
    typed(&mut app, "2");
    typed(&mut app, "1000");
    typed(&mut app, "10 100000");
    // when the mint opens and closes: a block, and blocks after the etching
    assert!(typed(&mut app, "120000 +1000x").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("+N blocks"));
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "NOSHI•PLAYGROUND•RUNE");
    typed(&mut app, "⧉");
    typed(&mut app, "2");
    typed(&mut app, "1000");
    typed(&mut app, "10 100000");
    assert!(typed(&mut app, "120000 +1000").is_empty());
    // turbo, as ord's --turbo: y or Enter for no; anything else is asked again
    assert!(typed(&mut app, "maybe").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("y for turbo"));
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "NOSHI•PLAYGROUND•RUNE");
    typed(&mut app, "⧉");
    typed(&mut app, "2");
    typed(&mut app, "1000");
    typed(&mut app, "10 100000");
    typed(&mut app, "120000 +1000");
    assert!(typed(&mut app, "Y").is_empty());
    assert!(typed(&mut app, "~/logo.png").is_empty());
    assert_eq!(
      typed(&mut app, "parenti0"),
      vec![Effect::Hand(Handoff::Etch(Etching {
        rune: "NOSHI•PLAYGROUND•RUNE".into(),
        symbol: Some('⧉'),
        divisibility: 2,
        premine: Some("1000".into()),
        mint: Some(("10".into(), 100_000)),
        start: Some(Opens::Height(120_000)),
        end: Some(Opens::Offset(1_000)),
        file: Some("~/logo.png".into()),
        parents: vec!["parenti0".into()],
        turbo: true,
      }))]
    );
    // every term left out: no symbol, no decimals, no premine, no open mint (so no window), no turbo, no file, no
    // parent
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "LITECOIN•ARCHIVE");
    for _ in 0..6 {
      assert!(typed(&mut app, "").is_empty());
    }
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::Etch(Etching {
        rune: "LITECOIN•ARCHIVE".into(),
        ..Etching::default()
      }))]
    );
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "LITECOIN•ARCHIVE");
    typed(&mut app, "");
    assert!(typed(&mut app, "39").is_empty());
    press(&mut app, KeyCode::Char('e'));
    typed(&mut app, "LITECOIN•ARCHIVE");
    typed(&mut app, "");
    typed(&mut app, "");
    typed(&mut app, "");
    assert!(typed(&mut app, "10").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("open mint"));
    // the etching's reveal goes out from Activity once the commit is deep enough
    app.at = Screen::Activity.index();
    assert_eq!(
      press(&mut app, KeyCode::Char('a')),
      vec![Effect::Load(Screen::Activity, Job::Advance)]
    );
    // or it is given up while it matures, from Activity or Runes
    press(&mut app, KeyCode::Char('x'));
    assert_eq!(
      typed(&mut app, "NOSHI•PLAYGROUND•RUNE"),
      vec![Effect::Hand(Handoff::Abandon(
        "NOSHI•PLAYGROUND•RUNE".into()
      ))]
    );
    app.at = Screen::Runes.index();
    press(&mut app, KeyCode::Char('x'));
    assert!(typed(&mut app, "").is_empty());
    assert!(app.input.is_none());
  }

  #[test]
  fn webrings_are_created_and_updated_with_their_members() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Webrings.index();
    press(&mut app, KeyCode::Char('c'));
    typed(&mut app, "Retro Web");
    assert_eq!(
      typed(&mut app, "alice.ltc, bob.ltc  carol.ltc"),
      vec![Effect::Hand(Handoff::RingCreate {
        title: "Retro Web".into(),
        members: vec!["alice.ltc".into(), "bob.ltc".into(), "carol.ltc".into()]
      })]
    );
    press(&mut app, KeyCode::Char('u'));
    typed(&mut app, "ringi0");
    typed(&mut app, "Retro Web");
    assert_eq!(
      typed(&mut app, "alice.ltc"),
      vec![Effect::Hand(Handoff::RingUpdate {
        ring: "ringi0".into(),
        title: "Retro Web".into(),
        members: vec!["alice.ltc".into()]
      })]
    );
    // an update's empty list cancels instead of emptying the ring
    press(&mut app, KeyCode::Char('u'));
    typed(&mut app, "ringi0");
    typed(&mut app, "Retro Web");
    assert!(typed(&mut app, "").is_empty());
    assert!(app.input.is_none());
    // a new ring may wait for its first site: Enter is none yet
    press(&mut app, KeyCode::Char('c'));
    typed(&mut app, "Area51");
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::RingCreate {
        title: "Area51".into(),
        members: Vec::new()
      })]
    );
  }

  #[test]
  fn sites_join_and_leave_webrings_and_keepers_keep_them() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Webrings.index();
    press(&mut app, KeyCode::Char('a'));
    typed(&mut app, "ringi0");
    assert_eq!(
      typed(&mut app, "mysite"),
      vec![Effect::Hand(Handoff::RingJoin {
        ring: "ringi0".into(),
        site: Some("mysite".into())
      })]
    );
    // Enter: the folder it runs in, or the one site the wallet holds
    press(&mut app, KeyCode::Char('d'));
    typed(&mut app, "ringi0");
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::RingLeave {
        ring: "ringi0".into(),
        site: None
      })]
    );
    press(&mut app, KeyCode::Char('e'));
    assert_eq!(
      typed(&mut app, "ringi0 ringi1"),
      vec![Effect::Hand(Handoff::RingKeep {
        rings: vec!["ringi0".into(), "ringi1".into()]
      })]
    );
    // no ring given cancels
    press(&mut app, KeyCode::Char('e'));
    assert!(typed(&mut app, "").is_empty());
    assert!(app.input.is_none());
  }

  #[test]
  fn the_wallets_own_sites_and_rings_are_listed() {
    let (mut app, _) = App::new("playground");
    app.on_page = true;
    let foot = |app: &App| {
      app
        .keys()
        .iter()
        .map(|(key, what)| format!("{key} {what}"))
        .collect::<Vec<_>>()
    };
    // Sites: l lists yours; r lists them again, until another site or page is shown
    app.at = Screen::Sites.index();
    assert!(foot(&app).contains(&"l yours".to_string()));
    assert_eq!(
      press(&mut app, KeyCode::Char('l')),
      vec![Effect::Load(Screen::Sites, Job::OwnSites)]
    );
    let seq = app.loading(Screen::Sites);
    app.loaded(
      Screen::Sites,
      seq,
      &Job::OwnSites,
      Ok((
        vec!["rooti0  v2  block 115711".into()],
        json!({ "sites": [] }),
      )),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Sites, Job::OwnSites)]
    );
    // nothing to restore from a list
    assert!(press(&mut app, KeyCode::Char('v')).is_empty());
    let seq = app.loading(Screen::Sites);
    app.loaded(
      Screen::Sites,
      seq,
      &Job::SiteLog("rooti0".into()),
      Ok((vec!["v1".into()], json!({}))),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Sites, Job::SiteLog("rooti0".into()))]
    );
    // Webrings: every ring first; l shows yours, and l again every ring
    app.at = Screen::Webrings.index();
    assert!(foot(&app).contains(&"l yours".to_string()));
    assert_eq!(
      press(&mut app, KeyCode::Char('l')),
      vec![Effect::Load(Screen::Webrings, Job::OwnRings)]
    );
    let seq = app.loading(Screen::Webrings);
    app.loaded(
      Screen::Webrings,
      seq,
      &Job::OwnRings,
      Ok((
        vec!["ringi0  Retro Web  (2 sites)".into()],
        json!({ "rings": [] }),
      )),
    );
    assert!(foot(&app).contains(&"l every ring".to_string()));
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Webrings, Job::OwnRings)]
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('l')),
      vec![Effect::Load(Screen::Webrings, Job::Rings)]
    );
    let seq = app.loading(Screen::Webrings);
    app.loaded(
      Screen::Webrings,
      seq,
      &Job::Rings,
      Ok((vec!["No webrings".into()], json!({ "rings": [] }))),
    );
    assert_eq!(
      press(&mut app, KeyCode::Char('r')),
      vec![Effect::Load(Screen::Webrings, Job::Rings)]
    );
  }

  #[test]
  fn a_file_is_inscribed_with_options_asked_one_by_one() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Files.index();
    press(&mut app, KeyCode::Char('o'));
    typed(&mut app, "~/note.txt");
    typed(&mut app, "");
    assert!(typed(&mut app, "zip").is_empty());
    assert!(app.note.as_deref().unwrap_or("").contains("br or gzip"));
    assert!(app.input.is_none());
    press(&mut app, KeyCode::Char('o'));
    typed(&mut app, "~/note.txt");
    typed(&mut app, "text/markdown");
    typed(&mut app, "br");
    typed(&mut app, "aai0 bbi0");
    assert_eq!(
      typed(&mut app, "{\"title\":\"hi\"}"),
      vec![Effect::Hand(Handoff::InscribeWith(Inscribing {
        file: "~/note.txt".into(),
        content_type: Some("text/markdown".into()),
        compress: Some("br".into()),
        parents: vec!["aai0".into(), "bbi0".into()],
        metadata: Some("{\"title\":\"hi\"}".into())
      }))]
    );
    // every option left out is noshi inscribe's default
    press(&mut app, KeyCode::Char('o'));
    typed(&mut app, "art.png");
    for _ in 0..3 {
      assert!(typed(&mut app, "").is_empty());
    }
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Hand(Handoff::InscribeWith(Inscribing {
        file: "art.png".into(),
        ..Inscribing::default()
      }))]
    );
  }

  #[test]
  fn settings_set_a_key_and_switch_the_network() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Settings.index();
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "feeRate");
    let set = Job::ConfigSet {
      key: "feeRate".into(),
      value: Some("2".into()),
    };
    assert_eq!(
      typed(&mut app, "2"),
      vec![Effect::Load(Screen::Settings, set.clone())]
    );
    let seq = app.loading(Screen::Settings);
    assert_eq!(
      app.loaded(
        Screen::Settings,
        seq,
        &set,
        Ok((vec!["feeRate = 2".into()], json!({})))
      ),
      vec![Effect::Load(Screen::Settings, Job::Config)]
    );
    assert_eq!(app.note.as_deref(), Some("feeRate = 2"));
    // Enter alone clears a key, as `noshi config set <key>` does
    press(&mut app, KeyCode::Char('s'));
    typed(&mut app, "ord");
    assert_eq!(
      typed(&mut app, ""),
      vec![Effect::Load(
        Screen::Settings,
        Job::ConfigSet {
          key: "ord".into(),
          value: None
        }
      )]
    );
    // the network key set moves the session too
    let network = Job::ConfigSet {
      key: "network".into(),
      value: Some("mainnet".into()),
    };
    let seq = app.loading(Screen::Settings);
    assert_eq!(
      app.loaded(
        Screen::Settings,
        seq,
        &network,
        Ok((vec!["network = mainnet".into()], json!({})))
      ),
      vec![Effect::Switch("mainnet".into())]
    );
    press(&mut app, KeyCode::Char('n'));
    assert_eq!(
      typed(&mut app, "mainnet"),
      vec![Effect::Switch("mainnet".into())]
    );
    // a switch starts every page over on the same screen; a load from before it is dropped
    let stale = app.loading(Screen::Settings);
    let effects = app.switched("mainnet");
    assert_eq!(
      effects,
      vec![
        Effect::Load(Screen::Home, Job::Home),
        Effect::Load(Screen::Settings, Job::Config)
      ]
    );
    assert!(app.mainnet());
    assert_eq!(app.screen(), Screen::Settings);
    let fresh = app.loading(Screen::Settings);
    app.loaded(
      Screen::Settings,
      stale,
      &Job::Config,
      Ok((vec!["network playground".into()], json!({}))),
    );
    assert_eq!(app.page(Screen::Settings).body, Body::Loading);
    app.loaded(
      Screen::Settings,
      fresh,
      &Job::Config,
      Ok((vec!["network mainnet".into()], json!({}))),
    );
    assert_eq!(
      app.page(Screen::Settings).body,
      Body::Ready(vec!["network mainnet".into()])
    );
  }

  #[test]
  fn coins_are_frozen_thawed_and_labelled_from_the_wallet() {
    let (mut app, _) = App::new("mainnet");
    app.at = Screen::Wallet.index();
    press(&mut app, KeyCode::Char('c'));
    let job = Job::Coin("freeze aa:0".into());
    assert_eq!(
      typed(&mut app, "freeze aa:0"),
      vec![Effect::Load(Screen::Wallet, job.clone())]
    );
    let seq = app.loading(Screen::Wallet);
    assert_eq!(
      app.loaded(
        Screen::Wallet,
        seq,
        &job,
        Ok((vec!["Frozen: aa:0".into()], json!({})))
      ),
      vec![Effect::Load(Screen::Wallet, Job::Wallet)]
    );
    assert_eq!(app.note.as_deref(), Some("Frozen: aa:0"));
  }

  #[test]
  fn q_and_ctrl_c_quit_but_not_while_typing() {
    let (mut app, _) = App::new("playground");
    app.at = Screen::Names.index();
    press(&mut app, KeyCode::Char('/'));
    assert!(press(&mut app, KeyCode::Char('q')).is_empty());
    assert_eq!(app.input.as_ref().map(|i| i.text.as_str()), Some("q"));
    assert_eq!(
      app.key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL)),
      vec![Effect::Quit]
    );
  }
}
