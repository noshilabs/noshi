// The audit log: $NI_HOME/audit.jsonl, append-only, one JSON line per agent plan, confirm, approval, denial or
// cancel, with the time, the agent, the network, the tool, the plan's id, kind and total, the decision and the
// transactions sent; and the user's own doings about an agent (an allowance changed, a request's plan made again,
// by "user"). Never a secret: no phrase, passphrase, key or login, and no arguments (which may hold files).
//
//   {"time":"2026-10-31T09:41:07.123Z","agent":"claude-code","network":"playground","tool":"confirm",
//    "plan":"5f2c…","kind":"name.claim","total":10313,"decision":"confirmed","by":"allowance","txids":["5f2c…"]}

use {
  ni_core::{
    Error, Network, Result,
    plan::{Plan, PlanKind},
    store::{Clock, SystemClock, iso_time},
  },
  serde::{Deserialize, Serialize},
  std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
  },
};

pub const AUDIT: &str = "audit.jsonl";

/// What happened to an agent's request.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Outcome {
  /// a plan was made (nothing sent)
  Planned,
  /// sent: by the agent's allowance, or approved by the user
  Confirmed,
  /// waits for the user
  NeedsApproval,
  /// the user approved it (and it was sent)
  Approved,
  /// refused: by the policy, or by the user
  Denied,
  Cancelled,
  /// a confirm that failed
  Failed,
  /// the user changed the agent's allowance
  Changed,
  /// a waiting request's plan was made again (`replan` has both plans' txids)
  Replanned,
}

/// A plan made again: the old one's txids, then the new one's.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Replan {
  pub from: Vec<String>,
  pub to: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
  pub time: String,
  pub agent: String,
  pub network: Network,
  pub tool: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub plan: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub kind: Option<PlanKind>,
  /// litoshis that leave the wallet
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub total: Option<u64>,
  pub decision: Outcome,
  /// who decided: the allowance, the user or the policy
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub by: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub approval: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub reason: Option<String>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub txids: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub replan: Option<Replan>,
}

impl AuditEntry {
  /// An entry about a plan, now.
  pub fn about(agent: &str, tool: &str, plan: &Plan, decision: Outcome) -> Self {
    Self {
      time: iso_time(SystemClock.now_ms()),
      agent: agent.into(),
      network: plan.network,
      tool: tool.into(),
      plan: Some(plan.id.clone()),
      kind: Some(plan.kind),
      total: Some(plan.fees.total),
      decision,
      by: None,
      approval: None,
      reason: None,
      txids: Vec::new(),
      replan: None,
    }
  }

  /// An entry about an agent and no plan (an allowance changed), now.
  pub fn about_agent(agent: &str, network: Network, tool: &str, decision: Outcome) -> Self {
    Self {
      time: iso_time(SystemClock.now_ms()),
      agent: agent.into(),
      network,
      tool: tool.into(),
      plan: None,
      kind: None,
      total: None,
      decision,
      by: None,
      approval: None,
      reason: None,
      txids: Vec::new(),
      replan: None,
    }
  }

  pub fn by(mut self, who: &str) -> Self {
    self.by = Some(who.into());
    self
  }

  pub fn reason(mut self, reason: impl Into<String>) -> Self {
    self.reason = Some(reason.into());
    self
  }

  pub fn approval(mut self, id: &str) -> Self {
    self.approval = Some(id.into());
    self
  }

  pub fn txids(mut self, txids: &[String]) -> Self {
    self.txids = txids.to_vec();
    self
  }

  /// A plan made again, from `old`.
  pub fn replanned(mut self, old: &Plan, new: &Plan) -> Self {
    let txids = |plan: &Plan| plan.txs.iter().map(|tx| tx.txid.clone()).collect();
    self.replan = Some(Replan {
      from: txids(old),
      to: txids(new),
    });
    self
  }
}

/// $NI_HOME/audit.jsonl.
#[derive(Clone, Debug)]
pub struct Audit {
  path: PathBuf,
}

impl Audit {
  pub fn new(home: &Path) -> Self {
    Self {
      path: home.join(AUDIT),
    }
  }

  pub fn path(&self) -> &Path {
    &self.path
  }

  /// Appends one line (O_APPEND: lines from several processes don't mix), readable by the user only.
  pub fn append(&self, entry: &AuditEntry) -> Result<()> {
    let mut line = serde_json::to_vec(entry).map_err(|err| Error::Bug(err.to_string()))?;
    line.push(b'\n');
    if let Some(dir) = self.path.parent() {
      fs::create_dir_all(dir).map_err(|err| file(dir, err))?;
    }
    let mut options = fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    {
      use std::os::unix::fs::OpenOptionsExt;
      options.mode(0o600);
    }
    let mut out = options
      .open(&self.path)
      .map_err(|err| file(&self.path, err))?;
    out.write_all(&line).map_err(|err| file(&self.path, err))
  }

  /// Every entry, oldest first; a line that isn't one (cut short by a crash) is skipped.
  pub fn read(&self) -> Result<Vec<AuditEntry>> {
    let text = match fs::read_to_string(&self.path) {
      Ok(text) => text,
      Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
      Err(err) => return Err(file(&self.path, err)),
    };
    Ok(
      text
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect(),
    )
  }
}

fn file(path: &Path, err: std::io::Error) -> Error {
  Error::File {
    path: path.display().to_string(),
    reason: err.to_string(),
  }
}

#[cfg(test)]
mod tests {
  use {super::*, ni_core::plan::Fees};

  #[test]
  fn appends_and_reads_back() {
    let home = std::env::temp_dir().join(format!("ni-audit-{}", std::process::id()));
    let audit = Audit::new(&home);
    assert_eq!(audit.read().unwrap(), []);
    let plan = Plan {
      id: "ab".repeat(32),
      kind: PlanKind::NameClaim,
      network: Network::Playground,
      summary: vec![],
      fee_rate: 1.0,
      inscriptions: vec![],
      reused: vec![],
      txs: vec![],
      fees: Fees {
        total: 10_313,
        ..Fees::default()
      },
      payments: vec![],
      blocks: 1,
      expires_at: None,
      picked_by_hand: None,
      account: 0,
    };
    let planned = AuditEntry::about("claude", "plan_name_claim", &plan, Outcome::Planned);
    let confirmed = AuditEntry::about("claude", "confirm", &plan, Outcome::Confirmed)
      .by("allowance")
      .txids(std::slice::from_ref(&plan.id));
    audit.append(&planned).unwrap();
    audit.append(&confirmed).unwrap();
    // a torn line is skipped
    fs::OpenOptions::new()
      .append(true)
      .open(audit.path())
      .unwrap()
      .write_all(b"{\"time\":")
      .unwrap();
    assert_eq!(audit.read().unwrap(), [planned, confirmed.clone()]);
    let line = fs::read_to_string(audit.path()).unwrap();
    assert!(line.contains("\"decision\":\"confirmed\""), "{line}");
    assert!(line.contains("\"kind\":\"name.claim\""), "{line}");
    #[cfg(unix)]
    {
      use std::os::unix::fs::PermissionsExt;
      let mode = fs::metadata(audit.path()).unwrap().permissions().mode();
      assert_eq!(mode & 0o777, 0o600);
    }
    fs::remove_dir_all(home).unwrap();
  }
}
