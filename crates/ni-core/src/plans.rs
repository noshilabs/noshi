// Every plan: what it asks the chain, the transactions it builds (flows.rs, inscribe.rs, send.rs), the lines the `ni`
// CLI prints for it, and the checks its confirm makes. Nothing here signs or sends.

use {
  crate::{
    address::output_script,
    addresses,
    browse::html_title,
    clients::Content,
    error::{Error, Result},
    etch::{
      EtchRequest, check_runestone, etching, is_maturing, mint_window, reveal_sequence,
      runestone_output,
    },
    flows::{
      self, Context, SiteRoot, about_metadata_with, child_op, create_rings, publish_version,
      register_name, register_names, update_rings,
    },
    inscribe::{
      InscribePlan, InscribeRequest, NewInscription, OutputSpec, Parent, RevealExtras, Tip,
      plan_inscribe, plan_inscribe_with, reveal_key,
    },
    journal::{self, RECOVERED},
    keys::Wallet,
    message::check_message,
    network::{Network, check_fee_rate},
    ni::{Check, Ni, Options, PLAN_LIFETIME_MS, Prepared, Step, fits_chain, not_a_name, shown},
    plan::{
      Fees, InputKind, OpState, OutputKind, Payment, PaymentKind, Plan, PlanInscription, PlanKind,
      PlanTx, Reused, TxInput, TxOutput, TxRole, format_bytes, format_lit, format_ltc, grouped,
    },
    runes::{
      MOST_MINTS, check_tx, format_amount, mint_runestone, mints_left, parse_amount, rune_id,
      same_rune,
    },
    send::{
      Amount, CommitOutput, RuneRecipient, RuneSendRequest, SendPlan, Split, plan_recovery,
      plan_rune_send, plan_send, plan_send_with, plan_split, plan_transfer,
    },
    site::{
      FLOPPY, Pending, ROUTER_HTML, SiteFile, SiteState, Version, VersionPlan, head_rings,
      plan_ring_version, plan_version_with, read_site_dir, read_state, sha256_hex,
    },
    store::iso_time,
    tx::{DEFAULT_POSTAGE, Utxo, tx_out},
  },
  bitcoin::hashes::{Hash, sha256},
  ni_protocol::{
    Op, Records, Signers, content_type_for, guestbook_op, is_inscription_id, name_op,
    normalize_name, parse_op, resolve_ref, ring_op, set_op, sign_op,
  },
  serde::{Deserialize, Serialize},
  std::{
    collections::{BTreeMap, HashMap, HashSet},
    io::Write,
    path::{Path, PathBuf},
  },
};

/// An inscription to send (plan_inscription_send): which, to whom, and whether the person saw that its output carries
/// other inscriptions or runes and sends them along (they can't be parted from it without a split).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct InscriptionSend {
  pub id: String,
  pub to: String,
  pub with_others: bool,
}

/// A message to sign (plan_message_sign): its words, and the wallet's address that signs them (the inscription
/// address when none is given, as a site asks the "ordinals" account to sign).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct MessageSign {
  pub message: String,
  pub address: Option<String>,
}

/// An output above this many litoshis is more than postage: sending the inscription on it says how much goes with it
/// (ord's wallet trims postage past twice its target).
const MOST_POSTAGE: u64 = 2 * DEFAULT_POSTAGE;

/// A name's new records and where it points.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NameSet {
  pub name: String,
  /// a site root, or any inscription
  pub site: String,
  /// replaces all earlier records (the newest set wins); in the order given, as JavaScript would keep them
  pub records: Option<Records>,
  /// the registration's id; found in names.json or through the indexer otherwise
  pub registration: Option<String>,
}

/// An entry for a site's guestbook (PROTOCOL.md, `sign`).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sign {
  /// the site: a name pointing at it, or its root id
  pub site: String,
  /// plain text, 1 to 280 characters; line feeds allowed
  pub message: String,
  /// a name this wallet holds, to sign as (the sign is then a child of its registration); anonymous when None
  pub from: Option<String>,
  /// that name's registration; found in names.json or through the indexer otherwise
  pub registration: Option<String>,
}

/// A guestbook's rules, from its site's holder (PROTOCOL.md, `guestbook`). The newest rules op wins and states every
/// rule, so what isn't given here is kept as the mirror has it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Rules {
  /// the site: a name pointing at it, or its root id
  pub site: String,
  /// who may sign: anyone, names only, or nobody
  pub signers: Option<Signers>,
  /// the whole list of sign ids and names to hide
  pub hide: Option<Vec<String>>,
}

/// A site version to publish.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Publish {
  /// the whole site, by path
  pub files: BTreeMap<String, SiteFile>,
  /// the site's root; None for a new site
  pub root: Option<String>,
  /// a new site's root page; ni-sites' router (site::ROUTER_HTML) when None, which shows the newest version on any
  /// ord gateway
  pub router: Option<Vec<u8>>,
  pub message: Option<String>,
  pub rings: Option<Vec<String>>,
  /// with `rings` None, the next version lists the webrings HEAD lists (`noshi site publish` without --ring, as a
  /// restore does); otherwise None lists none
  pub keep_rings: bool,
  /// ids of files already on-chain, by sha256: reused instead of inscribed again
  pub known: HashMap<String, String>,
  /// the site folder, whose .ni.json remembers the new version once it is sent
  pub dir: Option<PathBuf>,
  /// a name this wallet holds, pointed at the site in the same plan: a `set` after the version, funded by its change
  /// (so one coin pays for all of it), keeping the name's records
  pub point_name: Option<String>,
  /// what a new site's root says of it, for good (PROTOCOL.md, Dublin Core)
  pub about: About,
  /// more paths for files already in `files`: alias → the path of the file it names. Both paths get the same
  /// inscription in the tree (PROTOCOL.md, commit: a tree maps paths to ids, and nothing says an id appears once), so
  /// nothing more is inscribed; for a site whose two spellings of a path can't both be files on this computer (a
  /// case-insensitive disk), as old sites' links have them.
  pub aliases: BTreeMap<String, String>,
}

/// What a new site's root says of the site in its metadata. A root never changes, so neither does this.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct About {
  /// its front page's <title> when None
  pub title: Option<String>,
  pub description: Option<String>,
  /// `site` (when None) or `app`
  pub kind: Option<String>,
  /// more Dublin Core keys (flows::DUBLIN_CORE: creator, created, date, source, rights, publisher, …), for a site
  /// that credits its makers and sources; served at `/r/metadata/<root>` like the rest
  pub more: BTreeMap<String, String>,
}

/// How a file is compressed before it is inscribed (only when that makes it smaller, as `ord --compress` does).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Compression {
  Br,
  Gzip,
}

/// Inscription metadata (tag 5): CBOR as is, or JSON turned into CBOR (as `ord wallet inscribe --json-metadata`).
#[derive(Clone, Debug, PartialEq)]
pub enum Metadata {
  Cbor(Vec<u8>),
  Json(serde_json::Value),
}

/// One file to inscribe, with every option.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct InscribeFile {
  /// a path or file name: its extension gives the content type, and the summary shows it
  pub name: Option<String>,
  pub body: Vec<u8>,
  pub content_type: Option<String>,
  pub compression: Option<Compression>,
  pub metadata: Option<Metadata>,
  pub metaprotocol: Option<String>,
  pub delegate: Option<String>,
  /// which of the plan's parents it is a child of; all of them when None
  pub parents: Option<Vec<String>>,
}

/// Where a batch's inscriptions go: one output holding all of them (one sat apart), or one output each.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Batch {
  #[default]
  Shared,
  Separate,
}

/// Any files, with every option.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Inscribe {
  pub files: Vec<InscribeFile>,
  /// inscriptions this wallet holds that the new ones are children of (each is spent and comes straight back)
  pub parents: Vec<String>,
  pub batch: Batch,
}

/// A site's next version that only joins or leaves webrings (PROTOCOL.md, commit: `rings`): HEAD's files stay as
/// they are, so only the commit is inscribed. The site's other rings are kept.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RingChange {
  /// the site's root
  pub root: String,
  /// rings to list after those HEAD lists
  pub join: Vec<String>,
  /// rings HEAD lists to list no more
  pub leave: Vec<String>,
  /// the version's message; "Joined <ring>" or "Left <ring>" when None
  pub message: Option<String>,
  /// the site folder, whose .ni.json remembers the new version once it is sent
  pub dir: Option<PathBuf>,
}

/// A webring to open: its title and first members (names or site roots; none is a ring of its own, waiting).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct NewRing {
  pub title: String,
  pub members: Vec<String>,
}

/// A webring's new title and whole member list, a child of the ring (the newest one wins).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RingUpdate {
  pub ring: String,
  pub title: String,
  pub members: Vec<String>,
}

/// The most members a ring lists, and the most rings a version lists (ni-protocol's MAX_MEMBERS and MAX_RINGS;
/// PROTOCOL.md, `ring` and `commit`). A test keeps them the protocol's.
pub const MOST_RING_MEMBERS: usize = 1000;
pub const MOST_SITE_RINGS: usize = 16;
/// Why a keep waits: the wallet's last change to a ring isn't in a block yet.
pub const RING_ON_ITS_WAY: &str = "Your last change to a webring isn't in a block yet, so the mirror still shows the old list: keep again once it is";

/// What a ring's keeper finds for one ring (the mirror's GET /ni/api/ring/<id>): its newest title and list, the sites
/// asking to join (their newest version lists the ring, which doesn't list them; oldest first), those `ring keep` adds,
/// and those past the 1,000 members a ring can list.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Keeping {
  pub ring: String,
  pub title: String,
  /// the address holding the ring, by the mirror
  pub owner: Option<String>,
  /// the ring's list now, as its newest update has it
  pub members: Vec<String>,
  /// what the keeper adds, in the order they asked: a name pointing at the site when the mirror knows one, else
  /// its root (as the window's Add does)
  pub adds: Vec<String>,
  /// asking, but past the cap: they wait for a suburb ring
  pub left_out: Vec<String>,
  /// on the list, but their site's newest version doesn't list the ring (yet, or any more): kept as they are
  pub not_back: Vec<String>,
}

impl Keeping {
  /// The ring's whole list once the keeper adds the sites asking.
  pub fn after(&self) -> Vec<String> {
    self.members.iter().chain(&self.adds).cloned().collect()
  }

  /// A suburb's title for a ring that is full, as GeoCities added suburbs (research/launch-neighborhoods.md):
  /// "Main Street Porch".
  pub fn suburb(&self) -> String {
    format!("{} Porch", self.title)
  }
}

/// A plan in the making.
struct Draft {
  kind: PlanKind,
  fee_rate: f64,
  /// the coins were picked by hand (Options.coins)
  picked_by_hand: bool,
  summary: Vec<String>,
  steps: Vec<Step>,
  checks: Vec<Check>,
  reused: Vec<Reused>,
  blocks: u32,
  name: Option<String>,
  site: Option<String>,
  site_state: Option<(PathBuf, SiteState)>,
}

impl Draft {
  fn new(kind: PlanKind, fee_rate: f64, options: &Options) -> Self {
    Self {
      kind,
      fee_rate,
      picked_by_hand: options.coins.is_some(),
      summary: Vec::new(),
      steps: Vec::new(),
      checks: Vec::new(),
      reused: Vec::new(),
      blocks: 1,
      name: None,
      site: None,
      site_state: None,
    }
  }

  fn inscribe(&mut self, plan: InscribePlan, kind: &'static str, paths: Vec<Option<String>>) {
    self.steps.push(Step::Inscribe {
      plan: Box::new(plan),
      kind,
      paths,
    });
  }

  fn inscribe_plans(&self) -> Vec<&InscribePlan> {
    self
      .steps
      .iter()
      .filter_map(|step| match step {
        Step::Inscribe { plan, .. } => Some(plan.as_ref()),
        Step::Send { .. } => None,
      })
      .collect()
  }

  /// ni's costLines: fees, postage and the total. A tip's line goes in before the total (finish).
  fn cost_lines(&self) -> Vec<String> {
    let plans = self.inscribe_plans();
    let sum = |f: fn(&InscribePlan) -> u64| plans.iter().map(|p| f(p)).sum::<u64>();
    let fees = sum(|p| p.fees);
    let postage = sum(|p| p.postage);
    let total = sum(|p| p.total);
    let vsize = plans
      .iter()
      .map(|p| (p.commit.vsize + p.reveal.vsize) as u64)
      .sum::<u64>();
    let mut lines = vec![
      format!(
        "  fees      {} litoshis ({} vB at {} lit/vB)",
        format_lit(fees),
        format_lit(vsize),
        self.fee_rate
      ),
      format!(
        "  postage   {} litoshis (stays in the outputs that hold your inscriptions)",
        format_lit(postage)
      ),
    ];
    lines.push(format!(
      "  total     {} litoshis = {} LTC",
      format_lit(total),
      format_ltc(total)
    ));
    lines
  }
}

/// A tip's line in a summary: litoshis, LTC and about how many US dollars when a price is known.
fn tip_line(fees: &Fees) -> String {
  format!(
    "  tip       {} litoshis = {} LTC ({}a gift to The New Internet)",
    format_lit(fees.tip),
    format_ltc(fees.tip),
    fees
      .tip_usd
      .map(|usd| format!("about ${usd:.2}; "))
      .unwrap_or_default()
  )
}

/// What a plan's transactions pay besides the network, postage, change and a send's recipient, read from the
/// transactions themselves: a commit's outputs after its commit output and change, and a mint's after the runes'
/// output and change (its runestone aside). `tx` counts the plan's transactions as `finish` lists them.
pub(crate) fn payments(steps: &[Step], network: Network) -> Vec<Payment> {
  let mut out = Vec::new();
  let mut tx = 0;
  for step in steps {
    let (outputs, own, txs) = match step {
      Step::Inscribe { plan, .. } => (
        &plan.commit.tx.output,
        1 + usize::from(plan.commit.change.is_some()),
        2,
      ),
      Step::Send {
        plan, kind: "mint", ..
      } => (&plan.tx.output, 1 + usize::from(plan.change.is_some()), 1),
      Step::Send { .. } => {
        tx += 1;
        continue;
      }
    };
    for (vout, output) in outputs.iter().enumerate().skip(own) {
      if output.script_pubkey.is_op_return() {
        continue;
      }
      out.push(Payment {
        kind: PaymentKind::Tip,
        address: shown(&output.script_pubkey, network),
        amount: output.value.to_sat(),
        tx,
        vout: vout as u32,
      });
    }
    tx += txs;
  }
  out
}

fn version_lines(version: &VersionPlan) -> Vec<String> {
  let list = |paths: &[String]| {
    if paths.is_empty() {
      "-".to_string()
    } else {
      paths.join(", ")
    }
  };
  let new = version
    .added
    .iter()
    .chain(&version.changed)
    .filter(|p| !version.reused.contains(p) && !version.aliases.contains_key(*p))
    .cloned()
    .collect::<Vec<_>>();
  let mut lines = vec![format!("  new       {}", list(&new))];
  let reused = version
    .reused
    .iter()
    .filter(|p| !version.aliases.contains_key(*p))
    .cloned()
    .collect::<Vec<_>>();
  if !reused.is_empty() {
    lines.push(format!("  reused    {} (already on-chain)", list(&reused)));
  }
  if !version.aliases.is_empty() {
    let n = version.aliases.len();
    let named = version
      .aliases
      .iter()
      .take(5)
      .map(|(alias, path)| format!("{alias} = {path}"))
      .collect::<Vec<_>>();
    lines.push(format!(
      "  aliases   {n} path{} naming another path's file, nothing more inscribed: {}{}",
      if n > 1 { "s" } else { "" },
      named.join(", "),
      if n > 5 { ", …" } else { "" }
    ));
  }
  if !version.removed.is_empty() {
    lines.push(format!("  removed   {}", list(&version.removed)));
  }
  if !version.joined.is_empty() {
    lines.push(format!("  requests  {}", list(&version.joined)));
  }
  if !version.left.is_empty() {
    lines.push(format!("  leaves    {}", list(&version.left)));
  }
  let n = version.inscriptions.len();
  lines.push(format!(
    "  inscribe  {n} inscription{} ({}), the commit included",
    if n > 1 { "s" } else { "" },
    format_bytes(version.bytes)
  ));
  lines
}

