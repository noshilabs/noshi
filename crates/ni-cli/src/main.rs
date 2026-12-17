// noshi: The New Internet from the command line (docs/APP.md), on ni-core, and `noshi mcp` for agents (ni-agent).
//
// The same commands, flags, --json shapes and exit codes as the JavaScript reference (packages/skill), and more:
// the playground, the faucet, inscribing any files, coin control, a name pointed at a site in the plan that
// publishes it (`site publish --name`), guestbooks, the journal (activity), the network view (`noshi network`), agents
// and their approvals. Every command that spends shows its plan, then needs --yes (or a "y" at a terminal); --dry-run only
// shows it. --json prints one JSON object. Exit codes: 0 done, 1 error, 2 not sent (run it again with --yes).
// The passphrase comes from a terminal prompt (never echoed), NI_PASSPHRASE or --passphrase-stdin, never argv.

mod activity;
mod agents;
mod app;
mod browse;
mod connect;
mod ctx;
mod guestbook;
mod ltc20;
mod market;
mod name;
mod named;
mod network;
mod open;
mod out;
mod site;
mod spend;
mod update;
mod wallet;

use {
  clap::{Args, CommandFactory, FromArgMatches, Parser, Subcommand},
  ctx::Ctx,
  ni_core::{names::PRODUCT, plans::Publish},
  out::{Done, Fail},
  std::{path::PathBuf, process::ExitCode},
};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// noshi: names, sites and webrings on Litecoin (The New Internet)
#[derive(Parser)]
#[command(
  name = "noshi",
  about = "noshi: names, sites, webrings and inscriptions on Litecoin, from your own wallet (The New Internet)",
  after_help = "Start on the playground (play money):\n  noshi --network playground wallet create\n  noshi --network \
playground faucet\n  noshi --network playground name register alice.ltc\n\nEvery command that spends shows its plan \
first, then needs --yes (or a \"y\" at a terminal).\nExit codes: 0 done, 1 error, 2 not sent (run it again with \
--yes).",
  disable_help_subcommand = true
)]
struct Cli {
  /// Print one JSON object (for scripts and agents)
  #[arg(long, global = true)]
  json: bool,

  /// mainnet, testnet, regtest, or playground (play money)
  #[arg(long, global = true, value_name = "NETWORK")]
  network: Option<String>,

  /// noshi's folder [default: ~/.ni, or NI_HOME]
  #[arg(long, global = true, value_name = "DIR")]
  home: Option<PathBuf>,

  /// The wallet account to use, m/86'/2'/N' [default: the one in use: noshi wallet account]; with wallet create or
  /// import, the first account's number [default: 0]
  #[arg(long, global = true, value_name = "N")]
  account: Option<u32>,

  #[command(subcommand)]
  command: Option<Command>,
}

/// What a spend takes besides its own arguments: going ahead, and the Details.
#[derive(Args, Clone, Debug, Default)]
pub struct Spend {
  /// Send it without asking
  #[arg(short = 'y', long)]
  pub yes: bool,

  /// Only show the plan
  #[arg(long = "dry-run")]
  pub dry_run: bool,

  /// Litoshis per vbyte, 1 to 1000 [default: the configured or estimated rate]
  #[arg(long = "fee-rate", value_name = "LIT/VB")]
  pub fee_rate: Option<String>,

  /// Litoshis kept in each output that holds new inscriptions [default: 10000]
  #[arg(long, value_name = "LIT")]
  pub postage: Option<u64>,

  /// Spend exactly these coins (txid:vout, from `noshi coins`; repeat it or separate with commas)
  #[arg(long, value_name = "OUTPOINT", value_delimiter = ',')]
  pub coins: Vec<String>,

  /// Where new inscriptions go [default: the wallet's receive address]
  #[arg(long, value_name = "ADDRESS")]
  pub destination: Option<String>,

  /// Add a tip for The New Internet to what you inscribe or mint, in litoshis: a gift, never added unless you ask
  #[arg(long, value_name = "LIT")]
  pub tip: Option<u64>,

  /// The most fee one transaction, or a plan's together, may pay, in LTC [default: config maxFee, else 0.1, Litecoin
  /// Core's -maxtxfee]
  #[arg(long = "max-fee", value_name = "LTC")]
  pub max_fee: Option<String>,

  /// Show amounts in litoshis, and every input and output
  #[arg(long)]
  pub details: bool,

  /// Read the passphrase from stdin's first line (for scripts)
  #[arg(long = "passphrase-stdin")]
  pub passphrase_stdin: bool,
}

#[derive(Subcommand)]
enum Command {
  /// Network, servers, heights and the wallet's address
  #[command(after_help = "Example:\n  noshi --network playground status")]
  Status,

