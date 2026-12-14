// The New Internet's flows on top of plan_inscribe (ni-wallet's ni.js, PROTOCOL.md "Publishing"), as pure functions:
// every chain lookup happens before (in ni.rs), so the same inputs give the same transactions here and in ni-wallet.
//
//   create_site      one HTML root, alone in its output (so it can move or be sold on its own)
//   publish_version  reveal inputs: the root, the commit output   outputs: 0 the root back (same address and value),
//                    1 one shared output: the commit (i0, child of the root), then the new files (i1, i2, …)
//   register_name    a `name` op, alone in its output (the registration is what gets sold); sent in two steps, so
//                    the name stays hidden until its claim is in a block
//   set_name         a `set` op, a child of the registration, in publish_version's layout
//   create_ring      a `ring` op, alone in its output
//   create_rings     several `ring` ops in one reveal, an output each, children of one parent when given
//   update_ring      a `ring` child of the ring: its new title and member list, in publish_version's layout
//   update_rings     several rings' updates in one reveal, each a child of its own ring, in one output
//   sign_guestbook   a `sign` op (a guestbook entry) alone in its output, which the signer keeps; signed as a name,
//                    the only child of the name's registration, in set_name's layout
//   publish          ni-builder's planPublish: a new site's root, the version, and a name's `set` pointing at the
//                    site, in one go; a version too big for one reveal sends its files first, in reveals of their own
//
// Plans chain: each takes explicit funding and the parent's location, so a site can be created and its first version
// published before a block is mined (InscribePlan::funding_after, parent_location).

use {
  crate::{
    error::{Error, Result},
    inscribe::{
      InscribePlan, InscribeRequest, NewInscription, OutputSpec, Parent, Tip, plan_inscribe,
    },
    keys::Wallet,
    network::Network,
    site::{HTML, Role, VersionPlan, file_batches, named_by_id},
    tx::{DEFAULT_POSTAGE, Utxo},
  },
  bitcoin::{key::XOnlyPublicKey, secp256k1::SecretKey},
  ni_protocol::{Op, Records, encode_op, set_op},
  std::collections::{BTreeMap, HashMap},
};

/// Where a flow's inscriptions and change go, and what it pays. Ni's plans give the wallet's inscription address and
/// the next change address of its own (addresses.rs).
#[derive(Clone, Debug)]
pub struct Context {
  pub network: Network,
  pub fee_rate: f64,
  /// where new inscriptions go (receive(0) by default)
  pub address: String,
  /// where change goes (change(0) by default)
  pub change_address: String,
  /// what the output holding new inscriptions gets
  pub postage: u64,
  pub recovery_pubkey: XOnlyPublicKey,
  /// a gift the person chose: one output on the first commit made with this context, never one per inscription
  pub tip: Option<Tip>,
}

impl Context {
  /// A wallet's first addresses (inscriptions to receive(0), change to change(0), as ni-wallet's defaults are) and
  /// ord's postage.
  pub fn new(wallet: &Wallet, fee_rate: f64) -> Self {
    Self {
      network: wallet.network(),
      fee_rate,
      address: wallet.receive(0).address,
      change_address: wallet.change(0).address,
      postage: DEFAULT_POSTAGE,
      recovery_pubkey: wallet.recovery_pubkey(),
      tip: None,
    }
  }

  /// One output to `address` holding `inscriptions`, as children of `parents` where asked.
  pub fn inscribe(
    &self,
    parents: Vec<Parent>,
    inscriptions: Vec<NewInscription>,
    funding: Vec<Utxo>,
    reveal_key: SecretKey,
  ) -> Result<InscribePlan> {
    self.inscribe_outputs(parents, vec![inscriptions], funding, reveal_key)
  }

  /// One output to `address` for each entry of `outputs`, holding its inscriptions.
  fn inscribe_outputs(
    &self,
    parents: Vec<Parent>,
    outputs: Vec<Vec<NewInscription>>,
    funding: Vec<Utxo>,
    reveal_key: SecretKey,
  ) -> Result<InscribePlan> {
    plan_inscribe(InscribeRequest {
      network: self.network,
      fee_rate: self.fee_rate,
      funding,
      change_address: self.change_address.clone(),
      parents,
      outputs: outputs
        .into_iter()
        .map(|inscriptions| OutputSpec {
          address: self.address.clone(),
          value: Some(self.postage),
          inscriptions,
        })
        .collect(),
      recovery_pubkey: self.recovery_pubkey,
      tip: self.tip.clone(),
      reveal_key,
    })
  }
}