/// A set's records as ni prints them, in the order its op keeps them.
fn records_line(op: &Op) -> Option<String> {
  let Op::Set {
    records: Some(records),
    ..
  } = op
  else {
    return None;
  };
  let json = records
    .iter()
    .map(|(k, v)| (k.clone(), serde_json::Value::from(v.as_str())))
    .collect::<serde_json::Map<_, _>>();
  Some(format!("  records   {}", serde_json::Value::Object(json)))
}

/// A guestbook's hide list as the op takes it: sign ids as they are, names normalized, each once, in the order given.
fn hidden(hide: &[String]) -> Result<Vec<String>> {
  let mut out = Vec::new();
  for entry in hide {
    let entry = entry.trim();
    let entry = if is_inscription_id(entry) {
      entry.to_string()
    } else {
      normalize_name(entry).ok_or_else(|| {
        Error::invalid(format!(
          "\"{entry}\" is neither a sign's id nor a name, so it can't be hidden"
        ))
      })?
    };
    if !out.contains(&entry) {
      out.push(entry);
    }
  }
  Ok(out)
}

/// A plan's steps in the groups they go out in, one group a block (fits_chain): every step is a group's when nothing
/// before it is in a block yet.
pub(crate) fn sending_groups(steps: &[Step]) -> Vec<Vec<usize>> {
  let mut groups: Vec<Vec<usize>> = Vec::new();
  let mut unconfirmed = (0, 0);
  for (i, step) in steps.iter().enumerate() {
    let size = step.size();
    match groups.last_mut() {
      Some(group) if fits_chain(unconfirmed, size) => group.push(i),
      _ => {
        groups.push(vec![i]);
        unconfirmed = (0, 0);
      }
    }
    unconfirmed = (unconfirmed.0 + size.0, unconfirmed.1 + size.1);
  }
  groups
}

/// What a version split into batches (flows::publish) says of them: how many, what each holds, and how they go out.
fn batch_lines(draft: &Draft, batches: usize) -> Vec<String> {
  let files = draft
    .steps
    .iter()
    .filter_map(|step| match step {
      Step::Inscribe {
        plan,
        kind: "files",
        ..
      } => Some(plan),
      _ => None,
    })
    .collect::<Vec<_>>();
  let counts = files
    .iter()
    .map(|plan| plan.ids.len().to_string())
    .collect::<Vec<_>>()
    .join(", ");
  let heaviest = files
    .iter()
    // the signed reveal's, from its final shape (the plan's transaction has no witness yet)
    .map(|plan| plan.reveal.vsize as u64 * 4)
    .max()
    .unwrap_or(0);
  let txs = draft.steps.iter().map(|step| step.size().1).sum::<usize>();
  let groups = sending_groups(&draft.steps).len();
  let new_root = draft
    .steps
    .iter()
    .any(|step| matches!(step, Step::Inscribe { kind: "site", .. }));
  let id = match draft.steps.first() {
    Some(Step::Inscribe { plan, .. }) => plan.commit.txid.to_string(),
    Some(Step::Send { plan, .. }) => plan.txid.to_string(),
    None => String::new(),
  };
  vec![
    format!(
      "  batches   the files are more than one standard transaction holds, so they go first, in {batches} reveals \
       of their own ({counts} files; the heaviest about {} WU of the standard 400,000), as ord's batches are; {}the \
       commit naming every file by its id come last",
      format_lit(heaviest),
      if new_root { "the root and " } else { "" }
    ),
    format!(
      "  sends     {txs} transactions in order, over about {groups} blocks: a node keeps a chain of unconfirmed \
       transactions under 101,000 vB, so each big reveal waits for the block after the one before it. Stopped part \
       way, `noshi activity resume {id}` sends the rest, signed now, so nothing is paid twice"
    ),
  ]
}

/// A ring's title in a version's message or a plan's line: text from the chain, so control and direction characters
/// become spaces, and at most 64 characters.
fn short_title(title: &str) -> String {
  let clean = title
    .chars()
    .map(|c| {
      match c.is_control()
        || ('\u{202a}'..='\u{202e}').contains(&c)
        || ('\u{2066}'..='\u{2069}').contains(&c)
      {
        true => ' ',
        false => c,
      }
    })
    .collect::<String>();
  let clean = clean.split_whitespace().collect::<Vec<_>>().join(" ");
  match clean.chars().count() > 64 {
    true => format!("{}…", clean.chars().take(63).collect::<String>()),
    false => clean,
  }
}

/// "e5f3a4…a4e1i2" where a ring's title can't be read.
fn short_id(id: &str) -> String {
  match id.len() > 16 {
    true => format!("{}…{}", &id[..6], &id[id.len() - 6..]),
    false => id.into(),
  }
}

fn version_paths(version: &VersionPlan) -> Vec<Option<String>> {
  version
    .inscriptions
    .iter()
    .map(|i| i.path.clone())
    .collect()
}

fn compress(body: &[u8], compression: Compression) -> Result<Vec<u8>> {
  let mut out = Vec::new();
  match compression {
    Compression::Br => {
      let params = brotli::enc::BrotliEncoderParams {
        lgwin: 24,
        quality: 11,
        size_hint: body.len(),
        ..Default::default()
      };
      brotli::BrotliCompress(&mut &body[..], &mut out, &params)
        .map_err(|err| Error::bug(err.to_string()))?;
    }
    Compression::Gzip => {
      let mut encoder = flate2::write::GzEncoder::new(&mut out, flate2::Compression::best());
      encoder
        .write_all(body)
        .map_err(|err| Error::bug(err.to_string()))?;
      encoder
        .finish()
        .map_err(|err| Error::bug(err.to_string()))?;
    }
  }
  Ok(out)
}

/// A body's size before compression: br and gzip decoded, as ord serves it.
fn raw_size(body: &[u8], encoding: Option<&str>) -> usize {
  let content = Content {
    content_type: None,
    encoding: encoding.map(String::from),
    raw: body.to_vec(),
  };
  content.bytes().map_or(body.len(), |bytes| bytes.len())
}

impl Ni {
  pub(crate) async fn fee_rate(&self, options: &Options) -> Result<f64> {
    match options.fee_rate {
      Some(rate) => check_fee_rate(rate),
      None => self.chain.fee_rate().await,
    }
  }

  /// Where a plan's inscriptions go (the inscription address, or Options.destination) and its change (an address of
  /// its own, addresses.rs), and what it pays.
  async fn context(&self, wallet: &Wallet, fee_rate: f64, options: &Options) -> Result<Context> {
    self.discover(wallet).await?;
    let mut context = Context::new(wallet, fee_rate);
    context.address = addresses::inscription_address(wallet);
    context.change_address = self.change_address(wallet)?;
    if let Some(destination) = &options.destination {
      output_script(destination, self.network(), "Destination")?;
      context.address = destination.clone();
    }
    if let Some(postage) = options.postage {
      context.postage = postage;
    }
    if let Some(amount) = options.tip.filter(|amount| *amount > 0) {
      let address = self.tip_address().ok_or_else(|| {
        Error::invalid(format!(
          "There is no tip address on {}, so nothing can be tipped there",
          self.network()
        ))
      })?;
      context.tip = Some(Tip { address, amount });
      self.read_price().await;
    }
    Ok(context)
  }

  /// An inscription this wallet holds, as a parent: where it is, refused when the wallet can't sign for it.
  async fn held(&self, wallet: &Wallet, id: &str, what: &str) -> Result<Parent> {
    let location = self.locate(id).await?;
    if wallet.owns(&location.address).is_none() {
      return Err(Error::invalid(format!(
        "{what} {id} is at {}, which this wallet can't sign for",
        location.address
      )));
    }
    self.kept_for_etching(&location.outpoint().to_string(), &format!("{what} {id}"))?;
    self
      .no_runes_on(&location.outpoint().to_string(), &format!("{what} {id}"))
      .await?;
    Ok(Parent::at(id, &location))
  }

  /// An inscription's output that holds runes too would take them along: this wallet moves no runes with an
  /// inscription unasked, as ord's doesn't ("runic outpoints may not be sent by satpoint"). Only an inscription sent
  /// with the person's say-so (plan_inscription_send, with_others) takes them along.
  async fn no_runes_on(&self, outpoint: &str, what: &str) -> Result<()> {
    if !self.runes_on(outpoint, what).await?.is_empty() {
      return Err(Error::invalid(format!(
        "{what} is in an output that holds runes too: spending it would move them, which this wallet doesn't do"
      )));
    }
    Ok(())
  }

  /// The runes on an output, each as "<amount> <rune>". Where the mirror has no rune index (mainnet's), the rune
  /// server is asked, and an output it can't vouch for is refused (chain.coins): its runes can't be said.
  async fn runes_on(&self, outpoint: &str, what: &str) -> Result<Vec<String>> {
    let described = |output: &crate::clients::OrdOutput| {
      output
        .runes
        .iter()
        .flatten()
        .map(|(rune, pile)| {
          let amount = pile["amount"].as_u64().map(u128::from).or_else(|| {
            pile["amount"]
              .as_str()
              .and_then(|amount| amount.parse().ok())
          });
          let divisibility = pile["divisibility"].as_u64().unwrap_or(0) as u8;
          match amount {
            Some(amount) => format!("{} {rune}", grouped(&format_amount(amount, divisibility))),
            None => rune.clone(),
          }
        })
        .collect::<Vec<_>>()
    };
    let output = match &self.chain.ord {
      Some(ord) => ord.output(outpoint).await?,
      None => None,
    };
    let mut runes = output.as_ref().map(described).unwrap_or_default();
    if let Some(index) = &self.chain.runes {
      match index.output(outpoint).await? {
        Some(checked) if checked.indexed && !checked.spent => {
          for rune in described(&checked) {
            if !runes.contains(&rune) {
              runes.push(rune);
            }
          }
        }
        // not in a block yet: only the wallet's own transactions put an inscription there (Ni::locate follows them),
        // and they move no runes with one
        _ if output
          .as_ref()
          .is_none_or(|output| output.confirmations == 0) => {}
        _ => {
          return Err(Error::Setup(format!(
            "Can't tell whether {what}'s output {outpoint} holds runes: the rune server doesn't know it yet"
          )));
        }
      }
    }
    runes.sort();
    Ok(runes)
  }

  /// A parent that must carry a `kind` op: a child of anything else is ignored by every indexer, so this checks
  /// before paying for it.
  async fn held_op(&self, wallet: &Wallet, id: &str, what: &str, kind: &str) -> Result<Parent> {
    let parent = self.held(wallet, id, what).await?;
    if self.chain.op(id).await?.as_ref().map(Op::kind) != Some(kind) {
      return Err(Error::invalid(format!(
        "{id} is not a {}",
        what.to_lowercase()
      )));
    }
    Ok(parent)
  }

  /// A name's registration: given, remembered in names.json, or found through the indexer.
  async fn registration(&self, name: &str, given: Option<&str>) -> Result<String> {
    if let Some(id) = given {
      if !is_inscription_id(id) {
        return Err(Error::invalid("The registration must be an inscription id"));
      }
      return Ok(id.into());
    }
    if let Some(id) = self.claimed()?.get(name) {
      return Ok(id.clone());
    }
    if self.chain.ni.is_some()
      && let Some(info) = self.chain.name(name).await?
    {
      return Ok(info.registration.id);
    }
    Err(Error::invalid(format!(
      "Can't find {name}'s registration: pass its id (or configure an indexer)"
    )))
  }

  /// The plan for the steps of a draft: its transactions with every input and output, its inscriptions and what
  /// it costs. It is kept until it is confirmed, 30 minutes at most.
  fn finish(&self, mut draft: Draft) -> Plan {
    let network = self.network();
    let own = draft
      .steps
      .iter()
      .flat_map(|step| match step {
        Step::Inscribe { plan, .. } => vec![plan.commit.txid, plan.reveal.txid],
        Step::Send { plan, .. } => vec![plan.txid],
      })
      .collect::<HashSet<_>>();
    let mut txs = Vec::new();
    let mut inscriptions = Vec::new();
    let mut fees = Fees::default();
    for step in &draft.steps {
      match step {
        Step::Inscribe { plan, paths, .. } => {
          let mut commit_outputs = vec![TxOutput {
            address: plan.commit.address.clone(),
            value: plan.commit.value,
            kind: OutputKind::Commit,
          }];
          if let Some(change) = &plan.commit.change {
            commit_outputs.push(TxOutput {
              address: change.address.clone(),
              value: change.value,
              kind: OutputKind::Change,
            });
          }
          if let Some(tip) = &plan.tip {
            commit_outputs.push(TxOutput {
              address: tip.address.clone(),
              value: tip.value,
              kind: OutputKind::Tip,
            });
          }
          txs.push(PlanTx {
            role: TxRole::Commit,
            txid: plan.commit.txid.to_string(),
            vsize: plan.commit.vsize,
            fee: plan.commit.fee,
            inputs: plan
              .commit
              .inputs
              .iter()
              .map(|coin| TxInput {
                outpoint: coin.outpoint().to_string(),
                value: coin.value,
                address: coin.address.clone(),
                kind: InputKind::Coin,
              })
              .collect(),
            outputs: commit_outputs,
          });
          let mut reveal_inputs = plan
            .parents
            .iter()
            .map(|(parent, _)| TxInput {
              outpoint: format!("{}:{}", parent.txid, parent.vout),
              value: parent.value,
              address: parent.address.clone(),
              kind: InputKind::Parent,
            })
            .collect::<Vec<_>>();
          reveal_inputs.push(TxInput {
            outpoint: format!("{}:0", plan.commit.txid),
            value: plan.commit.value,
            address: plan.commit.address.clone(),
            kind: InputKind::Commit,
          });
          txs.push(PlanTx {
            role: TxRole::Reveal,
            txid: plan.reveal.txid.to_string(),
            vsize: plan.reveal.vsize,
            fee: plan.reveal.fee,
            inputs: reveal_inputs,
            outputs: plan
              .reveal
              .tx
              .output
              .iter()
              .map(|output| TxOutput {
                address: shown(&output.script_pubkey, network),
                value: output.value.to_sat(),
                // an etching's runestone; every other output holds what the reveal makes
                kind: if output.script_pubkey.is_op_return() {
                  OutputKind::Runestone
                } else {
                  OutputKind::Postage
                },
              })
              .collect(),
          });
          for (planned, path) in plan
            .inscriptions
            .iter()
            .zip(paths.iter().chain(std::iter::repeat(&None)))
          {
            let envelope = &planned.envelope;
            let content_type = envelope.content_type.clone().unwrap_or_default();
            let op = (envelope.content_encoding.is_none())
              .then(|| parse_op(&envelope.body, &content_type))
              .flatten();
            let body_sha256 = {
              use bitcoin::hashes::Hash as _;
              bitcoin::hashes::sha256::Hash::hash(&envelope.body).to_string()
            };
            inscriptions.push(PlanInscription {
              index: inscriptions.len(),
              id: planned.id.clone(),
              path: path.clone(),
              bytes: envelope.body.len(),
              parent: envelope.parents.first().cloned(),
              op: op.as_ref().map(|op| op.kind().into()),
              body: op.map(|op| op.to_json()),
              raw_bytes: Some(raw_size(
                &envelope.body,
                envelope.content_encoding.as_deref(),
              )),
              encoding: envelope.content_encoding.clone(),
              metadata_bytes: envelope.metadata.as_ref().map(Vec::len).filter(|n| *n > 0),
              pointer: (planned.offset > 0).then_some(planned.offset),
              sha256: Some(body_sha256),
              content_type,
            });
          }
          fees.network += plan.fees;
          fees.postage += plan.postage;
          fees.tip += plan.tip.as_ref().map_or(0, |tip| tip.value);
        }
        Step::Send { plan, kind, .. } => {
          let input_kind = |i: usize| match *kind {
            "recover" => InputKind::Commit,
            "transfer" if i == 0 => InputKind::Parent,
            "runes" if i < plan.runic => InputKind::Parent,
            _ => InputKind::Coin,
          };
          txs.push(PlanTx {
            role: TxRole::Send,
            txid: plan.txid.to_string(),
            vsize: plan.vsize,
            fee: plan.fee,
            inputs: plan
              .inputs
              .iter()
              .enumerate()
              .map(|(i, coin)| TxInput {
                outpoint: coin.outpoint().to_string(),
                value: coin.value,
                address: coin.address.clone(),
                kind: input_kind(i),
              })
              .collect(),
            outputs: plan
              .tx
              .output
              .iter()
              .enumerate()
              .map(|(i, output)| TxOutput {
                address: shown(&output.script_pubkey, network),
                value: output.value.to_sat(),
                kind: match (*kind, i) {
                  ("mint", 0) => OutputKind::Postage,
                  ("mint", _) if output.script_pubkey.is_op_return() => OutputKind::Runestone,
                  ("mint", i) if plan.change.as_ref().map(|c| c.vout as usize) != Some(i) => {
                    OutputKind::Tip
                  }
                  ("runes", 0) => OutputKind::Runestone,
                  ("runes", i) if plan.change.as_ref().map(|c| c.vout as usize) == Some(i) => {
                    OutputKind::Change
                  }
                  ("runes", _) => OutputKind::Postage,
                  // every coin a split makes is the wallet's own
                  ("split", _) => OutputKind::Change,
                  (_, 1) | ("recover", _) => OutputKind::Change,
                  ("transfer", _) => OutputKind::Postage,
                  _ => OutputKind::Payment,
                },
              })
              .collect(),
          });
          fees.network += plan.fee;
          if *kind == "send" {
            fees.payment += plan.amount;
          }
          if *kind == "mint" {
            // what stays with the minted runes, and the tip
            fees.postage += plan.amount;
            fees.tip += plan.total - plan.amount - plan.fee;
          }
          if *kind == "runes" {
            // what the coins add to the postage of the outputs that hold the runes
            fees.postage += plan.total - plan.fee;
          }
        }
      }
    }
    fees.total = fees.network + fees.postage + fees.tip + fees.payment;

    // a tip has a line of its own, before the total
    if fees.tip > 0 {
      fees.tip_usd = self.usd(fees.tip);
      let total = draft
        .summary
        .iter()
        .rposition(|line| line.starts_with("  total "))
        .unwrap_or(draft.summary.len());
      draft.summary.insert(total, tip_line(&fees));
    }
    let payments = payments(&draft.steps, network);

    // what confirm checks: every coin and parent from before this plan is still where it was
    for step in &draft.steps {
      let coins: Vec<&Utxo> = match step {
        Step::Inscribe { plan, .. } => plan.commit.inputs.iter().collect(),
        Step::Send { plan, .. } => plan.inputs.iter().collect(),
      };
      for coin in coins.into_iter().filter(|c| !own.contains(&c.txid)) {
        draft
          .checks
          .push(Check::Unspent(coin.outpoint().to_string()));
      }
      if let Step::Inscribe { plan, .. } = step {
        for (parent, _) in plan.parents.iter().filter(|(p, _)| !own.contains(&p.txid)) {
          draft.checks.push(Check::At {
            id: parent.id.clone(),
            satpoint: format!("{}:{}:{}", parent.txid, parent.vout, parent.offset),
          });
        }
      }
    }

    let now = self.now();
    let summary = std::mem::take(&mut draft.summary);
    let plan = Plan {
      id: txs[0].txid.clone(),
      kind: draft.kind,
      network,
      summary,
      fee_rate: draft.fee_rate,
      inscriptions,
      reused: draft.reused,
      txs,
      fees,
      payments,
      blocks: draft.blocks,
      expires_at: Some(iso_time(now + PLAN_LIFETIME_MS)),
      picked_by_hand: draft.picked_by_hand.then_some(true),
      account: self.account(),
    };
    self.keep(Prepared {
      plan,
      steps: draft.steps,
      checks: draft.checks,
      expires_ms: now + PLAN_LIFETIME_MS,
      name: draft.name,
      site: draft.site,
      site_state: draft.site_state,
      message: None,
    })
  }