  /// The Litecoin network now: the node, the mempool and fees, the newest blocks with what happened on The New
  /// Internet in each, the indexes, and where your unfinished transactions are
  #[command(
    after_help = "Examples:\n  noshi --network playground network\n  noshi network --blocks 20 --json\n\nFrom the \
network's netview when it has one (config key netview), otherwise from its node, esplora and ord; what none of \
them tells shows as unknown."
  )]
  Network {
    /// How many of the newest blocks, 1 to 30 [default: 8]
    #[arg(long, value_name = "N")]
    blocks: Option<usize>,
  },

  /// Show the config, or set a server: network, then per network ord, rpc, indexer, esplora, faucet, netview, feeRate,
  /// maxFee, market
  #[command(
    after_help = "Examples:\n  noshi config\n  noshi config set network playground\n  noshi --network mainnet \
config set ord https://<mirror>\n\nInscribing is free: you pay the network fee, and the postage that stays with your \
inscription. Nothing else is charged."
  )]
  Config {
    #[command(subcommand)]
    action: Option<ConfigAction>,
  },

  /// The wallet: create, import, address, balance, send, recover, backup, sign and verify a message
  Wallet {
    #[command(subcommand)]
    action: WalletAction,
  },

  /// Sites with versions: init, publish, log, restore
  Site {
    #[command(subcommand)]
    action: SiteAction,
  },

  /// Names (any TLD: alice.ltc, bob.com): register, set, show, transfer
  Name {
    #[command(subcommand)]
    action: NameAction,
  },

  /// Webrings: list, create, update, join, leave, keep, show
  Ring {
    #[command(subcommand)]
    action: RingAction,
  },

  /// The network's files by what they are, newest first (Litecoin's, or Bitcoin's with --chain bitcoin)
  #[command(
    after_help = "Examples:\n  noshi files\n  noshi files --of image --limit 50\n  noshi files --of text/html --before <id>\n  \
noshi files --chain bitcoin --of model\n  noshi files types"
  )]
  Files {
    #[command(subcommand)]
    action: Option<FilesAction>,
    /// litecoin (this network's mirror) or bitcoin (the Bitcoin mirror)
    #[arg(long, global = true)]
    chain: Option<String>,
    /// A kind (image, code, font, audio, video, model, document, archive, program, text, data) or a type (image/png)
    #[arg(long)]
    of: Option<String>,
    /// Only files older than this one (its id, from the last line of a page)
    #[arg(long, value_name = "ID")]
    before: Option<String>,
    /// How many, 1 to 1000
    #[arg(long, default_value_t = 20)]
    limit: u32,
  },

  /// The network's names, newest first, each with the registration that holds it
  #[command(
    after_help = "Examples:\n  noshi names\n  noshi names --limit 100\n  noshi names --before <registration id>"
  )]
  Names {
    /// Only names registered before this one (its registration's id, from the last line of a page)
    #[arg(long, value_name = "ID")]
    before: Option<String>,
    /// How many, 1 to 1000
    #[arg(long, default_value_t = 20)]
    limit: u32,
  },

  /// A site's page as text: its words, its links numbered (open one with `noshi open <link>`), what it is and who holds it
  #[command(
    after_help = "Examples:\n  noshi open alice.ltc\n  noshi open alice.ltc/about.html\n  noshi open alice.ltc@1\n  noshi open \
<root id>/WWW/TheProject.html\n  noshi open '#309' --raw\n\nScripts and styles are left out; --raw prints the file as it \
is inscribed."
  )]
  Open {
    /// A name (alice.ltc, alice.ltc/about.html, alice.ltc@2), a site's root or a file's id, or #<number>
    place: String,
    /// Columns to wrap at [default: the terminal's, at most 100; 80 for a pipe]
    #[arg(long, value_name = "N")]
    width: Option<usize>,
    /// The file as it is inscribed, not as text
    #[arg(long)]
    raw: bool,
  },

  /// Runes: what this wallet holds, etch a new one (and the etchings waiting), mint one into this wallet, or send some
  /// to an address
  Rune {
    #[command(subcommand)]
    action: RuneAction,
  },

  /// LTC-20 tokens: balance, deploy, mint, transfer and send
  Ltc20 {
    #[command(subcommand)]
    action: Ltc20Action,
  },

  /// The Market (config key market): what is for sale, buy, sell, stop a sale, LTC-20, runes
  #[command(
    after_help = "Examples:\n  noshi market things\n  noshi market buy alice.ltc 0.5\n  noshi market sell <id> 1\n  \
noshi market stop <id>\n  noshi market sweep nosh 0.35\n  noshi market swap NOSHI•ROCKET 0.2"
  )]
  Market {
    #[command(subcommand)]
    action: Option<market::MarketAction>,
  },

  /// Guestbooks: sign a site's, list one, and your own site's rules (hide, unhide, signers)
  Guestbook {
    #[command(subcommand)]
    action: GuestbookAction,
  },

  /// Inscribe any files, one or a batch, with every option
  #[command(
    after_help = "Examples:\n  noshi inscribe art.png\n  noshi inscribe a.html b.html --batch separate --compress br\n  \
noshi inscribe note.txt --metadata '{\"title\":\"hi\"}' --parent <id>"
  )]
  Inscribe(name::InscribeArgs),

  /// Send any inscription this wallet holds to an address: its whole output, the fee from spendable coins
  Inscription {
    #[command(subcommand)]
    action: InscriptionAction,
  },

  /// Play coins from the playground's faucet (the playground only)
  #[command(after_help = "Example:\n  noshi --network playground faucet")]
  Faucet,

  /// The wallet's coins, for coin control: list, freeze, thaw, label, split
  #[command(
    after_help = "Examples:\n  noshi coins\n  noshi coins freeze <txid>:<vout>\n  noshi coins label <txid>:<vout> \
savings\n  noshi wallet send <address> 0.1 --coins <txid>:<vout>"
  )]
  Coins {
    #[command(subcommand)]
    action: Option<CoinsAction>,
  },

  /// The journal: what was sent and where it stands; move it along, resume, give up an etching, rebroadcast
  #[command(
    after_help = "Examples:\n  noshi activity\n  noshi activity resume <id>\n  noshi activity abandon <id>\n  noshi activity \
rebroadcast"
  )]
  Activity {
    #[command(subcommand)]
    action: Option<ActivityAction>,
  },

  /// Agents: list, connect (Claude Code, Claude Desktop, Cursor, Codex), policy, approvals, log
  Agents {
    #[command(subcommand)]
    action: AgentsAction,
  },

  /// Approve an agent's request: shows the plan, then sends it
  #[command(after_help = "Example:\n  noshi approve 5f2c81aa")]
  Approve {
    /// The request's id (noshi agents approvals)
    id: String,
    #[command(flatten)]
    spend: Spend,
  },

  /// Refuse an agent's request
  #[command(after_help = "Example:\n  noshi deny 5f2c81aa --reason \"not now\"")]
  Deny {
    /// The request's id (noshi agents approvals)
    id: String,
    /// What to tell the agent
    #[arg(long)]
    reason: Option<String>,
  },

  /// Check the passphrase; with --remember, keep it in the OS keychain so agents confirm by their allowances
  #[command(after_help = "Example:\n  noshi unlock --remember     (noshi lock forgets it)")]
  Unlock {
    /// Keep the passphrase in the OS keychain for `noshi mcp`
    #[arg(long)]
    remember: bool,
    /// Read the passphrase from stdin's first line
    #[arg(long = "passphrase-stdin")]
    passphrase_stdin: bool,
  },

  /// Forget the passphrase remembered for agents
  #[command(after_help = "Example:\n  noshi lock")]
  Lock,

  /// The MCP server for agents, over stdio (Claude, Cursor, Codex: see `noshi agents connect`)
  #[command(after_help = "Example:\n  noshi mcp --agent claude-code")]
  Mcp {
    /// The agent's id, for its allowance and the audit log
    #[arg(long, default_value = "mcp")]
    agent: String,
  },
}

#[derive(Subcommand)]
enum ConfigAction {
  /// Show it
  Show,
  /// Set a key for this network (an empty value clears it)
  #[command(
    after_help = "Examples:\n  noshi config set indexer https://<mirror>\n  noshi config set feeRate 2\n  noshi config set \
maxFee 0.5\n\nmaxFee is the most fee one transaction, or a plan's together, may pay, in LTC: 0.1 unless you raise it, \
as Litecoin Core's -maxtxfee. A plan past it is refused, and agents can't raise it."
  )]
  Set {
    /// network, or for this network ord, rpc, indexer, esplora, faucet, netview, feeRate, maxFee or market
    key: String,
    /// The value: a server's URL, a fee rate in lit/vB, an amount of LTC for maxFee [default: none, which clears it]
    value: Option<String>,
  },
}