fn op_inscription(op: &Op, parent: Option<&str>) -> Result<NewInscription> {
  Ok(NewInscription {
    content_type: Some(op.content_type().into()),
    metaprotocol: op.metaprotocol().map(Into::into),
    parents: parent.map(String::from).into_iter().collect(),
    body: encode_op(op)?,
    ..NewInscription::default()
  })
}

/// What a site's root says of the site in its metadata (tag 5, CBOR; PROTOCOL.md, Dublin Core): a map of the
/// fields given, in this order, so both wallets write the same bytes. None when nothing is given.
pub fn about_metadata(
  title: Option<&str>,
  description: Option<&str>,
  kind: Option<&str>,
) -> Result<Option<Vec<u8>>> {
  about_metadata_with(title, description, kind, &BTreeMap::new())
}

/// The Dublin Core keys a root may say besides title, description and type: DCMI's fifteen elements, its `created`
/// and `license` (PROTOCOL.md lists `license`), and nothing else, so a typo isn't kept in a root for good. The index
/// keeps title, description, subject and type; every other key is read where it is, at `/r/metadata/<root>`.
pub const DUBLIN_CORE: [&str; 14] = [
  "contributor",
  "coverage",
  "created",
  "creator",
  "date",
  "format",
  "identifier",
  "language",
  "license",
  "publisher",
  "relation",
  "rights",
  "source",
  "subject",
];

/// about_metadata with more Dublin Core keys (DUBLIN_CORE), for a site that credits its makers and sources (an
/// archive of someone else's work, say). Every key is text, and the map is written in the keys' order, so title,
/// description and type alone give the same bytes as before and as the JavaScript wallet's.
pub fn about_metadata_with(
  title: Option<&str>,
  description: Option<&str>,
  kind: Option<&str>,
  more: &BTreeMap<String, String>,
) -> Result<Option<Vec<u8>>> {
  if let Some(kind) = kind
    && kind != "site"
    && kind != "app"
  {
    return Err(Error::invalid(format!(
      "A site's type is site or app, not {kind}"
    )));
  }
  let mut keys = BTreeMap::new();
  for (key, text) in [
    ("description", description),
    ("title", title),
    ("type", kind),
  ] {
    if let Some(text) = text.map(str::trim).filter(|text| !text.is_empty()) {
      keys.insert(key.to_string(), text.to_string());
    }
  }
  for (key, text) in more {
    if !DUBLIN_CORE.contains(&key.as_str()) {
      return Err(Error::invalid(format!(
        "\"{key}\" isn't a Dublin Core key a root can say: title, description, type, or {}",
        DUBLIN_CORE.join(", ")
      )));
    }
    let text = text.trim();
    if text.is_empty() {
      return Err(Error::invalid(format!("{key} is empty")));
    }
    keys.insert(key.clone(), text.to_string());
  }
  if keys.is_empty() {
    return Ok(None);
  }
  let map = keys
    .into_iter()
    .map(|(key, text)| (ciborium::Value::Text(key), ciborium::Value::Text(text)))
    .collect::<Vec<_>>();
  let mut cbor = Vec::new();
  ciborium::into_writer(&ciborium::Value::Map(map), &mut cbor)
    .map_err(|err| Error::invalid(format!("metadata: {err}")))?;
  Ok(Some(cbor))
}

/// createSite: an HTML root (it shows up in ord's /collections; JSON wouldn't), alone in its own output, with what
/// it says of the site as its metadata (about_metadata). The root is `plan.ids[0]`, and `plan.locations` says where
/// it will be for a publish before the next block.
pub fn create_site(
  context: &Context,
  html: &[u8],
  about: Option<Vec<u8>>,
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  context.inscribe(
    Vec::new(),
    vec![NewInscription {
      content_type: Some(HTML.into()),
      body: html.to_vec(),
      metadata: about,
      ..NewInscription::default()
    }],
    funding,
    reveal_key,
  )
}