  // --- names ---

  /// Claim a name: the name alone, inscribed as plain text. The first inscription of a name holds it, so this is
  /// refused when the mirror says it is taken.
  pub async fn plan_name_claim(&self, name: &str, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let name = normalize_name(name).ok_or_else(|| not_a_name(name))?;
    self.unclaimed_locally(&name)?;
    let fee_rate = self.fee_rate(options).await?;
    let mut draft = Draft::new(PlanKind::NameClaim, fee_rate, options);
    draft.summary.push(format!("Register {name}"));
    draft.checks.push(Check::Free(name.clone()));
    match &self.chain.ni {
      Some(ni) => {
        if let Some(info) = ni.name(&name).await? {
          return Err(Error::NameTaken {
            name,
            registration: info.registration.id,
          });
        }
        draft.summary.push(format!(
          "  free      according to the indexer at {}",
          ni.base()
        ));
      }
      None => draft
        .summary
        .push("  free?     unknown: no indexer configured; only the first counts".into()),
    }
    let context = self.context(&wallet, fee_rate, options).await?;
    let op = name_op(&name)?;
    let plan = register_name(&context, &op, self.funding(options).await?, reveal_key())?;
    draft
      .summary
      .push("  yours     once it is in a block, unless someone inscribed the name first".into());
    draft.steps.push(Step::Inscribe {
      plan: Box::new(plan),
      kind: "name",
      paths: vec![None],
    });
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    draft.name = Some(name);
    Ok(self.finish(draft))
  }

  /// Claim several names in one commit and reveal: each the name alone as plain text, in an output of its own. Names
  /// the mirror says are taken are left out and listed; the plan is refused when none is left.
  pub async fn plan_names_claim(&self, names: &[String], options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let mut wanted = Vec::new();
    for name in names {
      let name = normalize_name(name).ok_or_else(|| not_a_name(name))?;
      if !wanted.contains(&name) {
        wanted.push(name);
      }
    }
    let fee_rate = self.fee_rate(options).await?;
    let mut draft = Draft::new(PlanKind::NameClaim, fee_rate, options);
    let mut free = Vec::new();
    let mut taken = Vec::new();
    for name in wanted {
      self.unclaimed_locally(&name)?;
      match &self.chain.ni {
        Some(ni) => match ni.name(&name).await? {
          Some(info) => taken.push((name, info.registration.id)),
          None => {
            draft.checks.push(Check::Free(name.clone()));
            free.push(name);
          }
        },
        None => {
          draft.checks.push(Check::Free(name.clone()));
          free.push(name);
        }
      }
    }
    if free.is_empty() {
      return Err(match taken.into_iter().next() {
        Some((name, registration)) => Error::NameTaken { name, registration },
        None => Error::invalid("No names to register"),
      });
    }
    draft.summary.push(match free.as_slice() {
      [name] => format!("Register {name}"),
      names => format!("Register {} names", names.len()),
    });
    if free.len() > 1 {
      draft
        .summary
        .extend(free.iter().map(|name| format!("  name      {name}")));
    }
    draft.summary.push(match &self.chain.ni {
      Some(ni) => format!("  free      according to the indexer at {}", ni.base()),
      None => "  free?     unknown: no indexer configured; only the first counts".into(),
    });
    if !taken.is_empty() {
      let taken = taken
        .iter()
        .map(|(name, _)| name.as_str())
        .collect::<Vec<_>>();
      draft
        .summary
        .push(format!("  taken     {} (left out)", taken.join(", ")));
    }
    let context = self.context(&wallet, fee_rate, options).await?;
    let ops = free
      .iter()
      .map(|name| name_op(name))
      .collect::<std::result::Result<Vec<_>, _>>()?;
    let plan = register_names(&context, &ops, self.funding(options).await?, reveal_key())?;
    draft
      .summary
      .push("  yours     once it is in a block, unless someone inscribed a name first".into());
    draft.steps.push(Step::Inscribe {
      plan: Box::new(plan),
      kind: "name",
      paths: vec![None; free.len()],
    });
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    if let [name] = free.as_slice() {
      draft.name = Some(name.clone());
    }
    Ok(self.finish(draft))
  }