#[derive(Subcommand)]
enum WalletAction {
  /// A new wallet, its phrase sealed with your passphrase
  #[command(
    after_help = "Example:\n  noshi wallet create\n  then, yourself, in a terminal: noshi wallet backup"
  )]
  Create {
    /// 12 or 24 words
    #[arg(long, default_value = "12")]
    words: String,
    /// Read the new passphrase from stdin's first line
    #[arg(long = "passphrase-stdin")]
    passphrase_stdin: bool,
  },
  /// A wallet from your recovery phrase (typed at a prompt, or on stdin)
  #[command(after_help = "Example:\n  noshi wallet import")]
  Import {
    /// Don't look for funds at the accounts after the first (BIP-44 discovery)
    #[arg(long = "no-discover")]
    no_discover: bool,
    /// Read the phrase, then the new passphrase, from stdin's first two lines
    #[arg(long = "passphrase-stdin")]
    passphrase_stdin: bool,
  },
  /// The receive address
  #[command(after_help = "Example:\n  noshi wallet address")]
  Address,
  /// Spendable LTC and the inscriptions held
  #[command(after_help = "Example:\n  noshi wallet balance")]
  Balance {
    /// Recheck previously issued change addresses for unspent outputs
    #[arg(long)]
    rescan_change: bool,
  },
  /// Pay from spendable coins (never from inscriptions)
  #[command(
    after_help = "Examples:\n  noshi wallet send <address> 0.01\n  noshi wallet send <address> all --yes"
  )]
  Send {
    address: String,
    /// LTC, like 0.01, or all
    amount: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Sweep back commits whose reveal never confirmed
  #[command(after_help = "Example:\n  noshi wallet recover --rebroadcast")]
  Recover {
    /// First send again the reveals that can still count
    #[arg(long)]
    rebroadcast: bool,
    #[command(flatten)]
    spend: Spend,
  },
  /// Show the recovery phrase (to a person at a terminal only)
  #[command(after_help = "Example:\n  noshi wallet backup")]
  Backup,
  /// The wallet's accounts: more wallets from the same phrase (m/86'/2'/N'), each with its own coins, inscriptions,
  /// names, sites, tokens, history and agent allowances
  #[command(
    after_help = "Examples:\n  noshi wallet account                  every account, the one in use marked\n  noshi \
                  wallet account add --name Savings\n  noshi wallet account use 1\n  noshi wallet account name 1 \
                  \"Market\"\n  noshi --account 1 wallet balance      one command on another account\n\nA new \
                  account starts empty. The recovery phrase backs up every account."
  )]
  Account {
    #[command(subcommand)]
    action: Option<AccountAction>,
  },
  /// Sign a message with one of this wallet's keys (BIP-322, as UniSat's bip322-simple), for a login or a proof that
  /// an address is yours. Shown first; nothing moves and nothing is paid
  #[command(
    after_help = "Examples:\n  noshi wallet sign-message \"market.example wants you to sign in, nonce 7c1d\"\n  noshi \
                  wallet sign-message - --address <address> < message.txt\n\nThe inscription address signs unless \
                  --address names another of this wallet's. Sign only what you mean: whoever has the signature can \
                  show the address signed it."
  )]
  SignMessage {
    /// The message, or - to read it from stdin
    message: String,
    /// The address that signs [default: the wallet's inscription address]
    #[arg(long)]
    address: Option<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Check a BIP-322 signature of a message by a Taproot address
  #[command(
    after_help = "Example:\n  noshi wallet verify-message <address> \"the message\" <signature>\n\nExit code 0 when it \
                  is the address's signature over the message, 1 when it isn't."
  )]
  VerifyMessage {
    address: String,
    message: String,
    /// base64, as sign-message (or UniSat's signMessage) gives it
    signature: String,
  },
}

#[derive(Subcommand)]
enum AccountAction {
  /// Every account, the one in use marked
  List,
  /// The next account of the phrase; it starts empty
  Add {
    /// What to call it
    #[arg(long)]
    name: Option<String>,
    /// Read the passphrase from stdin's first line
    #[arg(long = "passphrase-stdin")]
    passphrase_stdin: bool,
  },
  /// Put an account in use, for the terminal, the app and agents
  Use { account: u32 },
  /// Name an account ("" gives back its default name)
  Name { account: u32, name: String },
  /// Look for funds at the accounts after the last one (BIP-44 discovery, as a restore does) and add those that have
  /// any, stopping at the first that has none
  Discover {
    /// Read the passphrase from stdin's first line
    #[arg(long = "passphrase-stdin")]
    passphrase_stdin: bool,
  },
}

#[derive(Subcommand)]
enum InscriptionAction {
  /// Send an inscription to an address, as `ord wallet send` does: its whole output goes, so no sat of it is cut from
  /// the inscription, and the fee comes from spendable coins, never from another inscription's or a rune's coin.
  /// Refused when the output carries other inscriptions or runes too, unless --with-others; refused for one in a
  /// Market sale box (take it home first)
  #[command(
    after_help = "Examples:\n  noshi inscription send <inscription id> <address>\n  noshi inscription send <id> \
                  <address> --with-others    its output's other inscriptions and runes go too\n\nA name moves by its \
                  name: noshi name transfer alice.ltc <address>"
  )]
  Send {
    /// The inscription's id (from `noshi wallet balance`)
    id: String,
    /// The address that gets it
    to: String,
    /// Send the other inscriptions and runes on the same output along with it
    #[arg(long = "with-others")]
    with_others: bool,
    #[command(flatten)]
    spend: Spend,
  },
}

#[derive(Subcommand)]
enum SiteAction {
  /// A starter home page in a folder
  #[command(after_help = "Example:\n  noshi site init mysite")]
  Init {
    dir: PathBuf,
    /// home
    #[arg(long, default_value = "home")]
    template: String,
    /// Write over a folder that isn't empty
    #[arg(long)]
    force: bool,
  },
  /// Publish a folder: the first time a new site (its root and version 1), then each next version
  #[command(
    after_help = "Examples:\n  noshi site publish mysite\n  noshi site publish mysite --name alice.ltc\n  noshi site publish \
mysite -m \"new links\" --ring <ring>"
  )]
  Publish {
    dir: PathBuf,
    /// The site's root id (the folder remembers it)
    #[arg(long)]
    root: Option<String>,
    /// The version's message
    #[arg(short = 'm', long)]
    message: Option<String>,
    /// A webring this version lists (repeat it): the whole list [default: the newest version's]
    #[arg(long = "ring", value_name = "RING")]
    rings: Vec<String>,
    /// A name of this wallet to point at the site in the same plan (it keeps its records)
    #[arg(long, value_name = "NAME")]
    name: Option<String>,
    /// A new site's description, kept in its root for good (its title is the front page's)
    #[arg(long, value_name = "TEXT")]
    description: Option<String>,
    /// A new site's type, kept in its root for good: site or app
    #[arg(long = "type", value_name = "TYPE")]
    kind: Option<String>,
    #[command(flatten)]
    credits: Box<site::Credits>,
    #[command(flatten)]
    spend: Spend,
  },
  /// The sites this wallet holds: each root, its newest version and the names pointing at it
  #[command(after_help = "Example:\n  noshi site list")]
  List,
  /// Every version of a site
  #[command(after_help = "Example:\n  noshi site log mysite")]
  Log {
    /// A published folder, or a root id
    site: String,
  },
  /// Restore an old version as the newest (only its commit is inscribed)
  #[command(after_help = "Example:\n  noshi site restore mysite 1")]
  Restore {
    /// A published folder, a root id, or a name
    site: String,
    /// The version's number, as `noshi site log` shows it: 1 or v1
    #[arg(value_parser = version_number)]
    version: u64,
    /// Webrings [default: the newest version's]
    #[arg(long = "ring", value_name = "RING")]
    rings: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
}