/// publishVersion's transactions: the commit and every new file in one shared output, the root spent and returned.
pub fn publish_version(
  context: &Context,
  root: &Parent,
  version: &VersionPlan,
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  let inscriptions = version
    .inscriptions
    .iter()
    .map(|inscription| NewInscription {
      content_type: Some(inscription.content_type.clone()),
      metaprotocol: match inscription.role {
        Role::Commit => version.op.metaprotocol().map(Into::into),
        Role::File => None,
      },
      parents: match inscription.role {
        Role::Commit => vec![root.id.clone()],
        Role::File => Vec::new(),
      },
      body: inscription.body.clone(),
      ..NewInscription::default()
    })
    .collect();
  context.inscribe(vec![root.clone()], inscriptions, funding, reveal_key)
}

/// registerName: a `name` registration, alone in its own output so it can be sold. Send it in two steps (ni.rs).
pub fn register_name(
  context: &Context,
  op: &Op,
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  context.inscribe(
    Vec::new(),
    vec![op_inscription(op, None)?],
    funding,
    reveal_key,
  )
}

/// registerName for several names in one commit and reveal: each alone in its own output, so each can be sold.
pub fn register_names(
  context: &Context,
  ops: &[Op],
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  let outputs = ops
    .iter()
    .map(|op| Ok(vec![op_inscription(op, None)?]))
    .collect::<Result<_>>()?;
  context.inscribe_outputs(Vec::new(), outputs, funding, reveal_key)
}

/// An op inscribed as the only child of `parent`, which goes back to its holder in output 0: setName and
/// updateRing.
pub fn child_op(
  context: &Context,
  parent: &Parent,
  op: &Op,
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  context.inscribe(
    vec![parent.clone()],
    vec![op_inscription(op, Some(&parent.id))?],
    funding,
    reveal_key,
  )
}

/// createRing: a `ring` op, alone in its own output. The ring is this inscription; its holder edits it with child
/// `ring` ops.
pub fn create_ring(
  context: &Context,
  op: &Op,
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  context.inscribe(
    Vec::new(),
    vec![op_inscription(op, None)?],
    funding,
    reveal_key,
  )
}

/// Several `ring` ops in one reveal, each alone in its own output (ord's `--batch separate`): ring k is
/// `<reveal>i<k>`. With `parent`, each is its child, the parent spent once and back in output 0 (as one ring under a
/// parent is, child_op), and the rings follow it.
pub fn create_rings(
  context: &Context,
  parent: Option<&Parent>,
  ops: &[Op],
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  let outputs = ops
    .iter()
    .map(|op| Ok(vec![op_inscription(op, parent.map(|p| p.id.as_str()))?]))
    .collect::<Result<Vec<_>>>()?;
  context.inscribe_outputs(
    parent.into_iter().cloned().collect(),
    outputs,
    funding,
    reveal_key,
  )
}

/// Several rings' updates in one reveal: every ring spent and back to its holder, each update a child of its own ring
/// alone, all of them in one output after the rings (as one update is, in update_ring's layout).
pub fn update_rings(
  context: &Context,
  updates: &[(Parent, Op)],
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  let inscriptions = updates
    .iter()
    .map(|(ring, op)| op_inscription(op, Some(&ring.id)))
    .collect::<Result<Vec<_>>>()?;
  context.inscribe(
    updates.iter().map(|(ring, _)| ring.clone()).collect(),
    inscriptions,
    funding,
    reveal_key,
  )
}

/// signGuestbook: a `sign` op alone in its own output, which the signer keeps. Signed as a name, it is the only child
/// of the name's registration (`signer`), which goes back to its holder in output 0: only the holder can make that
/// child, so it proves the name. Without one, the entry is anonymous.
pub fn sign_guestbook(
  context: &Context,
  signer: Option<&Parent>,
  op: &Op,
  funding: Vec<Utxo>,
  reveal_key: SecretKey,
) -> Result<InscribePlan> {
  match signer {
    Some(registration) => child_op(context, registration, op, funding, reveal_key),
    None => context.inscribe(
      Vec::new(),
      vec![op_inscription(op, None)?],
      funding,
      reveal_key,
    ),
  }
}

/// A site's root in a publish: a new site's root page and its metadata (about_metadata), inscribed first, or the
/// root this wallet holds.
pub enum SiteRoot<'a> {
  New(&'a [u8], Option<Vec<u8>>),
  Held(Parent),
}

