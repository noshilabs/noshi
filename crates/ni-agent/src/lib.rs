//! ni-agent: agents on The New Internet (docs/APP.md, Agents), for `noshi mcp` now and the desktop app next. Agents get
//! tools that mirror the `ni` command line; they plan for free, and every spend is a plan the user's allowance or the
//! user confirms. Keys never leave the wallet.
//!
//!   tools      the catalog: one definition per tool (name, a description for an LLM, input and result schemas)
//!   agents     runs the tools on the wallets: confirm through allowances and the Approver, every step audited
//!   approvals  the Approver trait, and the CLI's: requests wait in $NI_HOME/approvals/ for `noshi approve <id>`
//!   audit      $NI_HOME/audit.jsonl, one line per agent plan, confirm, approval or denial
//!   keychain   a passphrase the user remembered for agents, in the OS keychain (`noshi unlock --remember`)
//!   bridge     the app's local socket: `noshi mcp` hands calls to the app while it runs (JSON-RPC 2.0, one per line)
//!   mcp        the MCP server over stdio (rmcp)
//!
//! The app: `bridge::serve(home, Arc::new(Agents::new(wallets, approver, Audit::new(home))))`, with its own Wallets
//! (the Ni it unlocked) and Approver (its Agents screen).

pub mod agents;
pub mod approvals;
pub mod audit;
pub mod bridge;
pub mod keychain;
pub mod mcp;
pub mod tools;

pub use {
  agents::{Agents, Handler, HomeWallets, ToolResult, Wallets, plan_tool},
  approvals::{Approval, ApprovalRequest, Approver, FileApprover},
  audit::{Audit, AuditEntry, Outcome, Replan},
  bridge::{Bridge, Client, serve},
  mcp::McpServer,
};