#[derive(Subcommand)]
enum NameAction {
  /// Claim a name: the commit now, the reveal after a block
  #[command(after_help = "Example:\n  noshi name register alice.ltc")]
  Register {
    name: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Point a name at a site, with records
  #[command(
    after_help = "Example:\n  noshi name set alice.ltc --site mysite --record email=alice@example.com"
  )]
  Set {
    name: String,
    /// A published folder, or a root id
    #[arg(long)]
    site: Option<String>,
    /// key=value (repeat it)
    #[arg(long = "record", value_name = "KEY=VALUE")]
    records: Vec<String>,
    /// The registration's id [default: names.json, or the indexer]
    #[arg(long)]
    registration: Option<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// A name's registration, site, records and whether it is final (needs an indexer)
  #[command(after_help = "Example:\n  noshi name show alice.ltc")]
  Show { name: String },
  /// Move a name (or any inscription held) to another address
  #[command(after_help = "Example:\n  noshi name transfer alice.ltc <address>")]
  Transfer {
    /// A name, or an inscription id
    what: String,
    to: String,
    #[command(flatten)]
    spend: Spend,
  },
}

#[derive(Subcommand)]
enum FilesAction {
  /// Each kind of file, how many there are, and its fullest types
  #[command(after_help = "Examples:\n  noshi files types\n  noshi files types --chain bitcoin")]
  Types,
}

#[derive(Subcommand)]
enum RuneAction {
  /// What this wallet holds of each rune, and each output holding it (a lot, when it holds that rune alone)
  #[command(after_help = "Example:\n  noshi rune balance")]
  Balance,
  /// Mint a rune: one transaction whose runestone mints it to this wallet, or several with --repeat (UniSat's repeat
  /// mint), a transaction each. Costs the network fee and the postage that stays with it, for each; refused when the
  /// rune has no open mint, or fewer mints are left of its cap than asked
  #[command(
    after_help = "Examples:\n  noshi rune mint UNCOMMON•GOODS\n  noshi rune mint 2675600:1 --yes\n  noshi rune mint \
                  UNCOMMON•GOODS --repeat 10    ten mints, each paid from the change of the one before"
  )]
  Mint {
    /// The rune's name (spacers optional) or its id, like 2675600:1
    rune: String,
    /// Mint it this many times, a transaction each (a runestone mints once), each paid from the change of the one
    /// before: 24 go out at once and the rest a block later, none once its cap is reached; at most 100
    #[arg(long, value_name = "N", default_value_t = 1)]
    repeat: u32,
    #[command(flatten)]
    spend: Spend,
  },
  /// Send runes to an address, as `ord wallet send` does, or to several at once, as `ord wallet split` does: one
  /// transaction from this wallet's outputs holding the rune (never one with an inscription on it), whose runestone
  /// gives each recipient its amount on an output of its own and every other rune on them back to this wallet. Costs
  /// the network fee and the postage that goes with the runes, for each recipient
  #[command(
    after_help = "Examples:\n  noshi rune send UNCOMMON•GOODS 12.5 <address>\n  noshi rune send UNCOMMON•GOODS \
                  <address>:12.5 <address>:3 <address>:100    one transaction, an output each\n  noshi rune send \
                  2675600:1 100 <address> --yes"
  )]
  Send {
    /// The rune's name (spacers optional) or its id, like 2675600:1
    rune: String,
    /// Who gets how much, in the rune's own units (its divisibility applies): <address>:<amount> for each recipient,
    /// up to as many as fit one runestone (about ten), or <amount> <address> for one
    #[arg(required = true, num_args = 1.., value_name = "ADDRESS:AMOUNT")]
    to: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Etch a new rune, as `ord wallet batch` does: a commit now, and a reveal that etches it with an inscription once
  /// the commit is 5 blocks deep (about 6 blocks, ~15 minutes in all; `noshi activity resume <id>` sends it then).
  /// Costs the network fees of both and the postage that stays with the inscription and the premine. Refused, before
  /// anything is paid, when the name is taken, reserved or too short for now, or the terms don't hold
  #[command(
    after_help = "Examples:\n  noshi rune etch NOSHI•PLAYGROUND•RUNE --symbol ⧉ --divisibility 2 --premine 1000 \
                  --amount 10 --cap 100000\n  noshi rune etch LITECOIN•ARCHIVE•RUNE --premine 21000000 --file logo.png \
                  --parent <id> --yes\n  noshi activity resume <id>    sends the reveal once the commit is 5 blocks \
                  deep\n  noshi activity abandon <id>   gives it up while it matures"
  )]
  Etch {
    /// The rune's name: capital letters A to Z, with • or . between letters where you want spacers, like
    /// NOSHI•PLAYGROUND•RUNE. Short names unlock over time; the plan says how long one must be now
    rune: String,
    /// One character shown after amounts, like ⧉ (¤ when there is none)
    #[arg(long)]
    symbol: Option<char>,
    /// Decimals, 0 to 38
    #[arg(long, default_value_t = 0, value_name = "N")]
    divisibility: u8,
    /// What this wallet gets at once, in the rune's own units, like 1000 or 12.5
    #[arg(long, value_name = "AMOUNT")]
    premine: Option<String>,
    /// An open mint: what each mint gets, in the rune's own units (with --cap)
    #[arg(long, value_name = "AMOUNT", requires = "cap")]
    amount: Option<String>,
    /// An open mint: how many mints there can be (with --amount)
    #[arg(long, value_name = "N", requires = "amount")]
    cap: Option<u128>,
    /// The mint opens at this block
    #[arg(long = "start-height", value_name = "BLOCK", requires = "amount")]
    start_height: Option<u64>,
    /// The mint closes at this block (not included)
    #[arg(long = "end-height", value_name = "BLOCK", requires = "amount")]
    end_height: Option<u64>,
    /// The mint opens this many blocks after the etching
    #[arg(long = "start-offset", value_name = "BLOCKS", requires = "amount")]
    start_offset: Option<u64>,
    /// The mint closes this many blocks after the etching (not included)
    #[arg(long = "end-offset", value_name = "BLOCKS", requires = "amount")]
    end_offset: Option<u64>,
    /// Take part in future runestone upgrades (ord's --turbo)
    #[arg(long)]
    turbo: bool,
    /// A file to inscribe with the etching; its name, as text, when left out
    #[arg(long, value_name = "PATH")]
    file: Option<PathBuf>,
    /// The file's content type, when its extension doesn't say
    #[arg(long = "content-type", value_name = "TYPE", requires = "file")]
    content_type: Option<String>,
    /// An inscription this wallet holds that the etching's inscription is a child of, as in ord's batch file (repeat
    /// it for more). It is spent in the reveal and comes straight back, and stays where it is until then
    #[arg(long = "parent", value_name = "ID")]
    parents: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Etchings waiting for their commit to mature, as `ord wallet pending` lists them: each one's rune, what it
  /// inscribes, its mint, how deep its commit is and when its reveal goes. `noshi activity resume <id>` sends a
  /// reveal once it can; `noshi activity abandon <id>` gives an etching up and brings its commit's coins back
  #[command(after_help = "Example:\n  noshi rune pending")]
  Pending,
}