/// A publish's plans, in the order they go out (publish).
pub struct Publishing {
  /// for a version too big for one reveal, its new files first, in reveals of their own (site::file_batches), each
  /// with its files' paths
  pub files: Vec<(InscribePlan, Vec<Option<String>>)>,
  /// a new site's root
  pub root: Option<InscribePlan>,
  pub version: InscribePlan,
  /// the version as its reveal inscribes it: after reveals of files, the commit alone, naming them by id
  pub inscribed: VersionPlan,
  /// a name's `set` pointing at the site
  pub set: Option<InscribePlan>,
}

impl Publishing {
  /// Every plan, in the order they go out: the files' own reveals, the root, the version, the set.
  pub fn plans(self) -> Vec<InscribePlan> {
    let mut plans = self
      .files
      .into_iter()
      .map(|(plan, _)| plan)
      .collect::<Vec<_>>();
    plans.extend(self.root);
    plans.push(self.version);
    plans.extend(self.set);
    plans
  }
}

/// planPublish (ni-builder's chain.js): a new site's root first, then the version, then, with `point` (a name's
/// registration and the records it keeps), a `set` pointing the name at the site. Each is funded by what the one
/// before leaves, its change included (InscribePlan::funding_after), so one coin pays for all of them and they go out
/// together.
///
/// A version whose files are more than one standard reveal holds goes as ord's practice is for a set that big:
/// several batches, each a standard transaction. Its files go first, in reveals of their own (site::file_batches);
/// the root and the commit come last, once every file has its id, and the commit names them by it.
pub fn publish(
  context: &Context,
  root: SiteRoot,
  version: &VersionPlan,
  point: Option<(&Parent, Option<Records>)>,
  mut funding: Vec<Utxo>,
  mut reveal_key: impl FnMut() -> SecretKey,
) -> Result<Publishing> {
  // a tip is paid once, by the first of them
  let mut context = context.clone();
  let mut files = Vec::new();
  let inscribed = match file_batches(version)? {
    None => version.clone(),
    Some(batches) => {
      let mut ids = HashMap::new();
      for batch in batches {
        let plan = context.inscribe(
          Vec::new(),
          batch
            .iter()
            .map(|i| {
              let file = &version.inscriptions[*i];
              NewInscription {
                content_type: Some(file.content_type.clone()),
                body: file.body.clone(),
                ..NewInscription::default()
              }
            })
            .collect(),
          funding.clone(),
          reveal_key(),
        )?;
        context.tip = None;
        funding = plan.funding_after(&funding);
        for (k, i) in batch.iter().enumerate() {
          ids.insert(*i, plan.ids[k].clone());
        }
        let paths = batch
          .iter()
          .map(|i| version.inscriptions[*i].path.clone())
          .collect();
        files.push((plan, paths));
      }
      named_by_id(version, &ids)?
    }
  };
  let (root, root_plan) = match root {
    SiteRoot::Held(parent) => (parent, None),
    SiteRoot::New(html, about) => {
      let plan = create_site(&context, html, about, funding.clone(), reveal_key())?;
      context.tip = None;
      let id = plan.ids[0].clone();
      let parent = Parent::at(&id, &plan.locations[&id]);
      funding = plan.funding_after(&funding);
      (parent, Some(plan))
    }
  };
  let plan = publish_version(&context, &root, &inscribed, funding.clone(), reveal_key())?;
  context.tip = None;
  funding = plan.funding_after(&funding);
  let set = match point {
    Some((registration, records)) => {
      let op = set_op(&root.id, records)?;
      Some(child_op(
        &context,
        registration,
        &op,
        funding,
        reveal_key(),
      )?)
    }
    None => None,
  };
  Ok(Publishing {
    files,
    root: root_plan,
    version: plan,
    inscribed,
    set,
  })
}

#[cfg(test)]
mod tests {
  use {super::*, ni_protocol::name_op};

  #[test]
  fn ops_carry_the_ni_metaprotocol_and_names_none() {
    let site = format!("{}i0", "ab".repeat(32));
    let set = op_inscription(&set_op(&site, None).unwrap(), Some(&site)).unwrap();
    assert_eq!(set.metaprotocol.as_deref(), Some("ni"));
    assert_eq!(set.content_type.as_deref(), Some("application/json"));
    // a name is a plain-text inscription, like .sats and .lits names
    let name = op_inscription(&name_op("alice.ltc").unwrap(), None).unwrap();
    assert_eq!(name.metaprotocol, None);
    assert_eq!(name.body, b"alice.ltc");
  }
}