  /// Point a name at a site (or any inscription), with its records: a `set` child of the registration.
  pub async fn plan_name_set(&self, request: &NameSet, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let name = normalize_name(&request.name).ok_or_else(|| not_a_name(&request.name))?;
    let op = set_op(&request.site, request.records.clone())?;
    let registration = self
      .registration(&name, request.registration.as_deref())
      .await?;
    let parent = self
      .held_op(&wallet, &registration, "Name registration", "name")
      .await?;
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let plan = child_op(
      &context,
      &parent,
      &op,
      self.funding(options).await?,
      reveal_key(),
    )?;
    let mut draft = Draft::new(PlanKind::NameSet, fee_rate, options);
    draft
      .summary
      .push(format!("Point {name} at {}", request.site));
    draft.summary.extend(records_line(&op));
    draft
      .summary
      .push("  replaces  the name's earlier records (the newest set wins)".into());
    draft.inscribe(plan, "set", vec![None]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    draft.name = Some(name);
    Ok(self.finish(draft))
  }

  /// Move a name's registration, or any inscription this wallet holds, to another address: its whole output, with
  /// the fee from spendable coins. Whoever holds it then owns the name (or the site, or the ring).
  pub async fn plan_name_transfer(&self, what: &str, to: &str, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let (id, name) = if is_inscription_id(what) {
      (what.to_string(), None)
    } else {
      let name = normalize_name(what).ok_or_else(|| not_a_name(what))?;
      (self.registration(&name, None).await?, Some(name))
    };
    let location = self.locate(&id).await?;
    if wallet.owns(&location.address).is_none() {
      return Err(Error::invalid(format!("This wallet doesn't hold {id}")));
    }
    let outpoint = location.outpoint().to_string();
    self.kept_for_etching(&outpoint, &id)?;
    // its whole output goes to the recipient, runes on it too (input 0, no runestone): none may be
    self.no_runes_on(&outpoint, &id).await?;
    let output = self.chain.ord()?.output(&outpoint).await?;
    let held = Utxo {
      txid: location.txid,
      vout: location.vout,
      value: output.as_ref().map_or(location.value, |o| o.value),
      address: location.address.clone(),
    };
    let also = output
      .and_then(|o| o.inscriptions)
      .unwrap_or_default()
      .into_iter()
      .filter(|other| *other != id)
      .collect::<Vec<_>>();
    let op = self.chain.op(&id).await?;
    let (kind, label, owner) = match &op {
      Some(Op::Name { .. }) => (PlanKind::NameTransfer, "the name registration", "the name"),
      Some(Op::Commit { .. }) => (PlanKind::Transfer, "the site version", "that version"),
      Some(Op::Ring { .. }) => (PlanKind::Transfer, "the webring", "the ring"),
      _ => (PlanKind::Transfer, "the inscription", "it"),
    };
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let change = self.change_address(&wallet)?;
    let plan = plan_transfer(
      self.network(),
      fee_rate,
      &held,
      &self.funding(options).await?,
      &change,
      to,
    )?;
    let mut draft = Draft::new(kind, fee_rate, options);
    let name = name.or_else(|| match &op {
      Some(Op::Name { name }) => Some(name.clone()),
      _ => None,
    });
    draft.summary.push(match &name {
      Some(name) => format!("Move {name} ({id}) to {to}"),
      None => format!("Move {label} {id} to {to}"),
    });
    draft.summary.push(format!(
      "  moves     its whole output ({} litoshis){}",
      format_lit(held.value),
      if also.is_empty() {
        String::new()
      } else {
        format!(
          ", with {} more inscriptions on it: {}",
          also.len(),
          also.join(", ")
        )
      }
    ));
    // an LTC-20 transfer waiting on this very output lands with the recipient (it is input 0, so output 0)
    let waiting = match self.chain.ni() {
      Ok(_) => self.ltc20_waiting(&id).await.ok().flatten(),
      _ => None,
    };
    if let Some(waiting) = waiting.filter(|waiting| waiting.outpoint == outpoint) {
      draft.summary.push(format!(
        "  LTC-20    carries {} {} from {}: the index credits {to} with it",
        waiting.amount, waiting.tick, waiting.sender
      ));
    }
    draft.summary.push(format!(
      "  fee       {} litoshis ({} vB at {fee_rate} lit/vB)",
      format_lit(plan.fee),
      plan.vsize
    ));
    draft.summary.push(format!(
      "  after     whoever holds it owns {owner}; this can't be undone"
    ));
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "transfer",
      sweeps: Vec::new(),
    });
    draft.name = name;
    Ok(self.finish(draft))
  }

  /// Send any inscription this wallet holds to an address, as `ord wallet send <address> <inscription>` and UniSat's
  /// Send Inscription do: its whole output goes to output 0 (send.rs, plan_transfer), so every sat of it, and the
  /// inscription wherever it sits in it, lands there; the fee comes from spendable coins, never from an output that
  /// holds an inscription or runes (Ni::funding lists money only), with change back unless dust.
  ///
  /// Refused: an inscription the wallet can't sign for (one that waits in a sale box after a purchase that died is
  /// said so: it comes home first), one an etching's reveal still needs, and one whose output carries other
  /// inscriptions or runes, unless `with_others` says the person saw them and sends them along. ord refuses those
  /// outright; UniSat warns. Here they are listed, and go only when asked. Runes on it go to output 0 too: with no
  /// runestone, ord gives every rune an input holds to the first output that isn't an OP_RETURN, so none is burned.
  /// A thing up for sale on the Market goes all the same (spending its coin ends the sale), and the plan says so;
  /// an LTC-20 transfer waiting on it lands with the recipient, as `noshi ltc20 send` sends it.
  pub async fn plan_inscription_send(
    &self,
    request: &InscriptionSend,
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    let (id, to) = (request.id.trim(), request.to.trim());
    if !is_inscription_id(id) {
      return Err(Error::invalid(format!(
        "\"{id}\" is not an inscription id (a name moves by its name with `noshi name transfer`)"
      )));
    }
    output_script(to, self.network(), "Recipient")?;
    let location = self.locate(id).await?;
    let outpoint = location.outpoint().to_string();
    if wallet.owns(&location.address).is_none() {
      // a sale box is the wallet's key with the Market's: still the person's, but it comes home before it goes anywhere
      if self
        .boxed_sales()?
        .iter()
        .any(|sale| sale.place.as_deref() == Some(location.address.as_str()))
      {
        return Err(Error::invalid(format!(
          "{id} waits in its sale box on the Market, after a purchase that didn't go through: take it home first \
           (`noshi market home {id}`, or Take It Home in the wallet), then send it"
        )));
      }
      return Err(Error::invalid(format!(
        "This wallet doesn't hold {id}: it is at {}",
        location.address
      )));
    }
    self.kept_for_etching(&outpoint, id)?;
    let output = self.chain.ord()?.output(&outpoint).await?;
    let others = output
      .as_ref()
      .and_then(|o| o.inscriptions.clone())
      .unwrap_or_default()
      .into_iter()
      .filter(|other| other != id)
      .collect::<Vec<_>>();
    let runes = self.runes_on(&outpoint, id).await?;
    if (!others.is_empty() || !runes.is_empty()) && !request.with_others {
      let mut what = Vec::new();
      if !others.is_empty() {
        what.push(format!(
          "{} more inscription{} ({})",
          others.len(),
          if others.len() == 1 { "" } else { "s" },
          others.join(", ")
        ));
      }
      if !runes.is_empty() {
        what.push(format!("runes ({})", runes.join(", ")));
      }
      return Err(Error::invalid(format!(
        "{id}'s output carries {} too: sending it sends them all, to {to}. Nothing was planned: say you mean to send \
         them together (withOthers; `--with-others` in the terminal), or send the others elsewhere first",
        what.join(" and ")
      )));
    }
    let held = Utxo {
      txid: location.txid,
      vout: location.vout,
      value: output.as_ref().map_or(location.value, |o| o.value),
      address: location.address.clone(),
    };
    let op = self.chain.op(id).await?;
    let (kind, label) = match &op {
      Some(Op::Name { .. }) => (PlanKind::NameTransfer, "the name registration"),
      Some(Op::Commit { .. }) => (PlanKind::Transfer, "the site version"),
      Some(Op::Ring { .. }) => (PlanKind::Transfer, "the webring"),
      _ => (PlanKind::Transfer, "the inscription"),
    };
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let change = self.change_address(&wallet)?;
    let plan = plan_transfer(
      self.network(),
      fee_rate,
      &held,
      &self.funding(options).await?,
      &change,
      to,
    )?;
    let mut draft = Draft::new(kind, fee_rate, options);
    let name = match &op {
      Some(Op::Name { name }) => Some(name.clone()),
      _ => None,
    };
    draft.summary.push(match &name {
      Some(name) => format!("Send {name} ({id}) to {to}"),
      None => format!("Send {label} {id} to {to}"),
    });
    draft.summary.push(format!(
      "  moves     its whole output ({} litoshis), so no sat of it is cut from the inscription",
      format_lit(held.value)
    ));
    if !others.is_empty() {
      draft.summary.push(format!(
        "  also      {} more inscription{} on the same output go{} with it: {}",
        others.len(),
        if others.len() == 1 { "" } else { "s" },
        if others.len() == 1 { "es" } else { "" },
        others.join(", ")
      ));
    }
    if !runes.is_empty() {
      draft.summary.push(format!(
        "  runes     {} on the same output go with it, to {to}",
        runes.join(", ")
      ));
    }
    if held.value > MOST_POSTAGE {
      draft.summary.push(format!(
        "  note      its output holds {} LTC, more than postage: all of it goes with the inscription",
        format_ltc(held.value)
      ));
    }
    if self.sales_on(&outpoint)? > 0 {
      draft.summary.push(
        "  market    it is up for sale on the Market: sending it ends that sale, as the coin its sale needs is spent"
          .into(),
      );
    }
    // an LTC-20 transfer waiting on this very output lands with the recipient (it is input 0, so output 0)
    let waiting = match self.chain.ni() {
      Ok(_) => self.ltc20_waiting(id).await.ok().flatten(),
      _ => None,
    };
    if let Some(waiting) = waiting.filter(|waiting| waiting.outpoint == outpoint) {
      draft.summary.push(format!(
        "  LTC-20    carries {} {} from {}: the index credits {to} with it",
        waiting.amount, waiting.tick, waiting.sender
      ));
    }
    draft.summary.extend([
      format!(
        "  fee       {} litoshis ({} vB at {fee_rate} lit/vB)",
        format_lit(plan.fee),
        plan.vsize
      ),
      format!(
        "  total     {} litoshis from your money: the fee",
        format_lit(plan.total)
      ),
      match &name {
        Some(_) => {
          "  after     whoever holds that address owns the name; this can't be undone".into()
        }
        None => "  after     whoever holds that address holds it; this can't be undone".into(),
      },
    ]);
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "transfer",
      sweeps: Vec::new(),
    });
    draft.name = name;
    Ok(self.finish(draft))
  }

  // --- sites ---

  /// A site version: for a new site, the root (the router page) and version 1 together; later, the next version,
  /// reusing every file whose bytes are already on-chain (HEAD's, or `known`). With `point_name`, the name's `set`
  /// follows in the same plan, funded by the version's change.
  pub async fn plan_site_publish(&self, request: &Publish, options: &Options) -> Result<Plan> {
    self
      .publish(PlanKind::SitePublish, request, None, options)
      .await
  }

  /// A name pointed at a site in the same plan: the registration this wallet holds, and the name's records as the
  /// indexer has them, which its `set` keeps (a set replaces them all; without an indexer there are none to keep).
  async fn pointed(
    &self,
    wallet: &Wallet,
    name: &str,
  ) -> Result<(String, Parent, Option<Records>)> {
    let name = normalize_name(name).ok_or_else(|| not_a_name(name))?;
    let registration = self.registration(&name, None).await?;
    let parent = self
      .held_op(wallet, &registration, "Name registration", "name")
      .await?;
    let records = match &self.chain.ni {
      Some(_) => self
        .chain
        .name(&name)
        .await?
        .and_then(|info| info.set?.records)
        .map(|records| {
          records
            .into_iter()
            .filter_map(|(key, value)| Some((key, value.as_str()?.to_string())))
            .collect()
        }),
      None => None,
    };
    Ok((name, parent, records))
  }

  async fn publish(
    &self,
    kind: PlanKind,
    request: &Publish,
    title: Option<String>,
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    // a publish of this site that went out part way is finished, not made again: its files are paid for already
    let dir = request.dir.as_ref().map(|dir| dir.display().to_string());
    if let Some(earlier) = self.part_published(dir.as_deref(), request.root.as_deref())? {
      let id = &earlier.operation.id;
      return Err(Error::invalid(format!(
        "An earlier publish of this site went out part way ({} of its transactions): `noshi activity resume {id}` \
         sends the rest, signed already, so nothing is paid twice",
        earlier.operation.txids.len()
      )));
    }
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let funding = self.funding(options).await?;
    let mut draft = Draft::new(kind, fee_rate, options);
    let what = request
      .dir
      .as_ref()
      .map_or_else(|| "the site".to_string(), |dir| dir.display().to_string());
    let bytes = request.files.values().map(|f| f.body.len()).sum::<usize>();
    let point = match &request.point_name {
      Some(name) => Some(self.pointed(&wallet, name).await?),
      None => None,
    };
    // a new root's credit keys, said in the summary because they are kept for good
    let mut credit = None;

    let (root, version) = match &request.root {
      None => {
        let router = request.router.as_deref().unwrap_or(ROUTER_HTML.as_bytes());
        let version = plan_version_with(
          &request.files,
          &request.aliases,
          None,
          &HashMap::new(),
          &request.known,
          request.message.clone(),
          request.rings.clone(),
        )?;
        let index = request.files.get("index.html");
        let title = request.about.title.clone().or_else(|| {
          let index = index?;
          let content_type = index
            .content_type
            .as_deref()
            .unwrap_or_else(|| content_type_for("index.html"));
          html_title(content_type, &index.body)
        });
        let about = about_metadata_with(
          title.as_deref(),
          request.about.description.as_deref(),
          Some(request.about.kind.as_deref().unwrap_or("site")),
          &request.about.more,
        )?;
        if !request.about.more.is_empty() {
          credit = Some(format!(
            "  root says {} too, for good (Dublin Core, /r/metadata/<root>)",
            request
              .about
              .more
              .keys()
              .cloned()
              .collect::<Vec<_>>()
              .join(", ")
          ));
        }
        (SiteRoot::New(router, about), version)
      }
      Some(root_id) => {
        if request.about != About::default() {
          return Err(Error::invalid(format!(
            "What a site says of itself is written once, in its root, and {root_id} is inscribed already"
          )));
        }
        let parent = self.held(&wallet, root_id, "Root").await?;
        let head = self.chain.head(root_id).await?;
        let head_hashes = self.head_hashes(head.as_ref(), &request.files).await?;
        // no rings given: HEAD's, where the request keeps them
        let rings = match (&request.rings, request.keep_rings) {
          (None, true) => Some(head_rings(head.as_ref())).filter(|rings| !rings.is_empty()),
          (rings, _) => rings.clone(),
        };
        let version = plan_version_with(
          &request.files,
          &request.aliases,
          head.as_ref(),
          &head_hashes,
          &request.known,
          request.message.clone(),
          rings,
        )?;
        draft.checks.push(Check::Head {
          root: root_id.clone(),
          head: head.as_ref().map(|v| v.id.clone()),
        });
        (SiteRoot::Held(parent), version)
      }
    };
    let publishing = flows::publish(
      &context,
      root,
      &version,
      point
        .as_ref()
        .map(|(_, registration, records)| (registration, records.clone())),
      funding,
      reveal_key,
    )?;
    let batches = publishing.files.len();
    // the files' own reveals go first, so a new site's root is known only once they are planned
    for (plan, paths) in publishing.files {
      draft.inscribe(plan, "files", paths);
    }
    let root_id = match (&request.root, publishing.root) {
      (None, Some(root)) => {
        let root_id = root.ids[0].clone();
        draft.summary.push(title.unwrap_or_else(|| {
          format!("Publish {what} as a new site: a root (the router page, {root_id}) and version 1")
        }));
        draft.inscribe(root, "site", vec![None]);
        root_id
      }
      (Some(root_id), _) => {
        draft.summary.push(
          title.unwrap_or_else(|| format!("Publish {what} as the next version of {root_id}")),
        );
        root_id.clone()
      }
      (None, None) => return Err(Error::bug("a new site's root is planned")),
    };
    let plan = publishing.version;
    let inscribed = publishing.inscribed;
    draft.summary.extend(version_lines(&version));
    draft.summary.extend(credit);
    if bytes > FLOPPY {
      draft.summary.push(format!(
        "  note      {} is more than a floppy (1.44 MB)",
        format_bytes(bytes)
      ));
    }
    let commit_id = plan.ids[0].clone();
    let tree = match &inscribed.op {
      Op::Commit { tree, .. } => tree
        .iter()
        .filter_map(|(path, reference)| Some((path.clone(), resolve_ref(reference, &commit_id)?)))
        .collect::<BTreeMap<_, _>>(),
      _ => BTreeMap::new(),
    };
    draft.reused = version
      .reused
      .iter()
      .filter_map(|path| {
        Some(Reused {
          path: path.clone(),
          id: tree.get(path)?.clone(),
        })
      })
      .collect();
    if let Some(dir) = &request.dir {
      draft.site_state = Some((
        dir.clone(),
        SiteState {
          network: Some(self.network().as_str().into()),
          root: Some(root_id.clone()),
          commit: Some(commit_id.clone()),
          files: Some(tree),
          pending: Some(Pending {
            commit: commit_id,
            reveal: plan.reveal.txid.to_string(),
          }),
        },
      ));
    }
    draft.inscribe(plan, "version", version_paths(&inscribed));
    if let (Some(set), Some((name, _, records))) = (publishing.set, point) {
      draft.summary.push(format!(
        "  point     {name} at the site in the same go: its set follows the version"
      ));
      match records_line(&set_op(&root_id, records)?) {
        Some(line) => draft.summary.push(line),
        // without an indexer the name's records can't be read, and a set replaces them all
        None if self.chain.ni.is_none() => draft
          .summary
          .push("  records   none: no indexer to read the name's own from".into()),
        None => {}
      }
      draft.inscribe(set, "set", vec![None]);
    }
    if batches > 0 {
      draft.summary.extend(batch_lines(&draft, batches));
      draft.blocks = sending_groups(&draft.steps).len() as u32;
    }
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    draft.site = Some(root_id);
    Ok(self.finish(draft))
  }

  /// sha256 of HEAD's files that the new tree still has: a path's inscription is reused only on a match.
  async fn head_hashes(
    &self,
    head: Option<&Version>,
    files: &BTreeMap<String, SiteFile>,
  ) -> Result<HashMap<String, String>> {
    let Some(head) = head else {
      return Ok(HashMap::new());
    };
    let wanted = head
      .files()
      .into_iter()
      .filter(|(path, _)| files.contains_key(path))
      .collect::<Vec<_>>();
    let ids = wanted.iter().map(|(_, id)| id.clone()).collect::<Vec<_>>();
    let contents = self.chain.contents(&ids).await?;
    wanted
      .into_iter()
      .zip(contents)
      .map(|((path, _), content)| Ok((path, sha256_hex(&content.bytes()?))))
      .collect()
  }

  /// A site folder as the `ni` CLI publishes it: `request` with the folder's files, and the root its .ni.json
  /// remembers (a new site without one) unless `request.root` gives another.
  pub async fn plan_site_publish_dir(
    &self,
    dir: &Path,
    request: Publish,
    options: &Options,
  ) -> Result<Plan> {
    let (files, _) = read_site_dir(dir)?;
    let state = read_state(dir)?;
    let network = self.network().as_str();
    if let Some(published) = &state.network
      && published != network
      && request.root.is_none()
    {
      return Err(Error::invalid(format!(
        "{} was published on {published}, not {network} (give the root to publish anyway)",
        dir.display()
      )));
    }
    let root = request.root.clone().or_else(|| {
      state
        .root
        .clone()
        .filter(|_| state.network.as_deref() == Some(network))
    });
    if let Some(root) = &root
      && !is_inscription_id(root)
    {
      return Err(Error::invalid(format!("{root} is not an inscription id")));
    }
    // a version still waiting for its block would be published over again on top of the old HEAD
    if let (Some(root), Some(pending)) = (&root, &state.pending)
      && state.root.as_ref() == Some(root)
      && self
        .chain
        .ord()?
        .inscription(&pending.commit)
        .await?
        .is_none()
    {
      return Err(Error::invalid(format!(
        "The last version ({}) isn't in a block yet; publish again after the next block (Litecoin makes one every \
         2.5 minutes, on average)",
        pending.commit
      )));
    }
    let request = Publish {
      files,
      root,
      dir: Some(dir.to_path_buf()),
      ..request
    };
    self.plan_site_publish(&request, options).await
  }

  /// Restore an old version: a new version with its files, which are all on-chain already, so only the commit is
  /// inscribed. The site keeps HEAD's rings unless others are given.
  pub async fn plan_site_restore(
    &self,
    root: &str,
    number: u64,
    rings: Option<Vec<String>>,
    options: &Options,
  ) -> Result<Plan> {
    let versions = self.chain.versions(root).await?;
    let old = versions
      .iter()
      .find(|v| v.number == Some(number))
      .ok_or_else(|| Error::invalid(format!("{root} has no version {number}")))?;
    let head = versions.last().expect("found one");
    if head.id == old.id {
      return Err(Error::invalid(format!(
        "Version {number} is already the newest"
      )));
    }
    let tree = old.files();
    let ids = tree.values().cloned().collect::<Vec<_>>();
    let contents = self.chain.contents(&ids).await?;
    let mut files = BTreeMap::new();
    let mut known = HashMap::new();
    for ((path, id), content) in tree.iter().zip(contents) {
      let body = content.bytes()?;
      known.insert(sha256_hex(&body), id.clone());
      files.insert(
        path.clone(),
        SiteFile {
          content_type: Some(
            content
              .content_type
              .clone()
              .unwrap_or_else(|| content_type_for(path).into()),
          ),
          body,
        },
      );
    }
    let rings = rings.or_else(|| match &head.op {
      Op::Commit { rings, .. } => rings.clone(),
      _ => None,
    });
    let request = Publish {
      files,
      root: Some(root.into()),
      router: None,
      message: Some(format!("Restored version {number}")),
      rings,
      keep_rings: false,
      known,
      dir: None,
      point_name: None,
      about: About::default(),
      aliases: BTreeMap::new(),
    };
    let title = format!("Restore version {number} of {root} as a new version");
    self
      .publish(PlanKind::SiteRestore, &request, Some(title), options)
      .await
  }

  // --- rings ---

  fn members(members: &[String]) -> Result<Vec<String>> {
    members
      .iter()
      .map(|m| {
        if is_inscription_id(m) {
          Ok(m.clone())
        } else {
          normalize_name(m).ok_or_else(|| not_a_name(m))
        }
      })
      .collect()
  }

  /// A new webring with its first members (names or site roots, or none: it waits for its first); the ring is this
  /// inscription. With `parent` (a directory this wallet holds) it is that inscription's child: how the project makes
  /// a featured neighborhood.
  pub async fn plan_ring_create(
    &self,
    title: &str,
    members: &[String],
    parent: Option<&str>,
    options: &Options,
  ) -> Result<Plan> {
    let ring = NewRing {
      title: title.to_string(),
      members: members.to_vec(),
    };
    self
      .plan_rings_create(std::slice::from_ref(&ring), parent, options)
      .await
  }

  /// Several new webrings in one commit and one reveal, an output each, as ord's batch with `--batch separate` lays
  /// them out: ids `<reveal>i0`, `i1`, … in the order given. With `parent`, every one is its child, the parent spent
  /// once and back in output 0: thirty rings under the directory in one block, not thirty blocks.
  pub async fn plan_rings_create(
    &self,
    rings: &[NewRing],
    parent: Option<&str>,
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    if rings.is_empty() {
      return Err(Error::invalid("No webring to create"));
    }
    let mut ops = Vec::new();
    let mut made = Vec::new();
    for ring in rings {
      let members = Self::members(&ring.members)?;
      let title = ring.title.trim().to_string();
      ops.push(ring_op(&title, members.clone())?);
      made.push((title, members));
    }
    let parent = match parent {
      Some(id) => {
        // a ring child of a ring is that ring's update, never a new ring
        if self.chain.op(id).await?.as_ref().map(Op::kind) == Some("ring") {
          return Err(Error::invalid(format!(
            "{id} is a webring: a ring made under it would be its update (noshi ring update)"
          )));
        }
        Some(self.held(&wallet, id, "Parent").await?)
      }
      None => None,
    };
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let funding = self.funding(options).await?;
    let plan = create_rings(&context, parent.as_ref(), &ops, funding, reveal_key())?;
    let mut draft = Draft::new(PlanKind::RingCreate, fee_rate, options);
    let open = parent.is_some()
      && self.featured_directory().await.as_deref() == parent.as_ref().map(|p| p.id.as_str());
    let members_line = |members: &[String]| match members.is_empty() {
      true if open => "open to any site that lists this neighborhood".to_string(),
      true => "none yet: sites ask to join by listing it".to_string(),
      false => members.join(", "),
    };
    match made.as_slice() {
      [(title, members)] => {
        draft
          .summary
          .push(format!("Create the webring \"{title}\""));
        draft.summary.extend(self.child_line(parent.as_ref()).await);
        draft
          .summary
          .push(format!("  members   {}", members_line(members)));
      }
      _ => {
        draft.summary.push(format!(
          "Create {} webrings in one go, an output each",
          made.len()
        ));
        draft.summary.extend(self.child_line(parent.as_ref()).await);
        for (i, (title, members)) in made.iter().enumerate() {
          draft.summary.push(format!(
            "  i{i:<8}{title}{}",
            match members.len() {
              0 => String::new(),
              1 => format!(" (1 member: {})", members[0]),
              n => format!(" ({n} members)"),
            }
          ));
        }
      }
    }
    draft.inscribe(plan, "ring", vec![None; made.len()]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    Ok(self.finish(draft))
  }

  /// A new ring's line about its parent, saying when the parent is the network's directory.
  async fn child_line(&self, parent: Option<&Parent>) -> Option<String> {
    let parent = parent?;
    let directory = self.featured_directory().await.as_deref() == Some(parent.id.as_str());
    Some(format!(
      "  child of  {}{}",
      parent.id,
      if directory {
        " (the directory: featured on start pages)"
      } else {
        ""
      }
    ))
  }

  /// A ring's new title and members: a `ring` child of the ring (the newest one wins; the whole list every time).
  pub async fn plan_ring_update(
    &self,
    ring: &str,
    title: &str,
    members: &[String],
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    let members = Self::members(members)?;
    let op = ring_op(title.trim(), members.clone())?;
    let parent = self.held_op(&wallet, ring, "Ring", "ring").await?;
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let plan = child_op(
      &context,
      &parent,
      &op,
      self.funding(options).await?,
      reveal_key(),
    )?;
    let mut draft = Draft::new(PlanKind::RingUpdate, fee_rate, options);
    draft.summary.push(format!("Update the webring {ring}"));
    draft.summary.push(format!("  title     {}", title.trim()));
    draft
      .summary
      .push(format!("  members   {}", members.join(", ")));
    draft.inscribe(plan, "ring", vec![None]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    Ok(self.finish(draft))
  }

  /// Several rings' new titles and member lists in one commit and one reveal: every ring is spent and goes straight
  /// back, and each update is a child of its own ring alone (each envelope names one parent), all of them in one
  /// output. A ring's holder keeps many at once in one block.
  pub async fn plan_rings_update(&self, updates: &[RingUpdate], options: &Options) -> Result<Plan> {
    let mut lines = vec![format!("Update {} webrings in one go", updates.len())];
    for update in updates {
      lines.push(format!(
        "  {}  {}: {}",
        update.ring,
        update.title.trim(),
        match update.members.len() {
          1 => "1 member".to_string(),
          n => format!("{} members", format_lit(n as u64)),
        }
      ));
    }
    self.rings_update(updates, lines, options).await
  }

  async fn rings_update(
    &self,
    updates: &[RingUpdate],
    lines: Vec<String>,
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    if updates.is_empty() {
      return Err(Error::invalid("No webring to update"));
    }
    let mut pairs = Vec::new();
    for update in updates {
      if pairs
        .iter()
        .any(|(parent, _): &(Parent, Op)| parent.id == update.ring)
      {
        return Err(Error::invalid(format!(
          "{} is given twice: one update a ring",
          update.ring
        )));
      }
      let members = Self::members(&update.members)?;
      let op = ring_op(update.title.trim(), members)?;
      let parent = self.held_op(&wallet, &update.ring, "Ring", "ring").await?;
      pairs.push((parent, op));
    }
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let plan = update_rings(&context, &pairs, self.funding(options).await?, reveal_key())?;
    let mut draft = Draft::new(PlanKind::RingUpdate, fee_rate, options);
    draft.summary = lines;
    draft.inscribe(plan, "ring", vec![None; pairs.len()]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    Ok(self.finish(draft))
  }

  /// What the keeper of `ring` would add (GET /ni/api/ring/<id>): the sites whose newest version lists it and that it
  /// doesn't list, oldest request first, up to the 1,000 a ring lists. Needs the mirror: no other server knows which
  /// sites list a ring.
  /// Whether a change of this wallet's to a webring is sent but not in a block yet. A ring's next version is its whole
  /// list, written from what the mirror shows now: one made before the last is in a block would restate the old list
  /// (the desktop's ringChangeOnItsWay, lib/rings.ts). A sent one is asked of the chain first (advance only reads it
  /// then), since the journal moves on only when something follows it.
  pub async fn ring_change_on_its_way(&self) -> Result<bool> {
    for operation in self.operations()? {
      if !matches!(operation.kind, PlanKind::RingCreate | PlanKind::RingUpdate) {
        continue;
      }
      let state = match operation.state {
        OpState::Revealed => self.advance(&operation.id).await?.state,
        state => state,
      };
      if matches!(
        state,
        OpState::Signed | OpState::Committed | OpState::Revealed
      ) {
        return Ok(true);
      }
    }
    Ok(false)
  }

  pub async fn ring_keeping(&self, ring: &str) -> Result<Keeping> {
    self.ring_keeping_selected(ring, &[]).await
  }

  /// Restrict a keeper review to exact site roots. An empty selection retains the open-ring behavior.
  pub async fn ring_keeping_selected(&self, ring: &str, only: &[String]) -> Result<Keeping> {
    let api = self.chain.ni()?;
    let mut info = api.ring_info(ring).await?.ok_or_else(|| {
      Error::invalid(format!(
        "{ring} is not a webring {} knows (a ring's update isn't one: give the ring itself)",
        api.base()
      ))
    })?;
    if !info.asking.is_empty() && self.open_ring_ids().await.contains(&info.id) {
      info.include_joins();
    }
    let members = info
      .sites
      .iter()
      .map(|s| s.member.clone())
      .collect::<Vec<_>>();
    let not_back = info
      .sites
      .iter()
      .filter(|s| !s.listed)
      .map(|s| s.member.clone())
      .collect();
    let mut adds = Vec::new();
    let mut left_out = Vec::new();
    if !only.is_empty()
      && (info.id != ring
        || only
          .iter()
          .any(|id| !is_inscription_id(id) || !info.asking.iter().any(|a| &a.site == id)))
    {
      return Err(Error::invalid(
        "Every selected root must be asking to join this ring. Review the queue again.",
      ));
    }
    for asking in &info.asking {
      let member = if only.is_empty() {
        asking.name.clone().unwrap_or_else(|| asking.site.clone())
      } else if only.contains(&asking.site) {
        asking.site.clone()
      } else {
        continue;
      };
      // a name already on the list for another site stands for that site: the root is what asked
      let member = match members.contains(&member) || adds.contains(&member) {
        true => asking.site.clone(),
        false => member,
      };
      if members.contains(&member) || adds.contains(&member) {
        continue;
      }
      match members.len() + adds.len() < MOST_RING_MEMBERS {
        true => adds.push(member),
        false => left_out.push(member),
      }
    }
    if !only.is_empty() && only.iter().any(|id| !adds.contains(id)) {
      return Err(Error::invalid(
        "Cannot add the full selection. Check membership and remaining capacity.",
      ));
    }
    Ok(Keeping {
      ring: info.id,
      title: info.title,
      owner: info.owner,
      members,
      adds,
      left_out,
      not_back,
    })
  }

  /// The keeper's plan for rings it holds: each ring that has sites asking gets its whole list again with them
  /// added, all in one commit and one reveal (plan_rings_update). Refused when no ring has anyone to add.
  pub async fn plan_ring_keep(&self, keeping: &[Keeping], options: &Options) -> Result<Plan> {
    if self.ring_change_on_its_way().await? {
      return Err(Error::invalid(RING_ON_ITS_WAY));
    }
    let busy = keeping
      .iter()
      .filter(|k| !k.adds.is_empty())
      .collect::<Vec<_>>();
    if busy.is_empty() {
      let full = keeping.iter().find(|k| !k.left_out.is_empty());
      return Err(Error::invalid(match full {
        Some(k) => format!(
          "{} is full ({} members): open a suburb ring (\"{}\") for the {} asking",
          k.title,
          format_lit(MOST_RING_MEMBERS as u64),
          k.suburb(),
          k.left_out.len()
        ),
        None => "No site is asking for a keeper update".into(),
      }));
    }
    let mut lines = vec![match busy.as_slice() {
      [one] => format!(
        "Keep the webring {}: add the sites asking to join",
        one.title
      ),
      _ => format!(
        "Keep {} webrings in one go: add the sites asking to join",
        busy.len()
      ),
    }];
    for k in &busy {
      lines.push(format!(
        "  {}  {}: adds {} ({} → {} members)",
        k.ring,
        k.title,
        k.adds.join(", "),
        k.members.len(),
        k.members.len() + k.adds.len()
      ));
    }
    for k in keeping.iter().filter(|k| !k.left_out.is_empty()) {
      lines.push(format!(
        "  full      {} lists {}: {} more asking wait for a suburb ring (\"{}\")",
        k.title,
        format_lit(MOST_RING_MEMBERS as u64),
        k.left_out.len(),
        k.suburb()
      ));
    }
    let updates = busy
      .iter()
      .map(|k| RingUpdate {
        ring: k.ring.clone(),
        title: k.title.clone(),
        members: k.after(),
      })
      .collect::<Vec<_>>();
    self.rings_update(&updates, lines, options).await
  }

  /// A site's next version that joins or leaves webrings and keeps its files and its other rings: the commit alone
  /// (site::plan_ring_version), a child of the root, which this wallet holds. A ring joined must be a ring ord
  /// knows; a ring left must be one HEAD lists. The site is in a ring once the ring lists it too.
  pub async fn plan_site_rings(&self, change: &RingChange, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let root = &change.root;
    if !is_inscription_id(root) {
      return Err(Error::invalid(format!("{root} is not an inscription id")));
    }
    if change.join.is_empty() && change.leave.is_empty() {
      return Err(Error::invalid("Which webring to join or leave?"));
    }
    // a version still waiting for its block would be published over again on top of the old HEAD
    if let Some(dir) = &change.dir {
      let state = read_state(dir)?;
      if let Some(pending) = &state.pending
        && state.root.as_deref() == Some(root.as_str())
        && self
          .chain
          .ord()?
          .inscription(&pending.commit)
          .await?
          .is_none()
      {
        return Err(Error::invalid(format!(
          "The last version ({}) isn't in a block yet; try again after the next block (Litecoin makes one every \
           2.5 minutes, on average)",
          pending.commit
        )));
      }
    }
    let parent = self.held(&wallet, root, "Root").await?;
    let head = self.chain.head(root).await?.ok_or_else(|| {
      Error::invalid(format!(
        "{root} has no version in a block yet: publish one first"
      ))
    })?;
    let before = head_rings(Some(&head));
    let mut rings = before.clone();
    let mut titles = BTreeMap::new();
    for ring in &change.leave {
      if !before.contains(ring) {
        return Err(Error::invalid(format!(
          "{root}'s newest version doesn't list {ring}"
        )));
      }
      rings.retain(|r| r != ring);
      titles.insert(ring.clone(), self.ring_title(ring).await);
    }
    for ring in &change.join {
      if before.contains(ring) && !change.leave.contains(ring) {
        return Err(Error::invalid(format!(
          "{root}'s newest version lists {ring} already"
        )));
      }
      if !is_inscription_id(ring) {
        return Err(Error::invalid(format!("{ring} is not an inscription id")));
      }
      let title = match self.chain.op(ring).await? {
        Some(Op::Ring { title, .. }) => title,
        _ => {
          return Err(Error::invalid(format!(
            "{ring} is not a webring (or not in a block yet)"
          )));
        }
      };
      // where the mirror says, a ring's update is no ring to join: its id names no ring
      if let Some(api) = &self.chain.ni
        && let Ok(None) = api.ring_info(ring).await
      {
        return Err(Error::invalid(format!(
          "{ring} is a webring's update, not the ring: join the ring itself"
        )));
      }
      if !rings.contains(ring) {
        rings.push(ring.clone());
      }
      titles.insert(ring.clone(), Some(title));
    }
    if rings.len() > MOST_SITE_RINGS {
      return Err(Error::invalid(format!(
        "A site lists at most {MOST_SITE_RINGS} webrings (PROTOCOL.md, commit): leave one first"
      )));
    }
    let named = |ring: &String| match titles.get(ring).cloned().flatten() {
      Some(title) => short_title(&title),
      None => short_id(ring),
    };
    let message = change.message.clone().or_else(|| {
      Some(match (change.join.as_slice(), change.leave.as_slice()) {
        ([one], []) => format!("Joined {}", named(one)),
        ([], [one]) => format!("Left {}", named(one)),
        (join, leave) => format!(
          "Joined {}, left {}",
          join.iter().map(named).collect::<Vec<_>>().join(", "),
          leave.iter().map(named).collect::<Vec<_>>().join(", ")
        ),
      })
    });
    let version = plan_ring_version(&head, message, rings.clone())?;
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let funding = self.funding(options).await?;
    let plan = publish_version(&context, &parent, &version, funding, reveal_key())?;
    let mut draft = Draft::new(PlanKind::SitePublish, fee_rate, options);
    draft.checks.push(Check::Head {
      root: root.clone(),
      head: Some(head.id.clone()),
    });
    draft
      .summary
      .push(match (change.join.as_slice(), change.leave.as_slice()) {
        ([one], []) => format!("Join the webring {} with {root}", named(one)),
        ([], [one]) => format!("Leave the webring {} with {root}", named(one)),
        _ => format!("Change the webrings {root} lists"),
      });
    for ring in &version.joined {
      draft
        .summary
        .push(format!("  requests  {ring} ({})", named(ring)));
    }
    for ring in &version.left {
      draft
        .summary
        .push(format!("  leaves    {ring} ({})", named(ring)));
    }
    let kept = rings
      .iter()
      .filter(|r| before.contains(r))
      .cloned()
      .collect::<Vec<_>>();
    if !kept.is_empty() {
      draft
        .summary
        .push(format!("  keeps     {}", kept.join(", ")));
    }
    draft.summary.push(format!(
      "  files     {} as HEAD has them ({}): only the version's commit is inscribed, {}",
      version.reused.len(),
      head.id,
      format_bytes(version.bytes)
    ));
    if !version.joined.is_empty() {
      draft.summary.push(
        "  in        on confirmation for public neighborhoods. Independent rings must also list the site."
          .into(),
      );
    }
    let commit_id = plan.ids[0].clone();
    if let Some(dir) = &change.dir {
      draft.site_state = Some((
        dir.clone(),
        SiteState {
          network: Some(self.network().as_str().into()),
          root: Some(root.clone()),
          commit: Some(commit_id.clone()),
          files: Some(head.files()),
          pending: Some(Pending {
            commit: commit_id,
            reveal: plan.reveal.txid.to_string(),
          }),
        },
      ));
    }
    draft.reused = head
      .files()
      .into_iter()
      .map(|(path, id)| Reused { path, id })
      .collect();
    draft.inscribe(plan, "version", version_paths(&version));
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    draft.site = Some(root.clone());
    Ok(self.finish(draft))
  }

  /// A ring's title as its own inscription says it, for a plan's lines; None when ord can't say.
  async fn ring_title(&self, ring: &str) -> Option<String> {
    match self.chain.op(ring).await {
      Ok(Some(Op::Ring { title, .. })) => Some(title),
      _ => None,
    }
  }

  // --- guestbooks ---

  /// The root of the site a name points at, or the root id given, with what the plan calls it.
  async fn guestbook_site(&self, site: &str) -> Result<(String, String)> {
    if is_inscription_id(site) {
      return Ok((site.into(), site.into()));
    }
    let name = normalize_name(site).ok_or_else(|| not_a_name(site))?;
    let info = self
      .chain
      .name(&name)
      .await?
      .ok_or_else(|| Error::invalid(format!("{name} is not registered")))?;
    let root = info
      .set
      .map(|set| set.site)
      .ok_or_else(|| Error::invalid(format!("{name} doesn't point at a site yet")))?;
    Ok((root, name))
  }

  /// The registration of the name a sign is from, as its parent: held by this wallet, a registration of that name,
  /// and the winning one when the indexer says which. A child of any other proves nothing: the entry would be
  /// anonymous, and paid for all the same.
  async fn signer(&self, wallet: &Wallet, name: &str, given: Option<&str>) -> Result<Parent> {
    let registration = self.registration(name, given).await?;
    let parent = self
      .held(wallet, &registration, "Name registration")
      .await?;
    match self.chain.op(&registration).await? {
      Some(Op::Name { name: held }) if held == name => {}
      _ => {
        return Err(Error::invalid(format!(
          "{registration} is not {name}'s registration"
        )));
      }
    }
    if self.chain.ni.is_some()
      && let Some(info) = self.chain.name(name).await?
      && info.registration.id != registration
    {
      return Err(Error::invalid(format!(
        "{name} is {}'s by the indexer, not {registration}'s: sign as a name this wallet holds",
        info.registration.id
      )));
    }
    Ok(parent)
  }

  /// The owner's rules for a guestbook, as the mirror has them: an error where a sign from `from` wouldn't count
  /// (PROTOCOL.md, `guestbook`), otherwise the plan's line about them.
  async fn guestbook_rules(&self, root: &str, target: &str, from: Option<&str>) -> Result<String> {
    let Some(ni) = &self.chain.ni else {
      return Ok(
        "  rules     unknown: no indexer configured (the site's owner can hide any entry)".into(),
      );
    };
    let Some(book) = ni.guestbook(root, Some(1), None).await? else {
      return Ok(format!(
        "  rules     unknown: the indexer at {} doesn't list guestbooks",
        ni.base()
      ));
    };
    let rules = &book.rules;
    match (rules.signers.as_str(), from) {
      ("nobody", _) => {
        return Err(Error::invalid(format!(
          "{target}'s guestbook is closed: its owner takes no entries"
        )));
      }
      ("names", None) => {
        return Err(Error::invalid(format!(
          "{target}'s guestbook takes entries from names only: sign as a name this wallet holds"
        )));
      }
      _ => {}
    }
    if let Some(name) = from
      && rules.hide.iter().any(|hidden| hidden == name)
    {
      return Err(Error::invalid(format!(
        "{target}'s owner hides every entry from {name}"
      )));
    }
    Ok(format!(
      "  rules     {}; {} so far",
      if rules.signers == "names" {
        "names only"
      } else {
        "anyone may sign"
      },
      match book.count {
        1 => "1 entry".to_string(),
        n => format!("{} entries", format_lit(n)),
      }
    ))
  }

  /// Sign a site's guestbook: a `sign` op with the message, for the site a name points at (or a root id), which the
  /// signer keeps. As a name this wallet holds, it is a child of the name's registration, which proves the name;
  /// otherwise it is anonymous. Refused where it wouldn't count: not a site, or against its owner's rules.
  pub async fn plan_guestbook_sign(&self, request: &Sign, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let from = request
      .from
      .as_deref()
      .map(|name| normalize_name(name).ok_or_else(|| not_a_name(name)))
      .transpose()?;
    let (root, target) = self.guestbook_site(&request.site).await?;
    let op = sign_op(&root, from.as_deref(), &request.message)?;
    if self.chain.ord()?.inscription(&root).await?.is_none() {
      return Err(Error::invalid(format!(
        "{root} is not an inscription (or not indexed yet)"
      )));
    }
    if self.chain.head(&root).await?.is_none() {
      return Err(Error::invalid(format!(
        "{target} is not a site with a version in a block, so it has no guestbook yet"
      )));
    }
    let rules = self
      .guestbook_rules(&root, &target, from.as_deref())
      .await?;
    let signer = match &from {
      Some(name) => Some(
        self
          .signer(&wallet, name, request.registration.as_deref())
          .await?,
      ),
      None => None,
    };
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let plan = flows::sign_guestbook(
      &context,
      signer.as_ref(),
      &op,
      self.funding(options).await?,
      reveal_key(),
    )?;
    let mut draft = Draft::new(PlanKind::GuestbookSign, fee_rate, options);
    draft.summary.push(format!("Sign {target}'s guestbook"));
    draft.summary.push(match &from {
      Some(name) => format!("  from      {name} (a child of its registration, which proves it)"),
      None => "  from      anonymous (no name)".into(),
    });
    draft
      .summary
      .push(format!("  message   {:?}", request.message));
    if target != root {
      draft.summary.push(format!("  site      {root}"));
    }
    draft.summary.push(rules);
    draft.inscribe(plan, "sign", vec![None]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    draft.name = (target != root).then_some(target);
    Ok(self.finish(draft))
  }

  /// The rules of a site's guestbook, as its holder sets them: who may sign, and the entries and names it hides. A
  /// `guestbook` child of the site's root, so only the root's holder can make one; the newest one wins, and what the
  /// request leaves out is kept as the mirror has it now.
  pub async fn plan_guestbook_rules(&self, request: &Rules, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let (root, target) = self.guestbook_site(&request.site).await?;
    let parent = self.held(&wallet, &root, "The site's root").await?;
    if self.chain.head(&root).await?.is_none() {
      return Err(Error::invalid(format!(
        "{target} is not a site with a version in a block, so it has no guestbook yet"
      )));
    }
    let now = match &self.chain.ni {
      Some(ni) => ni
        .guestbook(&root, Some(1), None)
        .await?
        .map(|book| book.rules),
      None => None,
    };
    let signers = request
      .signers
      .or_else(|| {
        now
          .as_ref()
          .and_then(|rules| Signers::parse(&rules.signers))
      })
      .unwrap_or(Signers::Anyone);
    let hide = match &request.hide {
      Some(hide) => hidden(hide)?,
      None => now
        .as_ref()
        .map(|rules| rules.hide.clone())
        .unwrap_or_default(),
    };
    // the defaults are left out: `{"p":"ni","op":"guestbook"}` puts them back
    let op = guestbook_op(
      (!hide.is_empty()).then(|| hide.clone()),
      (signers != Signers::Anyone).then_some(signers),
    )?;
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let plan = child_op(
      &context,
      &parent,
      &op,
      self.funding(options).await?,
      reveal_key(),
    )?;
    let mut draft = Draft::new(PlanKind::GuestbookRules, fee_rate, options);
    draft
      .summary
      .push(format!("Set the rules of {target}'s guestbook"));
    draft.summary.push(format!(
      "  signers   {}",
      match signers {
        Signers::Anyone => "anyone may sign",
        Signers::Names => "names only",
        Signers::Nobody => "closed: nobody may sign",
      }
    ));
    draft.summary.push(match hide.len() {
      0 => "  hides     nothing".into(),
      n => format!(
        "  hides     {n} entr{} and name{}: {}",
        if n == 1 { "y" } else { "ies" },
        if n == 1 { "" } else { "s" },
        hide.join(", ")
      ),
    });
    if now.is_none() && (request.signers.is_none() || request.hide.is_none()) {
      draft.summary.push(match &self.chain.ni {
        None => {
          "  note      no indexer to read the rules now from: the rest are the defaults".into()
        }
        Some(ni) => format!(
          "  note      the indexer at {} doesn't list guestbooks: the rest are the defaults",
          ni.base()
        ),
      });
    }
    if target != root {
      draft.summary.push(format!("  site      {root}"));
    }
    draft
      .summary
      .push("  replaces  the guestbook's earlier rules (the newest one wins)".into());
    draft.inscribe(plan, "guestbook", vec![None]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    draft.name = (target != root).then_some(target);
    draft.site = Some(root);
    Ok(self.finish(draft))
  }

  // --- anything ---

  /// Any files, one or a batch, with every option: content type, compression, metadata, metaprotocol, delegate,
  /// parents, one shared output or one each, postage and destination (Options).
  pub async fn plan_inscribe(&self, request: &Inscribe, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    if request.files.is_empty() {
      return Err(Error::invalid("Nothing to inscribe"));
    }
    let mut parents = Vec::new();
    for id in &request.parents {
      parents.push(self.held(&wallet, id, "Parent").await?);
    }
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let mut lines = Vec::new();
    let mut inscriptions = Vec::new();
    for (i, file) in request.files.iter().enumerate() {
      let label = file
        .name
        .clone()
        .unwrap_or_else(|| format!("file {}", i + 1));
      let content_type = match (&file.content_type, &file.name) {
        (Some(content_type), _) => content_type.clone(),
        (None, Some(name)) => content_type_for(name).into(),
        (None, None) if file.delegate.is_some() => String::new(),
        (None, None) => return Err(Error::invalid(format!("{label} needs a content type"))),
      };
      let mut body = file.body.clone();
      let mut encoding = None;
      let mut note = String::new();
      if let Some(compression) = file.compression {
        let compressed = compress(&body, compression)?;
        let name = match compression {
          Compression::Br => "br",
          Compression::Gzip => "gzip",
        };
        if compressed.len() < body.len() {
          note = format!(", {name} from {}", format_bytes(body.len()));
          body = compressed;
          encoding = Some(name.to_string());
        } else {
          note = format!(", as is ({name} wouldn't make it smaller)");
        }
      }
      let metadata = match &file.metadata {
        None => None,
        Some(Metadata::Cbor(cbor)) => Some(cbor.clone()),
        Some(Metadata::Json(json)) => {
          let mut cbor = Vec::new();
          ciborium::into_writer(json, &mut cbor)
            .map_err(|err| Error::invalid(format!("metadata: {err}")))?;
          Some(cbor)
        }
      };
      let children_of = file
        .parents
        .clone()
        .unwrap_or_else(|| request.parents.clone());
      lines.push(format!(
        "  {label}  {}, {}{note}",
        format_bytes(body.len()),
        if content_type.is_empty() {
          "a delegate"
        } else {
          &content_type
        }
      ));
      inscriptions.push((
        file.name.clone(),
        NewInscription {
          content_type: (!content_type.is_empty()).then_some(content_type),
          content_encoding: encoding,
          metaprotocol: file.metaprotocol.clone(),
          parents: children_of,
          delegate: file.delegate.clone(),
          metadata: metadata.filter(|m| !m.is_empty()),
          properties: None,
          property_encoding: None,
          body,
        },
      ));
    }
    let paths = inscriptions
      .iter()
      .map(|(name, _)| name.clone())
      .collect::<Vec<_>>();
    let outputs = match request.batch {
      Batch::Shared => vec![OutputSpec {
        address: context.address.clone(),
        value: Some(context.postage),
        inscriptions: inscriptions.into_iter().map(|(_, i)| i).collect(),
      }],
      Batch::Separate => inscriptions
        .into_iter()
        .map(|(_, inscription)| OutputSpec {
          address: context.address.clone(),
          value: Some(context.postage),
          inscriptions: vec![inscription],
        })
        .collect(),
    };
    let plan = plan_inscribe(InscribeRequest {
      network: self.network(),
      fee_rate,
      funding: self.funding(options).await?,
      change_address: context.change_address.clone(),
      parents,
      outputs,
      recovery_pubkey: context.recovery_pubkey,
      tip: context.tip.clone(),
      reveal_key: reveal_key(),
    })?;
    let n = request.files.len();
    let mut draft = Draft::new(PlanKind::Inscribe, fee_rate, options);
    draft.summary.push(format!(
      "Inscribe {n} file{}{}",
      if n == 1 { "" } else { "s" },
      if request.parents.is_empty() {
        String::new()
      } else {
        format!(" as children of {}", request.parents.join(", "))
      }
    ));
    draft.summary.extend(lines);
    draft.summary.push(format!(
      "  to        {}{}",
      context.address,
      match request.batch {
        Batch::Shared if n > 1 => ", all in one output, one sat apart",
        Batch::Separate if n > 1 => ", one output each",
        _ => "",
      }
    ));
    draft.inscribe(plan, "inscribe", paths);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    Ok(self.finish(draft))
  }

  // --- runes ---

  /// Mint a rune once: one transaction whose runestone mints it to the inscription address (or
  /// Options.destination), with the postage that stays with it. Refused when ord says the rune has no open mint
  /// (closed, capped out, not started), now and again at confirm.
  pub async fn plan_rune_mint(&self, rune: &str, options: &Options) -> Result<Plan> {
    self.plan_rune_mint_repeat(rune, 1, options).await
  }

  /// Mint a rune `times` times, as UniSat's and Xverse's repeat mints do. ord's runestone mints once, so each mint is a
  /// transaction of its own, laid out as one mint's, each paid from the change of the one before (a chain, as Xverse
  /// chains them), the tip (with one) in the first alone. Up to CHAIN_TXS of them go out at once and the rest a block
  /// later, as a big publish's batches do (send_rest); those still waiting are never sent once ord says the cap is
  /// reached or the mint is over, and the coins they would have spent stay the wallet's. Refused when the rune has no
  /// open mint, when fewer than `times` mints are left of its cap by ord's count, for 0 or more than MOST_MINTS, and at
  /// confirm when that is no longer so. The fee guards (check_fees) hold for the transactions together.
  pub async fn plan_rune_mint_repeat(
    &self,
    rune: &str,
    times: u32,
    options: &Options,
  ) -> Result<Plan> {
    if times == 0 {
      return Err(Error::invalid("Mint it once or more"));
    }
    if times > MOST_MINTS {
      return Err(Error::invalid(format!(
        "At most {MOST_MINTS} mints go in one plan, not {times}: mint the rest once these are out"
      )));
    }
    let wallet = self.planner()?;
    let info = self.mintable(rune.trim()).await?;
    let id = rune_id(&info.id)?;
    let name = info.entry.spaced_rune.clone();
    let left = mints_left(&info);
    if times > 1 {
      match left {
        Some(left) if left >= u128::from(times) => {}
        Some(left) => {
          return Err(Error::invalid(format!(
            "{name} has {} mint{} left of its cap, by ord's count: mint it at most {} times",
            grouped(&left.to_string()),
            if left == 1 { "" } else { "s" },
            grouped(&left.to_string())
          )));
        }
        None => {
          return Err(Error::BadReply {
            url: format!("{}/rune/{name}", self.chain.ord()?.base()),
            reason:
              "its cap and mints aren't whole numbers, so no repeat can be checked against them"
                .into(),
          });
        }
      }
    }
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let mut funding = self.funding(options).await?;
    let available = funding
      .iter()
      .map(|coin| coin.value)
      .fold(0u64, u64::saturating_add);
    let mut plans: Vec<SendPlan> = Vec::new();
    for k in 0..times {
      let mut extra = Vec::new();
      if k == 0
        && let Some(tip) = &context.tip
      {
        extra.push(tx_out(&tip.script(self.network())?, tip.amount));
      }
      extra.push(tx_out(&mint_runestone(id), 0));
      let plan = plan_send_with(
        self.network(),
        fee_rate,
        &funding,
        &context.change_address,
        &context.address,
        Amount::Lit(context.postage),
        &extra,
      )
      .map_err(|err| match err {
        // the mints before this one, and this one for each still to come: about what the whole chain needs
        Error::InsufficientFunds { needed, .. } if k > 0 => Error::InsufficientFunds {
          needed: plans
            .iter()
            .map(|plan| plan.total)
            .fold(0u64, u64::saturating_add)
            .saturating_add(needed.saturating_mul(u64::from(times - k))),
          available,
        },
        err => err,
      })?;
      check_tx(&plan.tx)?;
      // the next is paid from what is left: the coins this one didn't spend, and its change
      funding.retain(|coin| !plan.inputs.contains(coin));
      funding.extend(plan.change.clone());
      plans.push(plan);
    }
    let sum_checked = |f: fn(&SendPlan) -> u64| {
      plans
        .iter()
        .try_fold(0u64, |acc, plan| acc.checked_add(f(plan)))
        .ok_or_else(|| Error::invalid("The repeat mint's total overflows"))
    };
    let fee = sum_checked(|plan| plan.fee)?;
    let vsize = sum_checked(|plan| plan.vsize as u64)?;
    let postage = sum_checked(|plan| plan.amount)?;
    let total = sum_checked(|plan| plan.total)?;
    let amount = info
      .entry
      .terms
      .as_ref()
      .and_then(|t| t.amount.as_ref())
      .map(ToString::to_string);
    let mut draft = Draft::new(PlanKind::RuneMint, fee_rate, options);
    draft.steps = plans
      .into_iter()
      .map(|plan| Step::Send {
        plan: Box::new(plan),
        kind: "mint",
        sweeps: Vec::new(),
      })
      .collect();
    draft.summary = match times {
      1 => vec![
        format!("Mint {name}"),
        match &amount {
          Some(amount) => format!(
            "  mints     {amount} of its smallest unit ({} decimals), once",
            info.entry.divisibility
          ),
          None => "  mints     once".into(),
        },
        format!("  to        {}", context.address),
        format!(
          "  fees      {} litoshis ({vsize} vB at {fee_rate} lit/vB)",
          format_lit(fee)
        ),
        format!(
          "  postage   {} litoshis (stays in the output that holds the runes)",
          format_lit(postage)
        ),
      ],
      _ => {
        let groups = sending_groups(&draft.steps);
        vec![
          format!("Mint {name} {times} times, a transaction each (a runestone mints once)"),
          match amount
            .as_deref()
            .and_then(|amount| amount.parse::<u128>().ok())
          {
            Some(each) => format!(
              "  mints     {} of its smallest unit ({} decimals) each, {} in all",
              grouped(&each.to_string()),
              info.entry.divisibility,
              grouped(&each.saturating_mul(u128::from(times)).to_string())
            ),
            None => format!("  mints     {times} times"),
          },
          format!(
            "  left      {} of its cap, by ord's count of mints in a block",
            grouped(&left.unwrap_or_default().to_string())
          ),
          format!("  to        {}, an output each", context.address),
          match groups.len() {
            1 => format!(
              "  sends     {times} transactions at once, each paid from the change of the one before"
            ),
            n => format!(
              "  sends     {times} transactions, each paid from the change of the one before: {} at once and the \
               rest over about {} more blocks, as a node takes no longer a chain of unconfirmed ones; once ord says \
               the cap is reached or the mint is over, those still waiting are never sent and their coins stay yours",
              groups[0].len(),
              n - 1
            ),
          },
          format!(
            "  fees      {} litoshis ({} vB at {fee_rate} lit/vB, {times} transactions)",
            format_lit(fee),
            format_lit(vsize)
          ),
          format!(
            "  postage   {} litoshis ({} stays in each output that holds the runes)",
            format_lit(postage),
            format_lit(context.postage)
          ),
        ]
      }
    };
    draft.summary.push(format!(
      "  total     {} litoshis = {} LTC",
      format_lit(total),
      format_ltc(total)
    ));
    draft.checks.push(Check::Mintable {
      rune: info.id,
      times,
    });
    Ok(self.finish(draft))
  }

  /// Send runes, as `ord wallet send` does (send.rs, plan_rune_send): `amount` of `rune` (its name, spacers optional,
  /// or its id) in its own units, to `to`, from this wallet's outputs that hold it (never one with an inscription on
  /// it), every other rune on them back at the inscription address. Refused when the amount has more decimals than
  /// the rune, is zero or is more than the wallet holds; at confirm, when one of those outputs is spent or holds
  /// something else by then.
  pub async fn plan_rune_send(
    &self,
    rune: &str,
    amount: &str,
    to: &str,
    options: &Options,
  ) -> Result<Plan> {
    self
      .plan_rune_send_batch(rune, &[(to.into(), amount.into())], options)
      .await
  }

  /// Send runes to several recipients in one transaction, as `ord wallet split` does and UniSat's multi-send: each
  /// `(address, amount)` gets its amount of `rune` (in its own units) on an output of its own, with postage, in the
  /// order given, from one runestone with an edict for each; what is left of the rune, and every other rune on the
  /// outputs spent, comes back to the inscription address by the runestone's pointer. One recipient is plan_rune_send.
  /// Refused as plan_rune_send is, for any recipient (named by its place), and when there are none, or more than fit
  /// a runestone of 83 bytes (about ten, fewer for large amounts).
  pub async fn plan_rune_send_batch(
    &self,
    rune: &str,
    recipients: &[(String, String)],
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    let rune = rune.trim();
    if recipients.is_empty() {
      return Err(Error::invalid(format!("Name someone to send {rune} to")));
    }
    let ord = self.chain.ord()?;
    let info = ord
      .rune(rune)
      .await?
      .ok_or_else(|| Error::NotFound(format!("No rune {rune} on {}", ord.base())))?;
    let id = rune_id(&info.id)?;
    let name = info.entry.spaced_rune.clone();
    let divisibility = info.entry.divisibility;
    let several = recipients.len() > 1;
    let mut to_each = Vec::new();
    for (k, (to, amount)) in recipients.iter().enumerate() {
      let to = to.trim();
      let units = parse_amount(amount, divisibility, &name).map_err(|error| match error {
        Error::Invalid(why) if several => Error::Invalid(format!("Recipient {}: {why}", k + 1)),
        error => error,
      })?;
      let which = match several {
        true => format!("Recipient {}", k + 1),
        false => "Recipient".into(),
      };
      output_script(to, self.network(), &which)?;
      to_each.push(RuneRecipient {
        to: to.into(),
        amount: units,
      });
    }
    let units = to_each
      .iter()
      .map(|recipient| recipient.amount)
      .fold(0, u128::saturating_add);
    let fee_rate = self.fee_rate(options).await?;
    let runic = self.runic().await?;
    let runes_address = addresses::inscription_address(&wallet);
    let plan = plan_rune_send(&RuneSendRequest {
      network: self.network(),
      fee_rate,
      id,
      rune: name.clone(),
      divisibility,
      recipients: to_each.clone(),
      runic: runic.clone(),
      funding: self.funding(options).await?,
      runes_address: runes_address.clone(),
      change_address: self.change_address(&wallet)?,
      postage: options.postage.unwrap_or(DEFAULT_POSTAGE),
    })?;
    check_tx(&plan.tx)?;
    let spent = runic
      .iter()
      .filter(|output| plan.inputs[..plan.runic].contains(&output.utxo))
      .collect::<Vec<_>>();
    let held = spent
      .iter()
      .map(|output| output.holds(&name))
      .fold(0, u128::saturating_add);
    let mut others = spent
      .iter()
      .flat_map(|output| &output.runes)
      .filter(|(other, _)| !same_rune(other, &name))
      .map(|(other, _)| other.as_str())
      .collect::<Vec<_>>();
    others.sort();
    others.dedup();
    let shown = |units: u128| {
      format!(
        "{} {name}",
        crate::plan::grouped(&format_amount(units, divisibility))
      )
    };
    let n = spent.len();
    let postage = options.postage.unwrap_or(DEFAULT_POSTAGE);
    let mut draft = Draft::new(PlanKind::RuneSend, fee_rate, options);
    draft.summary = match several {
      false => vec![format!("Send {} to {}", shown(units), to_each[0].to)],
      true => {
        let mut lines = vec![format!(
          "Send {} to {} recipients in one transaction, an output each",
          shown(units),
          to_each.len()
        )];
        for (k, recipient) in to_each.iter().enumerate() {
          lines.push(format!(
            "  output {}  {} to {}",
            k + 2,
            shown(recipient.amount),
            recipient.to
          ));
        }
        lines
      }
    };
    draft.summary.extend([
      format!(
        "  from      {n} output{} of this wallet, with {} in all",
        if n == 1 { "" } else { "s" },
        shown(held)
      ),
      format!(
        "  back      {}{}, to {runes_address}",
        shown(held.saturating_sub(units)),
        if others.is_empty() {
          String::new()
        } else {
          format!(", and the other runes on them ({})", others.join(", "))
        }
      ),
      format!(
        "  fee       {} litoshis ({} vB at {fee_rate} lit/vB)",
        format_lit(plan.fee),
        plan.vsize
      ),
      format!(
        "  postage   {} litoshis go with the runes{} and {} stay with yours (the outputs spent held {}; coins add {})",
        format_lit(plan.amount),
        match several {
          true => format!(" ({} to each recipient)", format_lit(postage)),
          false => String::new(),
        },
        format_lit(plan.tx.output[1].value.to_sat()),
        format_lit(spent.iter().map(|output| output.utxo.value).sum::<u64>()),
        format_lit(plan.total - plan.fee)
      ),
      format!(
        "  total     {} litoshis = {} LTC",
        format_lit(plan.total),
        format_ltc(plan.total)
      ),
      match several {
        false => "  after     whoever holds that address holds the runes; this can't be undone".into(),
        true => "  after     whoever holds each address holds its runes; this can't be undone".into(),
      },
    ]);
    for output in spent {
      draft.checks.push(Check::Runes {
        outpoint: output.utxo.outpoint().to_string(),
        runes: output.runes.clone(),
      });
    }
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "runes",
      sweeps: Vec::new(),
    });
    Ok(self.finish(draft))
  }

  /// Etch a new rune, as `ord wallet batch` does (etch.rs): a commit now, and a reveal, signed with it and kept in the
  /// journal, that goes out once the commit is five blocks deep (advance) and etches the rune with an inscription,
  /// the premine going to the inscription address (or Options.destination). Refused, before anything is paid, by
  /// ord's checks: a name that isn't a rune's, is reserved, too short for the block the reveal lands in, or etched
  /// already (by ord, or by this wallet's own etching on its way); bad terms or a supply of nothing; a runestone past
  /// 83 bytes. At confirm, the rune must still be unetched.
  pub async fn plan_rune_etch(&self, request: &EtchRequest, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let tip = self.chain.tip().await?;
    let etched = etching(request, self.network(), tip)?;
    let name = etched.spaced.to_string();
    self.unetched(&name).await?;
    // each parent is spent in the reveal and comes straight back, as a site's root does in a version's reveal
    let mut parents = Vec::new();
    for id in &request.parents {
      parents.push(self.held(&wallet, id, "Parent").await?);
    }
    let fee_rate = self.fee_rate(options).await?;
    let context = self.context(&wallet, fee_rate, options).await?;
    let (file, inscription) = match &request.file {
      Some(file) => {
        let content_type = match (&file.content_type, &file.name) {
          (Some(content_type), _) => content_type.clone(),
          (None, Some(file_name)) => content_type_for(file_name).into(),
          (None, None) => "application/octet-stream".into(),
        };
        (
          format!(
            "{} ({content_type}, {})",
            file.name.as_deref().unwrap_or("a file"),
            format_bytes(file.body.len())
          ),
          NewInscription {
            content_type: Some(content_type),
            parents: request.parents.clone(),
            body: file.body.clone(),
            ..NewInscription::default()
          },
        )
      }
      None => (
        format!("its name, \"{name}\", as text"),
        NewInscription {
          content_type: Some("text/plain;charset=utf-8".into()),
          parents: request.parents.clone(),
          body: name.clone().into_bytes(),
          ..NewInscription::default()
        },
      ),
    };
    let mut outputs = Vec::new();
    if etched.premine > 0 {
      let script = output_script(&context.address, self.network(), "Destination")?;
      outputs.push(tx_out(&script, context.postage));
    }
    outputs.push(runestone_output(&etched));
    let plan = plan_inscribe_with(
      InscribeRequest {
        network: self.network(),
        fee_rate,
        funding: self.funding(options).await?,
        change_address: context.change_address.clone(),
        parents,
        outputs: vec![OutputSpec {
          address: context.address.clone(),
          value: Some(context.postage),
          inscriptions: vec![inscription],
        }],
        recovery_pubkey: context.recovery_pubkey,
        tip: context.tip.clone(),
        reveal_key: reveal_key(),
      },
      RevealExtras {
        rune: Some(etched.commitment()),
        outputs,
        sequence: Some(reveal_sequence()),
      },
    )?;
    check_runestone(&plan.reveal.tx, &etched)?;
    check_tx(&plan.reveal.tx)?;
    let divisibility = request.divisibility;
    let units = |units: u128| match request.symbol {
      Some(symbol) => format!("{} {symbol}", format_amount(units, divisibility)),
      None => format!("{} {name}", format_amount(units, divisibility)),
    };
    let mut draft = Draft::new(PlanKind::RuneEtch, fee_rate, options);
    draft.summary.push(format!("Etch the rune {name}"));
    draft.summary.push(format!(
      "  symbol    {}; {divisibility} decimal{}{}",
      request.symbol.unwrap_or('¤'),
      if divisibility == 1 { "" } else { "s" },
      if request.turbo { "; turbo" } else { "" }
    ));
    if etched.premine > 0 {
      draft.summary.push(format!(
        "  premine   {} to {}",
        units(etched.premine),
        context.address
      ));
    }
    if let (Some(terms), Some(amount)) = (&request.terms, etched.amount) {
      draft.summary.push(format!(
        "  mints     {} mint{} of {} each, open to anyone {}",
        terms.cap,
        if terms.cap == 1 { "" } else { "s" },
        units(amount),
        mint_window(terms.height, terms.offset)
      ));
    } else {
      draft
        .summary
        .push("  mints     none: the premine is all there is".into());
    }
    draft
      .summary
      .push(format!("  supply    {} at most", units(etched.supply)));
    draft
      .summary
      .push(format!("  inscribes {file}, to {}", context.address));
    for parent in &request.parents {
      draft.summary.push(format!(
        "  parent    {parent}: the inscription is its child; it is spent in the reveal and comes straight back, and \
         stays where it is until then"
      ));
    }
    draft.summary.push(format!(
      "  reveal    etches the rune once the commit is 5 blocks deep (block {} at the earliest), about 6 blocks \
       (~15 minutes) in all: the commit goes now, and `noshi activity resume <id>` sends the reveal then, or the \
       app does on its own",
      etched.reveal_height - 1
    ));
    draft.blocks = u32::from(ordinals::Runestone::COMMIT_CONFIRMATIONS);
    draft.checks.push(Check::Unetched(name));
    draft.inscribe(plan, "etch", vec![None]);
    let cost = draft.cost_lines();
    draft.summary.extend(cost);
    Ok(self.finish(draft))
  }

  // --- money ---

  /// Pay any address from spendable coins (never from outputs that hold inscriptions or runes); `Amount::All`
  /// sends every spendable coin, minus the fee.
  pub async fn plan_send(&self, to: &str, amount: Amount, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let change = self.change_address(&wallet)?;
    let plan = plan_send(
      self.network(),
      fee_rate,
      &self.funding(options).await?,
      &change,
      to,
      amount,
    )?;
    let mut draft = Draft::new(PlanKind::Send, fee_rate, options);
    draft.summary = vec![
      format!("Send {} LTC to {to}", format_ltc(plan.amount)),
      format!(
        "  fee       {} litoshis ({} vB at {fee_rate} lit/vB)",
        format_lit(plan.fee),
        plan.vsize
      ),
      format!(
        "  total     {} LTC{}",
        format_ltc(plan.total),
        plan
          .change
          .as_ref()
          .map(|c| format!(", change {} back", format_ltc(c.value)))
          .unwrap_or_default()
      ),
    ];
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "send",
      sweeps: Vec::new(),
    });
    Ok(self.finish(draft))
  }

  /// Two small coins of money set aside in this wallet, each `each` litoshis, at receive(0), with the change back: what
  /// a purchase puts in front (asks.rs `app_ready`, which checks the wallet needs them). A payment to itself, kept and
  /// confirmed like any other.
  pub async fn plan_ready(&self, each: u64, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let change = self.change_address(&wallet)?;
    let to = wallet.receive(0).address;
    let script = output_script(&to, self.network(), "The wallet's own address")?;
    let plan = plan_send_with(
      self.network(),
      fee_rate,
      &self.funding(options).await?,
      &change,
      &to,
      Amount::Lit(each),
      &[tx_out(&script, each)],
    )?;
    let mut draft = Draft::new(PlanKind::Send, fee_rate, options);
    draft.summary = vec![
      format!(
        "Set aside two small coins for buying, {} LTC each, in this wallet",
        format_ltc(each)
      ),
      format!(
        "  fee       {} litoshis ({} vB at {fee_rate} lit/vB)",
        format_lit(plan.fee),
        plan.vsize
      ),
    ];
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "send",
      sweeps: Vec::new(),
    });
    Ok(self.finish(draft))
  }

  /// Split a coin of money into several (send.rs, plan_split): `coin` (an outpoint, from `noshi coins`), or the largest
  /// spendable one, into `split`'s coins at receive(0), the wallet's coin address, with change back for given amounts.
  /// Only a spendable coin: never one with inscriptions or runes on it, nor a frozen one or one a purchase holds
  /// (Ni::funding). Nothing leaves the wallet but the fee.
  pub async fn plan_split(
    &self,
    coin: Option<&str>,
    split: &Split,
    options: &Options,
  ) -> Result<Plan> {
    let wallet = self.planner()?;
    if options.coins.is_some() {
      return Err(Error::invalid(
        "A split takes its one coin as the coin to split, not as coins to pay with",
      ));
    }
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let coin = match coin.map(str::trim).filter(|coin| !coin.is_empty()) {
      Some(outpoint) => self
        .funding(&Options {
          coins: Some(vec![outpoint.into()]),
          ..options.clone()
        })
        .await?
        .remove(0),
      None => self
        .funding(options)
        .await?
        .into_iter()
        .max_by_key(|coin| coin.value)
        .ok_or(Error::InsufficientFunds {
          needed: 1,
          available: 0,
        })?,
    };
    let to = wallet.receive(0).address;
    let change = self.change_address(&wallet)?;
    let plan = plan_split(self.network(), fee_rate, &coin, &to, &change, split)?;
    let count = plan.tx.output.len() - usize::from(plan.change.is_some());
    let mut draft = Draft::new(PlanKind::Split, fee_rate, options);
    draft.summary = vec![
      match split {
        Split::Even(n) => format!(
          "Split a coin of {} LTC into {n} coins of {} LTC each, in this wallet",
          format_ltc(coin.value),
          format_ltc(plan.tx.output[0].value.to_sat())
        ),
        Split::Amounts(amounts) => format!(
          "Split a coin of {} LTC into {} coin{} of the amounts given, in this wallet",
          format_ltc(coin.value),
          amounts.len(),
          if amounts.len() == 1 { "" } else { "s" }
        ),
      },
      format!(
        "  coin      {} ({} litoshis)",
        coin.outpoint(),
        format_lit(coin.value)
      ),
      format!(
        "  into      {count} coin{} at {to}: {}",
        if count == 1 { "" } else { "s" },
        plan.tx.output[..count]
          .iter()
          .map(|o| format_lit(o.value.to_sat()))
          .collect::<Vec<_>>()
          .join(", ")
      ),
    ];
    if let Some(back) = &plan.change {
      draft.summary.push(format!(
        "  change    {} litoshis back at {}",
        format_lit(back.value),
        back.address
      ));
    }
    draft.summary.extend([
      format!(
        "  fee       {} litoshis ({} vB at {fee_rate} lit/vB)",
        format_lit(plan.fee),
        plan.vsize
      ),
      format!(
        "  total     {} litoshis from your money: only the fee leaves the wallet",
        format_lit(plan.total)
      ),
    ]);
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "split",
      sweeps: Vec::new(),
    });
    Ok(self.finish(draft))
  }

  /// A message to sign with one of the wallet's keys (message.rs, BIP-322 simple), shown as a plan so it goes the one
  /// way everything the wallet signs goes: the review sheet in the app, the plan and its yes at the terminal, and for
  /// an agent the user's approval, always (allowance.rs: no allowance covers it). Its confirm signs and returns the
  /// signature in the operation; nothing moves, nothing is paid, and nothing is sent anywhere. The message is shown
  /// whole, its control and direction characters as spaces (it may be anyone's words).
  pub async fn plan_message_sign(&self, request: &MessageSign) -> Result<Plan> {
    let wallet = self.planner()?;
    check_message(&request.message)?;
    self.discover(&wallet).await?;
    let address = match request.address.as_deref().map(str::trim) {
      Some(address) if !address.is_empty() => address.to_string(),
      _ => addresses::inscription_address(&wallet),
    };
    crate::address::taproot_script(&address, self.network(), "Address")?;
    if wallet.owns(&address).is_none() {
      return Err(Error::invalid(format!(
        "{address} is not an address of this wallet, so it can't sign for it"
      )));
    }
    let now = self.now();
    let tag = sha256::Hash::hash(b"ni/message/sign").to_byte_array();
    let id = sha256::Hash::hash(
      &[
        &tag[..],
        self.network().as_str().as_bytes(),
        address.as_bytes(),
        request.message.as_bytes(),
        &now.to_be_bytes(),
      ]
      .concat(),
    )
    .to_string();
    let mut summary = vec![format!("Sign a message as {address}")];
    for (i, line) in request.message.split('\n').enumerate() {
      let clean = line
        .chars()
        .map(|c| {
          match c.is_control()
            || ('\u{202a}'..='\u{202e}').contains(&c)
            || ('\u{2066}'..='\u{2069}').contains(&c)
          {
            true => ' ',
            false => c,
          }
        })
        .collect::<String>();
      summary.push(match i {
        0 => format!("  message   {clean}"),
        _ => format!("            {clean}"),
      });
    }
    summary.extend([
      format!(
        "  signs     with the key of {address}, as BIP-322 (bip322-simple): nothing moves and nothing is paid"
      ),
      "  after     whoever has the signature can show that this address signed these words: sign only what you mean"
        .into(),
    ]);
    let plan = Plan {
      id,
      kind: PlanKind::MessageSign,
      network: self.network(),
      summary,
      fee_rate: 0.0,
      inscriptions: Vec::new(),
      reused: Vec::new(),
      txs: Vec::new(),
      fees: Fees::default(),
      payments: Vec::new(),
      blocks: 0,
      expires_at: Some(iso_time(now + PLAN_LIFETIME_MS)),
      picked_by_hand: None,
      account: self.account(),
    };
    Ok(self.keep(Prepared {
      plan,
      steps: Vec::new(),
      checks: Vec::new(),
      expires_ms: now + PLAN_LIFETIME_MS,
      name: None,
      site: None,
      site_state: None,
      message: Some((address, request.message.clone())),
    }))
  }

  /// Sweep back commit outputs whose reveal never confirmed (refused, replaced or lost), from the journal, the `ni`
  /// CLI's entries included.
  pub async fn plan_recover(&self, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let network = self.network().as_str();
    let mut stuck: Vec<journal::Entry> = Vec::new();
    for entry in journal::entries(self.store.as_ref())? {
      let Some(commit) = &entry.commit else {
        continue;
      };
      if entry.network != network || entry.state == RECOVERED {
        continue;
      }
      // an etching's commit maturing: its reveal is on its way (advance), unless the rune was etched by someone else
      // first, when its reveal can't count
      if is_maturing(&entry) {
        continue;
      }
      // spent (in a block or the mempool): the reveal went through; unknown: never sent, nothing to recover
      if self
        .chain
        .commit_status(&commit.txid.to_string(), commit.vout)
        .await?
        .is_none()
      {
        continue;
      }
      stuck.push(entry);
    }
    if stuck.is_empty() {
      return Err(Error::invalid(
        "Nothing to recover: every commit in the journal was revealed or swept",
      ));
    }
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let to = self.change_address(&wallet)?;
    let commits = stuck
      .iter()
      .map(|e| e.commit.clone().expect("checked"))
      .collect::<Vec<CommitOutput>>();
    let plan = plan_recovery(self.network(), fee_rate, &commits, &to)?;
    let n = stuck.len();
    let mut draft = Draft::new(PlanKind::Recover, fee_rate, options);
    draft.summary.push(format!(
      "Recover {n} commit output{} whose reveal never confirmed",
      if n > 1 { "s" } else { "" }
    ));
    for entry in &stuck {
      let commit = entry.commit.as_ref().expect("checked");
      draft.summary.push(format!(
        "  {:<8}  {}:{}  {} litoshis",
        entry.kind,
        commit.txid,
        commit.vout,
        format_lit(commit.value)
      ));
    }
    draft.summary.push(format!(
      "  fee       {} litoshis; {} LTC back to {to}",
      format_lit(plan.fee),
      format_ltc(plan.amount)
    ));
    draft.summary.push(
      "  The inscriptions in them will not happen; publish again afterwards if you still want them.".into(),
    );
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "recover",
      sweeps: stuck.iter().map(|e| e.id.clone()).collect(),
    });
    Ok(self.finish(draft))
  }

  /// Give up an etching whose commit is maturing, as ord's pending etchings can be given up (`ord wallet pending`
  /// lists them; its `resume` clears one whose commit was spent some other way): the commit output swept back to the
  /// wallet by its recovery leaf, so the reveal held in the journal can never go. Nothing of the rune went on the
  /// chain, so its name stays free, and a parent the reveal would have spent stays where it is. `what` is the
  /// etching's operation id (its commit's txid) or its rune. Refused once its reveal went out, when it was given up
  /// already, or when its commit isn't on the network. A `recover` plan, confirmed like any; its operation then says
  /// the etching was given up (failed), and confirm refuses it if the reveal went out in between.
  pub async fn plan_abandon_etch(&self, what: &str, options: &Options) -> Result<Plan> {
    let wallet = self.planner()?;
    let network = self.network().as_str();
    let what = what.trim();
    let rune = crate::etch::spaced_rune(what)
      .ok()
      .map(|rune| rune.to_string());
    let named = |entry: &journal::Entry| {
      entry.id == what
        || entry.operation() == Some(what)
        || (rune.is_some()
          && entry
            .extra
            .get(crate::etch::RUNE)
            .and_then(serde_json::Value::as_str)
            == rune.as_deref())
    };
    let mut found = journal::entries(self.store.as_ref())?
      .into_iter()
      .filter(|entry| entry.network == network && entry.kind == "etch" && named(entry))
      .collect::<Vec<_>>();
    // the one still maturing, else the newest, to say why it can't be
    let entry = match found.iter().rposition(|entry| entry.state == journal::COMMITTED) {
      Some(at) => found.swap_remove(at),
      None => found.pop().ok_or_else(|| {
        Error::invalid(format!(
          "No etching of this wallet's is {what} on {network}: give its operation id (noshi rune pending lists \
           the etchings waiting) or its rune"
        ))
      })?,
    };
    let rune = entry
      .extra
      .get(crate::etch::RUNE)
      .and_then(serde_json::Value::as_str)
      .unwrap_or("its rune")
      .to_string();
    let id = entry.operation().unwrap_or(&entry.id).to_string();
    let (Some(commit), Some(reveal)) = (entry.commit.clone(), entry.reveal.clone()) else {
      return Err(Error::bug(format!("the etching {id} has no commit")));
    };
    match entry.state.as_str() {
      RECOVERED => {
        return Err(Error::invalid(format!(
          "The etching of {rune} was given up already: its commit came back by {}",
          entry.recovered_by.as_deref().unwrap_or("a sweep")
        )));
      }
      journal::SENT => {
        return Err(Error::invalid(format!(
          "The reveal of {rune} went out already ({}): the rune is etched or on its way, and its commit is spent, \
           so there is nothing to give up",
          reveal.txid
        )));
      }
      journal::COMMITTED => {}
      _ => {
        return Err(Error::invalid(format!(
          "The commit of {rune} never went out ({}), so there is nothing to bring back",
          commit.txid
        )));
      }
    }
    if self.chain.place(&reveal.txid).await? != crate::chain::Place::Unknown {
      return Err(Error::invalid(format!(
        "The reveal of {rune} went out already ({}): the rune is etched or on its way, so there is nothing to give \
         up",
        reveal.txid
      )));
    }
    let Some(status) = self
      .chain
      .commit_status(&commit.txid.to_string(), commit.vout)
      .await?
    else {
      return Err(Error::invalid(format!(
        "The commit output {}:{} of {rune} isn't on the network unspent (dropped, or spent some other way), so \
         there is nothing to bring back",
        commit.txid, commit.vout
      )));
    };
    let depth = match status.height {
      Some(height) => {
        let depth = (status.tip + 1).saturating_sub(height);
        if depth >= crate::etch::MATURE {
          format!(
            "{depth} blocks deep: deep enough, so its reveal goes on the next advance unless this goes first"
          )
        } else {
          format!("{depth} of {} blocks deep", crate::etch::MATURE)
        }
      }
      None => "in the mempool, not in a block yet".into(),
    };
    let fee_rate = self.fee_rate(options).await?;
    self.discover(&wallet).await?;
    let to = self.change_address(&wallet)?;
    let plan = plan_recovery(self.network(), fee_rate, std::slice::from_ref(&commit), &to)?;
    let mut draft = Draft::new(PlanKind::Recover, fee_rate, options);
    draft.summary.push(format!("Give up the etching of {rune}"));
    draft.summary.push(format!(
      "  commit    {}:{}  {} litoshis, {depth}",
      commit.txid,
      commit.vout,
      format_lit(commit.value)
    ));
    draft.summary.push(format!(
      "  reveal    {}, held in the journal: it never goes, so {rune} isn't etched and its name never goes on the \
       chain (anyone may etch it, this wallet too)",
      reveal.txid
    ));
    for coin in crate::etch::parent_coins(&entry) {
      draft.summary.push(format!(
        "  parent    {coin} stays where it is, free to move again"
      ));
    }
    draft.summary.push(format!(
      "  fee       {} litoshis ({} vB at {fee_rate} lit/vB); {} LTC back to {to}",
      format_lit(plan.fee),
      plan.vsize,
      format_ltc(plan.amount)
    ));
    draft.summary.push(
      "  after     it can't be resumed: etching it again is a new commit, its own fees, and 6 more blocks".into(),
    );
    draft.steps.push(Step::Send {
      plan: Box::new(plan),
      kind: "recover",
      sweeps: vec![entry.id.clone()],
    });
    Ok(self.finish(draft))
  }

  /// Sends again the signed reveals in the journal whose commit is still unspent. Their txids.
  pub async fn rebroadcast(&self) -> Result<Vec<String>> {
    let mut sent = Vec::new();
    for entry in journal::entries(self.store.as_ref())? {
      let (Some(commit), Some(reveal), Some(hex)) =
        (&entry.commit, &entry.reveal, &entry.hex.reveal)
      else {
        continue;
      };
      if entry.network != self.network().as_str() || entry.state == RECOVERED {
        continue;
      }
      // an etching's reveal is held until its commit matures, and sent then by advance, which checks the rune first
      if entry.state == journal::COMMITTED && entry.kind == "etch" {
        continue;
      }
      if self
        .chain
        .commit_status(&commit.txid.to_string(), commit.vout)
        .await?
        .is_none()
      {
        continue;
      }
      if self.chain.broadcast(hex, "reveal").await.is_ok() {
        sent.push(reveal.txid.clone());
      }
    }
    Ok(sent)
  }
}