/// A site's version as `noshi site log` names it ("v2"), or its bare number.
fn version_number(text: &str) -> Result<u64, String> {
  text
    .strip_prefix('v')
    .unwrap_or(text)
    .parse::<u64>()
    .ok()
    .filter(|n| *n > 0)
    .ok_or_else(|| {
      format!("{text} is not a version: 1, 2, … or v1, v2, … (noshi site log lists them)")
    })
}

#[derive(Subcommand)]
enum Ltc20Action {
  /// What the wallet's inscription address holds of each LTC-20 token (needs an indexer that counts them)
  #[command(after_help = "Example:\n  noshi ltc20 balance")]
  Balance,
  /// Deploy a token: the first deploy of a tick is the only one. Refused when the tick is taken
  #[command(
    after_help = "Examples:\n  noshi ltc20 deploy lite --max 21000000 --lim 1000\n  noshi ltc20 deploy coin --max 100 --dec 0"
  )]
  Deploy {
    /// The tick: 4 bytes (4 letters or digits); kept lowercase by the index
    tick: String,
    /// The supply, at most 9223372036854775807
    #[arg(long)]
    max: String,
    /// The most one mint may take (none: no limit)
    #[arg(long)]
    lim: Option<String>,
    /// Decimals, 0 to 18 [default: 18]
    #[arg(long)]
    dec: Option<u8>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Mint some of a token into this wallet, or the same mint several times at once with --repeat (UniSat's repeat
  /// mint, one reveal with each on its own output): refused past its limit per mint, when it is all minted, or when a
  /// mint would get nothing
  #[command(
    after_help = "Examples:\n  noshi ltc20 mint lite 1000\n  noshi ltc20 mint lite 1000 --repeat 5    five mints in \
                  one commit and reveal"
  )]
  Mint {
    /// The token's tick, like lite
    tick: String,
    /// How much to mint, in whole tokens (decimals allowed up to the token's own), at most its limit per mint
    amount: String,
    /// Mint it this many times at once, each inscription on its own output; at most 1000
    #[arg(long, value_name = "N", default_value_t = 1)]
    repeat: usize,
    #[command(flatten)]
    spend: Spend,
  },
  /// The first step of sending tokens: a transfer inscription at the address holding them. Then `noshi ltc20 send`.
  /// Several amounts inscribe several transfers at once, one reveal with each on its own output, each sent on alone
  #[command(
    after_help = "Examples:\n  noshi ltc20 transfer lite 250\n  noshi ltc20 transfer lite 100 100 50"
  )]
  Transfer {
    /// The token's tick, like lite
    tick: String,
    /// How much each transfer inscription carries, in whole tokens; together at most what the wallet has available
    #[arg(required = true, value_name = "AMOUNT")]
    amounts: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// The second step: send the transfer inscription to the recipient, who gets its amount
  #[command(after_help = "Example:\n  noshi ltc20 send <inscription id> <address>")]
  Send {
    /// The transfer inscription's id (from `noshi ltc20 transfer`, or the waiting list of `noshi ltc20 balance`)
    inscription: String,
    /// The recipient's address, who gets its amount once the index reads the send
    to: String,
    #[command(flatten)]
    spend: Spend,
  },
}

#[derive(Subcommand)]
enum RingAction {
  /// Every webring on the network: its id (for show and update) and its sites; with --mine, the ones this wallet
  /// holds, and the sites asking to join each
  #[command(after_help = "Examples:\n  noshi ring list\n  noshi ring list --mine")]
  List {
    /// Only the webrings this wallet holds
    #[arg(long)]
    mine: bool,
  },
  /// A new webring, with members or none yet; or many at once from a file, in one commit and reveal
  #[command(
    after_help = "Examples:\n  noshi ring create Retro Web --member alice.ltc --member bob.ltc\n  noshi ring create \
Area51 --parent <directory>\n  noshi ring create --from manifest.json --parent <directory> --dry-run"
  )]
  Create {
    title: Vec<String>,
    /// A name or a site root id (repeat it) [default: none: sites ask to join, and its holder adds them]
    #[arg(long = "member", value_name = "MEMBER")]
    members: Vec<String>,
    /// An inscription of yours the ring is a child of (a directory of featured rings)
    #[arg(long, value_name = "INSCRIPTION")]
    parent: Option<String>,
    /// Many rings in one go, an output each: a JSON list of titles or of {"title", "members"}, an object with
    /// "rings" (the launch kit's manifest.json), or one title a line
    #[arg(long, value_name = "FILE")]
    from: Option<PathBuf>,
    #[command(flatten)]
    spend: Spend,
  },
  /// List a webring in a site's next version, keeping its files and its other rings (only the commit is inscribed)
  #[command(
    after_help = "Examples:\n  noshi ring join <ring> --site mysite\n  noshi ring join <ring> --site alice.ltc \
--dry-run\n\nPublic neighborhoods include the site on confirmation. Independent rings must also list it (noshi ring keep)."
  )]
  Join {
    ring: String,
    /// A folder published with noshi, a root id or a name [default: this folder, else the one site you hold]
    #[arg(long, value_name = "SITE")]
    site: Option<String>,
    /// The version's message [default: "Joined <ring>"]
    #[arg(short = 'm', long)]
    message: Option<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Stop listing a webring in a site's next version, keeping its files and its other rings
  #[command(after_help = "Example:\n  noshi ring leave <ring> --site mysite")]
  Leave {
    ring: String,
    /// A folder published with noshi, a root id or a name [default: this folder, else the one site you hold]
    #[arg(long, value_name = "SITE")]
    site: Option<String>,
    /// The version's message [default: "Left <ring>"]
    #[arg(short = 'm', long)]
    message: Option<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Keep rings you hold: add the sites asking to join (they list the ring), every ring in one commit and reveal
  #[command(
    after_help = "Examples:\n  noshi ring keep <ring> <ring> --dry-run\n  noshi ring keep <ring> --yes \
--passphrase-stdin < keeper-pass\n\nNeeds a mirror (the indexer). A ring lists at most 1,000; when one is full it \
says so, and a suburb ring takes the rest. Nothing to add is no error, so cron can run it."
  )]
  Keep {
    /// Admit only these exact pending site roots (repeat for each site, one ring at a time)
    #[arg(long, value_name = "SITE_ROOT")]
    only: Vec<String>,
    #[arg(required = true)]
    rings: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// A ring's title and every member, again
  #[command(
    after_help = "Example:\n  noshi ring update <ring> --title \"Retro Web\" --member alice.ltc"
  )]
  Update {
    ring: String,
    #[arg(long)]
    title: Option<String>,
    #[arg(long = "member", value_name = "MEMBER")]
    members: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// A ring's title and members (needs an indexer)
  #[command(after_help = "Example:\n  noshi ring show <ring>")]
  Show { ring: String },
}

#[derive(Subcommand)]
enum GuestbookAction {
  /// Sign a site's guestbook: your message, as a name this wallet holds or anonymously
  #[command(
    after_help = "Examples:\n  noshi guestbook sign bob.ltc \"Love the stars!\" --from alice.ltc\n  noshi guestbook sign \
<root id> \"Nice site\"\n\nThe entry is your own inscription; the site's owner can hide it, never change it."
  )]
  Sign {
    /// A name pointing at the site, or the site's root id
    site: String,
    /// Plain text, 1 to 280 characters
    #[arg(required = true)]
    message: Vec<String>,
    /// Sign as this name, which this wallet holds [default: anonymously]
    #[arg(long, value_name = "NAME")]
    from: Option<String>,
    /// The name's registration id [default: names.json, or the indexer]
    #[arg(long)]
    registration: Option<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// A site's guestbook, newest first (needs an indexer)
  #[command(after_help = "Example:\n  noshi guestbook list bob.ltc")]
  List {
    /// A name pointing at the site, or the site's root id
    site: String,
    /// How many entries [default: the mirror's 100]
    #[arg(long)]
    limit: Option<u32>,
    /// Only entries older than this one (a sign's id), for the next page
    #[arg(long, value_name = "SIGN")]
    before: Option<String>,
  },
  /// Hide entries from your own site's guestbook: signs by id, or every sign of a name
  #[command(
    after_help = "Examples:\n  noshi guestbook hide maya.ltc spam.ltc\n  noshi guestbook hide maya.ltc <sign id> <sign id>\n\n\
The entries stay on-chain; mirrors leave them out. The site's rules are one inscription, a child of its root: the \
newest one wins (needs an indexer to read the rules now)."
  )]
  Hide {
    /// A name pointing at your site, or its root id
    site: String,
    /// Sign ids and names
    #[arg(required = true, value_name = "SIGN|NAME")]
    entries: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Show hidden entries of your own site's guestbook again
  #[command(after_help = "Example:\n  noshi guestbook unhide maya.ltc spam.ltc")]
  Unhide {
    /// A name pointing at your site, or its root id
    site: String,
    /// Sign ids and names
    #[arg(required = true, value_name = "SIGN|NAME")]
    entries: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
  /// Who may sign your own site's guestbook: anyone, names only, or nobody (closed)
  #[command(after_help = "Example:\n  noshi guestbook signers maya.ltc names")]
  Signers {
    /// A name pointing at your site, or its root id
    site: String,
    /// anyone, names or nobody
    #[arg(value_parser = ["anyone", "names", "nobody"])]
    signers: String,
    #[command(flatten)]
    spend: Spend,
  },
}

#[derive(Subcommand)]
enum CoinsAction {
  /// Every coin, its inscriptions, labels and whether plans may spend it
  List,
  /// Plans never spend a frozen coin by themselves
  Freeze {
    /// The coins, as txid:vout (from `noshi coins`)
    outpoints: Vec<String>,
  },
  /// Let plans spend it again
  Thaw {
    /// The coins, as txid:vout (from `noshi coins`)
    outpoints: Vec<String>,
  },
  /// A note on a coin (no text removes it)
  Label {
    /// The coin, as txid:vout (from `noshi coins`)
    outpoint: String,
    /// The note, kept in this wallet's folder only
    text: Vec<String>,
  },
  /// Split a coin of money into several, all this wallet's: equal coins, or one per amount with change back. Only a
  /// spendable coin, never one with inscriptions or runes; only the fee leaves the wallet
  #[command(
    after_help = "Examples:\n  noshi coins split --into 5    the largest spendable coin, into 5 equal coins\n  noshi \
                  coins split <txid>:<vout> --amount 0.01 --amount 0.02"
  )]
  Split {
    /// The coin, as txid:vout (from `noshi coins`) [default: the largest spendable coin]
    outpoint: Option<String>,
    /// Into this many equal coins, 2 to 100, the fee out of the coin
    #[arg(long, value_name = "N", conflicts_with = "amounts")]
    into: Option<usize>,
    /// A new coin of this many LTC (repeat it, or separate with commas); what is left comes back as change
    #[arg(long = "amount", value_name = "LTC", value_delimiter = ',')]
    amounts: Vec<String>,
    #[command(flatten)]
    spend: Spend,
  },
}

#[derive(Subcommand)]
enum ActivityAction {
  /// Every operation
  List,
  /// One operation
  Show {
    /// The operation's id: its plan's (from `noshi activity`)
    id: String,
  },
  /// Move unfinished operations along one step (a rune etching's reveal once its commit is 5 blocks deep, a big
  /// site's next batch once a block makes room)
  Advance {
    /// One operation's id [default: every unfinished one]
    id: Option<String>,
  },
  /// Follow an operation until it is final, sending what it still has to send (a publish stopped part way)
  Resume {
    /// The operation's id: its plan's (from `noshi activity`)
    id: String,
  },
  /// Give up a rune etching whose commit is maturing, as ord's pending etchings can be: its commit's coins come back
  /// to the wallet (a recover plan), so its reveal never goes and the rune is never etched by it. Refused once the
  /// reveal went out
  #[command(
    after_help = "Examples:\n  noshi activity abandon <id>\n  noshi activity abandon NOSHI•PLAYGROUND•RUNE --yes\n  \
noshi rune pending    lists the etchings waiting"
  )]
  Abandon {
    /// The etching's operation id (from `noshi activity` or `noshi rune pending`), or its rune
    what: String,
    #[command(flatten)]
    spend: Spend,
  },
  /// Send again the signed reveals that can still count
  Rebroadcast,
}

#[derive(Subcommand)]
enum AgentsAction {
  /// Agents with an allowance or a past
  #[command(after_help = "Example:\n  noshi agents list")]
  List,
  /// Set up an MCP client: claude-code, claude-desktop, cursor or codex
  #[command(
    after_help = "Examples:\n  noshi agents connect claude-code\n  noshi agents connect cursor --write"
  )]
  Connect {
    client: String,
    /// The agent's id [default: the client's name]
    #[arg(long)]
    agent: Option<String>,
    /// Write the client's config (it shows the change first)
    #[arg(long)]
    write: bool,
  },
  /// What agents may confirm by themselves
  #[command(
    after_help = "Examples:\n  noshi agents policy\n  noshi --network playground agents policy set --agent \
claude-code --mode allow --daily-budget 0.1\n  noshi --network mainnet agents policy set --agent claude-code --mode ask"
  )]
  Policy {
    #[command(subcommand)]
    action: Option<PolicyAction>,
  },
  /// Requests waiting for you
  #[command(after_help = "Example:\n  noshi agents approvals")]
  Approvals {
    /// The decided ones too
    #[arg(long)]
    all: bool,
  },
  /// The audit log: every agent plan, confirm, approval and denial
  #[command(after_help = "Example:\n  noshi agents log --agent claude-code")]
  Log {
    #[arg(long)]
    agent: Option<String>,
    /// How many lines, newest last
    #[arg(long, default_value = "20")]
    limit: usize,
  },
}

#[derive(Subcommand)]
enum PolicyAction {
  /// The allowances, and what each agent spent today
  Show,
  /// An agent's allowance on this network (--network)
  Set {
    /// The agent's id, or * for any agent
    #[arg(long)]
    agent: String,
    /// allow (within the budget), ask (every spend) or deny
    #[arg(long)]
    mode: String,
    /// LTC an agent may confirm by itself per day
    #[arg(long = "daily-budget", value_name = "LTC")]
    daily_budget: Option<String>,
    /// Only these kinds of plans (name.claim, site.publish, …; comma-separated)
    #[arg(long, value_delimiter = ',')]
    kinds: Vec<String>,
    /// Read the passphrase from stdin's first line (mainnet and testnet need it)
    #[arg(long = "passphrase-stdin")]
    passphrase_stdin: bool,
  },
  /// Remove an agent's allowances (all of them: back to the defaults)
  Reset {
    #[arg(long)]
    agent: Option<String>,
  },
}

async fn run(ctx: &Ctx, command: Command) -> Result<Done, Fail> {
  match command {
    Command::Status => wallet::status(ctx).await,
    Command::Network { blocks } => network::show(ctx, blocks).await,
    Command::Config { action } => match action {
      None | Some(ConfigAction::Show) => wallet::config_show(ctx),
      Some(ConfigAction::Set { key, value }) => wallet::config_set(ctx, &key, value.as_deref()),
    },
    Command::Wallet { action } => match action {
      WalletAction::Create {
        words,
        passphrase_stdin,
      } => wallet::create(ctx, &words, ctx.account, passphrase_stdin),
      WalletAction::Import {
        no_discover,
        passphrase_stdin,
      } => wallet::import(ctx, ctx.account, !no_discover, passphrase_stdin).await,
      WalletAction::Address => wallet::address(ctx),
      WalletAction::Balance { rescan_change } => {
        if rescan_change {
          ctx.ni()?.rescan_change().await?;
        }
        wallet::balance(ctx).await
      }
      WalletAction::Send {
        address,
        amount,
        spend,
      } => wallet::send(ctx, &address, &amount, &spend).await,
      WalletAction::Recover { rebroadcast, spend } => {
        wallet::recover(ctx, rebroadcast, &spend).await
      }
      WalletAction::Backup => wallet::backup(ctx),
      WalletAction::Account { action } => match action {
        None | Some(AccountAction::List) => wallet::accounts(ctx),
        Some(AccountAction::Add {
          name,
          passphrase_stdin,
        }) => wallet::add_account(ctx, name.as_deref(), passphrase_stdin),
        Some(AccountAction::Use { account }) => wallet::use_account(ctx, account),
        Some(AccountAction::Name { account, name }) => wallet::name_account(ctx, account, &name),
        Some(AccountAction::Discover { passphrase_stdin }) => {
          wallet::discover_accounts(ctx, passphrase_stdin).await
        }
      },
      WalletAction::SignMessage {
        message,
        address,
        spend,
      } => wallet::sign_message(ctx, &message, address, &spend).await,
      WalletAction::VerifyMessage {
        address,
        message,
        signature,
      } => wallet::verify_message(ctx, &address, &message, &signature),
    },
    Command::Site { action } => match action {
      SiteAction::Init {
        dir,
        template,
        force,
      } => site::init(ctx, &dir, &template, force),
      SiteAction::Publish {
        dir,
        root,
        message,
        rings,
        name,
        description,
        kind,
        credits,
        spend,
      } => {
        let request = Publish {
          root,
          message,
          rings: (!rings.is_empty()).then_some(rings),
          // without --ring, the next version lists the rings the newest one does (ring join and leave change them)
          keep_rings: true,
          about: credits.about(description, kind)?,
          aliases: credits.aliases()?,
          ..Publish::default()
        };
        site::publish(ctx, &dir, request, name, &spend).await
      }
      SiteAction::List => site::list(ctx).await,
      SiteAction::Log { site } => site::log(ctx, &site).await,
      SiteAction::Restore {
        site,
        version,
        rings,
        spend,
      } => site::restore(ctx, &site, version, rings, &spend).await,
    },
    Command::Name { action } => match action {
      NameAction::Register { name, spend } => name::register(ctx, &name, &spend).await,
      NameAction::Set {
        name,
        site,
        records,
        registration,
        spend,
      } => name::set(ctx, &name, site, &records, registration, &spend).await,
      NameAction::Show { name } => name::show(ctx, &name).await,
      NameAction::Transfer { what, to, spend } => name::transfer(ctx, &what, &to, &spend).await,
    },
    Command::Ring { action } => match action {
      RingAction::Create {
        title,
        members,
        parent,
        from,
        spend,
      } => {
        name::ring_create(
          ctx,
          &title.join(" "),
          &members,
          parent.as_deref(),
          from.as_deref(),
          &spend,
        )
        .await
      }
      RingAction::Join {
        ring,
        site,
        message,
        spend,
      } => name::ring_membership(ctx, &ring, site.as_deref(), message, true, &spend).await,
      RingAction::Leave {
        ring,
        site,
        message,
        spend,
      } => name::ring_membership(ctx, &ring, site.as_deref(), message, false, &spend).await,
      RingAction::Keep { rings, only, spend } => name::ring_keep(ctx, &rings, &only, &spend).await,
      RingAction::Update {
        ring,
        title,
        members,
        spend,
      } => name::ring_update(ctx, &ring, title, &members, &spend).await,
      RingAction::List { mine: false } => browse::rings(ctx).await,
      RingAction::List { mine: true } => browse::own_rings(ctx).await,
      RingAction::Show { ring } => name::ring_show(ctx, &ring).await,
    },
    Command::Names { before, limit } => browse::names(ctx, before.as_deref(), limit).await,
    Command::Open { place, width, raw } => open::open(ctx, &place, width, raw).await,
    Command::Files {
      action,
      chain,
      of,
      before,
      limit,
    } => match action {
      Some(FilesAction::Types) => browse::types(ctx, chain.as_deref()).await,
      None => {
        browse::list(
          ctx,
          chain.as_deref(),
          of.as_deref(),
          before.as_deref(),
          limit,
        )
        .await
      }
    },
    Command::Market { action } => market::run(ctx, action).await,
    Command::Ltc20 { action } => match action {
      Ltc20Action::Balance => ltc20::balance(ctx).await,
      Ltc20Action::Deploy {
        tick,
        max,
        lim,
        dec,
        spend,
      } => {
        ltc20::message(
          ctx,
          ni_core::ltc20::Ltc20::Deploy {
            tick,
            max,
            lim,
            dec,
          },
          &spend,
        )
        .await
      }
      Ltc20Action::Mint {
        tick,
        amount,
        repeat: 1,
        spend,
      } => {
        ltc20::message(
          ctx,
          ni_core::ltc20::Ltc20::Mint { tick, amt: amount },
          &spend,
        )
        .await
      }
      Ltc20Action::Mint {
        tick,
        amount,
        repeat,
        spend,
      } => ltc20::mint_repeat(ctx, &tick, &amount, repeat, &spend).await,
      Ltc20Action::Transfer {
        tick,
        mut amounts,
        spend,
      } => match amounts.len() {
        1 => {
          let amt = amounts.remove(0);
          ltc20::message(ctx, ni_core::ltc20::Ltc20::Transfer { tick, amt }, &spend).await
        }
        _ => ltc20::transfer_batch(ctx, &tick, &amounts, &spend).await,
      },
      Ltc20Action::Send {
        inscription,
        to,
        spend,
      } => ltc20::send(ctx, &inscription, &to, &spend).await,
    },
    Command::Rune { action } => match action {
      RuneAction::Balance => wallet::rune_balance(ctx).await,
      RuneAction::Mint {
        rune,
        repeat,
        spend,
      } => wallet::rune_mint(ctx, &rune, repeat, &spend).await,
      RuneAction::Send { rune, to, spend } => {
        let recipients = wallet::rune_recipients(&to)?;
        wallet::rune_send(ctx, &rune, &recipients, &spend).await
      }
      RuneAction::Etch {
        rune,
        symbol,
        divisibility,
        premine,
        amount,
        cap,
        start_height,
        end_height,
        start_offset,
        end_offset,
        turbo,
        file,
        content_type,
        parents,
        spend,
      } => {
        let terms = amount.map(|amount| ni_core::etch::EtchTerms {
          amount,
          cap: cap.unwrap_or_default(),
          height: (start_height, end_height),
          offset: (start_offset, end_offset),
        });
        let request = ni_core::etch::EtchRequest {
          rune,
          symbol,
          divisibility,
          premine,
          terms,
          turbo,
          file: None,
          parents,
        };
        wallet::rune_etch(ctx, request, file.as_deref(), content_type, &spend).await
      }
      RuneAction::Pending => wallet::rune_pending(ctx).await,
    },
    Command::Guestbook { action } => match action {
      GuestbookAction::Sign {
        site,
        message,
        from,
        registration,
        spend,
      } => guestbook::sign(ctx, &site, &message.join(" "), from, registration, &spend).await,
      GuestbookAction::List {
        site,
        limit,
        before,
      } => guestbook::list(ctx, &site, limit, before).await,
      GuestbookAction::Hide {
        site,
        entries,
        spend,
      } => guestbook::hide(ctx, &site, &entries, true, &spend).await,
      GuestbookAction::Unhide {
        site,
        entries,
        spend,
      } => guestbook::hide(ctx, &site, &entries, false, &spend).await,
      GuestbookAction::Signers {
        site,
        signers,
        spend,
      } => guestbook::signers(ctx, &site, &signers, &spend).await,
    },
    Command::Inscribe(args) => name::inscribe(ctx, &args).await,
    Command::Inscription { action } => match action {
      InscriptionAction::Send {
        id,
        to,
        with_others,
        spend,
      } => wallet::inscription_send(ctx, &id, &to, with_others, &spend).await,
    },
    Command::Faucet => wallet::faucet(ctx).await,
    Command::Coins { action } => match action {
      None | Some(CoinsAction::List) => wallet::coins(ctx).await,
      Some(CoinsAction::Freeze { outpoints }) => wallet::freeze(ctx, &outpoints, true),
      Some(CoinsAction::Thaw { outpoints }) => wallet::freeze(ctx, &outpoints, false),
      Some(CoinsAction::Label { outpoint, text }) => wallet::label(ctx, &outpoint, &text.join(" ")),
      Some(CoinsAction::Split {
        outpoint,
        into,
        amounts,
        spend,
      }) => wallet::split(ctx, outpoint.as_deref(), into, &amounts, &spend).await,
    },
    Command::Activity { action } => match action {
      None | Some(ActivityAction::List) => activity::list(ctx),
      Some(ActivityAction::Show { id }) => activity::show(ctx, &id),
      Some(ActivityAction::Advance { id }) => activity::advance(ctx, id.as_deref()).await,
      Some(ActivityAction::Resume { id }) => activity::resume(ctx, &id).await,
      Some(ActivityAction::Abandon { what, spend }) => activity::abandon(ctx, &what, &spend).await,
      Some(ActivityAction::Rebroadcast) => activity::rebroadcast(ctx).await,
    },
    Command::Agents { action } => match action {
      AgentsAction::List => agents::list(ctx),
      AgentsAction::Connect {
        client,
        agent,
        write,
      } => connect::connect(ctx, &client, agent.as_deref(), write),
      AgentsAction::Policy { action } => match action {
        None | Some(PolicyAction::Show) => agents::policy_show(ctx),
        Some(PolicyAction::Set {
          agent,
          mode,
          daily_budget,
          kinds,
          passphrase_stdin,
        }) => agents::policy_set(
          ctx,
          &agent,
          &mode,
          daily_budget.as_deref(),
          &kinds,
          passphrase_stdin,
        ),
        Some(PolicyAction::Reset { agent }) => agents::policy_reset(ctx, agent.as_deref()),
      },
      AgentsAction::Approvals { all } => agents::approvals(ctx, all),
      AgentsAction::Log { agent, limit } => agents::log(ctx, agent.as_deref(), limit),
    },
    Command::Approve { id, spend } => agents::approve(ctx, &id, &spend).await,
    Command::Deny { id, reason } => agents::deny(ctx, &id, reason),
    Command::Unlock {
      remember,
      passphrase_stdin,
    } => agents::unlock(ctx, remember, passphrase_stdin),
    Command::Lock => agents::lock(ctx),
    Command::Mcp { agent } => agents::mcp(ctx, &agent).await,
  }
}

fn main() -> ExitCode {
  // noshi, or `ni` when run by its old name: its help and usage say the name it was run by
  let name = named::invoked();
  let command = named::named(Cli::command(), &name).version(format!("({PRODUCT}) {VERSION}"));
  let matches = match command.try_get_matches_from(std::env::args_os()) {
    Ok(matches) => matches,
    Err(err) => {
      use clap::error::ErrorKind;
      // help and the version are answers; anything else is exit 1, as the JavaScript `ni` has it (2 means "not sent")
      let answered = matches!(
        err.kind(),
        ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
      );
      let _ = err.print();
      return ExitCode::from(if answered { 0 } else { 1 });
    }
  };
  let cli = match Cli::from_arg_matches(&matches) {
    Ok(cli) => cli,
    Err(err) => {
      let _ = err.print();
      return ExitCode::from(1);
    }
  };
  let ctx = match Ctx::new(cli.json, cli.network.as_deref(), cli.home, cli.account) {
    Ok(ctx) => ctx,
    Err(fail) => return out::finish(cli.json, Err(fail)),
  };
  let _update = update::check(&ctx);
  // nothing after `noshi`: at a terminal, the app (docs/TERMINAL.md); for a script or an agent, the help, as before
  let Some(command) = cli.command else {
    if ctx.interactive && !ctx.json {
      return app::run(&ctx);
    }
    let _ = named::named(Cli::command(), &name).print_help();
    return ExitCode::from(1);
  };
  let runtime = match tokio::runtime::Builder::new_multi_thread()
    .enable_all()
    .build()
  {
    Ok(runtime) => runtime,
    Err(err) => {
      eprintln!("{}: {err}", named::invoked());
      return ExitCode::from(1);
    }
  };
  let result = runtime.block_on(run(&ctx, command));
  out::finish(ctx.json, result)
}
