// noshi name register | set | show | transfer, noshi ring create | update | join | leave | keep | show, and noshi inscribe.

use {
  crate::{
    Spend,
    ctx::Ctx,
    out::{Done, Fail, cost_json, escaped},
    site::root_of,
    spend::{self, Spent},
  },
  clap::Args,
  ni_core::{
    ni::Ni,
    plan::format_bytes,
    plans::{
      Batch, Compression, Inscribe, InscribeFile, Keeping, MOST_RING_MEMBERS, Metadata, NameSet,
      NewRing, RING_ON_ITS_WAY, RingChange,
    },
    site::read_state,
  },
  ni_protocol::{is_inscription_id, normalize_name},
  serde_json::{Map, Value, json},
  std::path::{Path, PathBuf},
};

pub(crate) fn name_arg(text: &str) -> Result<String, Fail> {
  normalize_name(text).ok_or_else(|| {
    Fail::new(format!(
      "\"{text}\" is not a name: label.tld, like alice.ltc (PROTOCOL.md, name)"
    ))
  })
}

pub async fn register(ctx: &Ctx, name: &str, spend: &Spend) -> Result<Done, Fail> {
  let name = name_arg(name)?;
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_name_claim(&name, &options).await?;
  let registration = plan.inscriptions[0].id.clone();
  let mut json = Map::new();
  json.insert("name".into(), name.clone().into());
  json.insert("registration".into(), registration.clone().into());
  json.extend(cost_json(&plan));
  if let Spent::Shown(done) = spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    return Ok(done);
  }
  Ok(Done::new(
    vec![
      format!("Claimed {name}: {registration}"),
      "  yours once it is in a block, unless someone inscribed the name first".into(),
      format!("  Point it at a site: noshi name set {name} --site <dir|root>"),
    ],
    Value::Object(json),
  ))
}

/// --record key=value, in the order given.
fn records(pairs: &[String]) -> Result<Option<Vec<(String, String)>>, Fail> {
  let mut records = Vec::<(String, String)>::new();
  for pair in pairs {
    match pair.split_once('=') {
      Some((key, value)) if !key.is_empty() => {
        // a key given twice keeps its first place and its last value, as a JavaScript object does
        match records.iter_mut().find(|(k, _)| k == key) {
          Some(record) => record.1 = value.into(),
          None => records.push((key.into(), value.into())),
        }
      }
      _ => return Err(Fail::new(format!("--record {pair}: use key=value"))),
    }
  }
  Ok((!records.is_empty()).then_some(records))
}

/// Records in the order a JavaScript object keeps its keys: array indices ("0", "7") first, by number, then the
/// others as given.
fn js_order(records: &[(String, String)]) -> Vec<&(String, String)> {
  let index = |key: &str| {
    (key == "0" || (!key.starts_with('0') && key.bytes().all(|b| b.is_ascii_digit())))
      .then(|| key.parse::<u32>().ok())
      .flatten()
      .filter(|n| *n < u32::MAX)
  };
  let mut indices = records
    .iter()
    .filter(|(k, _)| index(k).is_some())
    .collect::<Vec<_>>();
  indices.sort_by_key(|(k, _)| index(k));
  indices.extend(records.iter().filter(|(k, _)| index(k).is_none()));
  indices
}

pub async fn set(
  ctx: &Ctx,
  name: &str,
  site: Option<String>,
  pairs: &[String],
  registration: Option<String>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let name = name_arg(name)?;
  let ni = ctx.ni()?;
  let site = root_of(
    ctx,
    &ni,
    site.as_deref().unwrap_or(""),
    "noshi name set --site",
  )
  .await?;
  let records = records(pairs)?;
  if let Some(id) = &registration
    && !is_inscription_id(id)
  {
    return Err(Fail::new("--registration must be an inscription id"));
  }
  let options = spend::options(spend)?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_name_set(
      &NameSet {
        name: name.clone(),
        site: site.clone(),
        records: records.clone(),
        registration,
      },
      &options,
    )
    .await?;
  let set = &plan.inscriptions[0];
  let mut json = Map::new();
  json.insert("name".into(), name.into());
  json.insert(
    "registration".into(),
    set.parent.clone().unwrap_or_default().into(),
  );
  json.insert("site".into(), site.into());
  json.insert(
    "records".into(),
    match &records {
      None => Value::Null,
      Some(records) => Value::Object(
        js_order(records)
          .into_iter()
          .map(|(k, v)| (k.clone(), Value::from(v.as_str())))
          .collect(),
      ),
    },
  );
  json.insert("set".into(), set.id.clone().into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Set: {}", set.id),
        "  It takes effect once mined.".into(),
      ],
      Value::Object(json),
    )),
  }
}

pub async fn show(ctx: &Ctx, name: &str) -> Result<Done, Fail> {
  let name = name_arg(name)?;
  let ni = ctx.ni()?;
  let Some(found) = ni.chain().ni()?.name_json(&name).await? else {
    return Ok(Done::new(
      vec![format!("{name} is not registered")],
      json!({ "name": name, "registration": null }),
    ));
  };
  let registration = &found["registration"];
  let mut lines = vec![
    name.clone(),
    format!(
      "  registration  {} (owner {})",
      escaped(registration["id"].as_str().unwrap_or("-")),
      escaped(registration["owner"].as_str().unwrap_or("-"))
    ),
  ];
  lines.push(format!(
    "  site          {}",
    escaped(found["set"]["site"].as_str().unwrap_or("-"))
  ));
  if found["set"]["records"].is_object() {
    lines.push(format!(
      "  records       {}",
      escaped(&found["set"]["records"].to_string())
    ));
  }
  Ok(Done::new(lines, found))
}

pub async fn transfer(ctx: &Ctx, what: &str, to: &str, spend: &Spend) -> Result<Done, Fail> {
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_name_transfer(what, to, &options).await?;
  let moved = plan.txs[0]
    .inputs
    .iter()
    .find(|i| i.kind == ni_core::plan::InputKind::Parent)
    .map(|i| i.outpoint.clone());
  let mut json = Map::new();
  json.insert("what".into(), what.into());
  json.insert("to".into(), to.into());
  json.insert("output".into(), moved.into());
  json.insert("fee".into(), plan.fees.network.into());
  json.insert("txid".into(), plan.id.clone().into());
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        format!("Sent: {}", plan.id),
        format!("  {what} belongs to {to} once it is mined."),
      ],
      Value::Object(json),
    )),
  }
}

/// Names or site roots as a ring lists them; none is a list too (a ring waiting for its first site, or emptied).
fn members(members: &[String]) -> Result<Vec<String>, Fail> {
  members
    .iter()
    .map(|m| {
      if is_inscription_id(m) {
        Ok(m.clone())
      } else {
        name_arg(m)
      }
    })
    .collect()
}

/// The rings `ring create --from` opens: a JSON list of titles or of {"title", "members"}, an object whose "rings"
/// list them (the launch kit's manifest.json), or text, one title a line.
fn rings_from(file: &Path) -> Result<Vec<NewRing>, Fail> {
  let text =
    std::fs::read_to_string(file).map_err(|err| Fail::new(format!("{}: {err}", file.display())))?;
  let bad = || {
    Fail::new(format!(
      "{}: a list of titles or of {{\"title\", \"members\"}}, an object with \"rings\", or one title a line",
      file.display()
    ))
  };
  let rings = match serde_json::from_str::<Value>(&text) {
    Ok(json) => {
      let list = match &json {
        Value::Array(list) => list.clone(),
        Value::Object(top) => top
          .get("rings")
          .and_then(Value::as_array)
          .cloned()
          .ok_or_else(bad)?,
        _ => return Err(bad()),
      };
      list
        .iter()
        .map(|item| match item {
          Value::String(title) => Ok(NewRing {
            title: title.clone(),
            members: Vec::new(),
          }),
          Value::Object(ring) => Ok(NewRing {
            title: ring
              .get("title")
              .and_then(Value::as_str)
              .ok_or_else(bad)?
              .to_string(),
            members: match ring.get("members") {
              None | Some(Value::Null) => Vec::new(),
              Some(Value::Array(members)) => members
                .iter()
                .map(|m| m.as_str().map(String::from).ok_or_else(bad))
                .collect::<Result<_, _>>()?,
              Some(_) => return Err(bad()),
            },
          }),
          _ => Err(bad()),
        })
        .collect::<Result<Vec<_>, _>>()?
    }
    Err(_) => text
      .lines()
      .map(str::trim)
      .filter(|line| !line.is_empty())
      .map(|title| NewRing {
        title: title.into(),
        members: Vec::new(),
      })
      .collect(),
  };
  if rings.is_empty() {
    return Err(Fail::new(format!("{} lists no ring", file.display())));
  }
  Ok(rings)
}

pub async fn ring_create(
  ctx: &Ctx,
  title: &str,
  given: &[String],
  parent: Option<&str>,
  from: Option<&Path>,
  spend: &Spend,
) -> Result<Done, Fail> {
  let title = title.trim().to_string();
  let rings = match (from, title.is_empty()) {
    (Some(_), false) => {
      return Err(Fail::new(
        "A title or --from <file>, one of the two (the file's rings are opened together)",
      ));
    }
    (Some(_), true) if !given.is_empty() => {
      return Err(Fail::new(
        "--member is for one ring; give each ring's members in the file",
      ));
    }
    (Some(file), true) => rings_from(file)?,
    (None, true) => {
      return Err(Fail::new(
        "noshi ring create <title> [--member <name|root>…] [--parent <id>], or --from <file>",
      ));
    }
    (None, false) => vec![NewRing {
      title: title.clone(),
      members: members(given)?,
    }],
  };
  for ring in &rings {
    members(&ring.members)?;
  }
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_rings_create(&rings, parent, &options).await?;
  let made = plan
    .inscriptions
    .iter()
    .zip(&rings)
    .map(|(i, ring)| json!({ "ring": i.id, "title": ring.title.trim(), "members": ring.members }))
    .collect::<Vec<_>>();
  let mut json = Map::new();
  if let [one] = made.as_slice() {
    json.extend(one.as_object().cloned().unwrap_or_default());
  } else {
    json.insert("rings".into(), made.into());
  }
  json.insert("parent".into(), parent.into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let mut lines = plan
        .inscriptions
        .iter()
        .zip(&rings)
        .map(|(i, ring)| format!("Ring: {}  {}", i.id, ring.title.trim()))
        .collect::<Vec<_>>();
      lines.push(
        "  Sites join by listing it (noshi ring join <ring>); its holder adds them (noshi ring keep <ring>)".into(),
      );
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

pub async fn ring_update(
  ctx: &Ctx,
  ring: &str,
  title: Option<String>,
  given: &[String],
  spend: &Spend,
) -> Result<Done, Fail> {
  if !is_inscription_id(ring) {
    return Err(Fail::new(
      "noshi ring update <ring id> --title <title> --member …",
    ));
  }
  let title =
    title.ok_or_else(|| Fail::new("--title is required (the whole ring is restated each time)"))?;
  let members = members(given)?;
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, spend)?;
  let plan = ni
    .plan_ring_update(ring, &title, &members, &options)
    .await?;
  let update = plan.inscriptions[0].id.clone();
  let mut json = Map::new();
  json.insert("ring".into(), ring.into());
  json.insert("update".into(), update.clone().into());
  json.insert("title".into(), title.into());
  json.insert("members".into(), members.into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![format!("Ring updated: {update}")],
      Value::Object(json),
    )),
  }
}

/// The site `ring join` and `ring leave` change: --site (a folder published with noshi, a root id or a name), else
/// the folder this runs in when it is one, else the one site this wallet holds. With its folder, when it has one.
async fn site_for_rings(
  ctx: &Ctx,
  ni: &Ni,
  site: Option<&str>,
  what: &str,
) -> Result<(String, Option<PathBuf>), Fail> {
  let folder = |text: &str| {
    let path = Path::new(text);
    path
      .is_dir()
      .then(|| std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf()))
  };
  if let Some(site) = site {
    let root = root_of(ctx, ni, site, what).await?;
    return Ok((root, folder(site)));
  }
  if let Ok(state) = read_state(Path::new("."))
    && state.root.is_some()
    && state.network.as_deref() == Some(ctx.network()?.as_str())
  {
    let root = root_of(ctx, ni, ".", what).await?;
    return Ok((root, folder(".")));
  }
  let held = crate::browse::held(ni)
    .await
    .map_err(|_| Fail::new(format!("{what}: which site? --site <folder|root|name>")))?;
  match held.sites.as_slice() {
    [one] => Ok((one.clone(), None)),
    [] => Err(Fail::new(format!(
      "{what}: this wallet holds no site yet (noshi site publish <folder> makes one)"
    ))),
    _ => Err(Fail::new(format!(
      "{what}: this wallet holds {} sites; say which with --site <folder|root|name>",
      held.sites.len()
    ))),
  }
}

/// noshi ring join | leave: the site's next version with the same files and its webrings, that one added or taken out
/// (Ni::plan_site_rings). Only the commit is inscribed; the site's other rings stay.
pub async fn ring_membership(
  ctx: &Ctx,
  ring: &str,
  site: Option<&str>,
  message: Option<String>,
  join: bool,
  spend: &Spend,
) -> Result<Done, Fail> {
  let what = if join {
    "noshi ring join"
  } else {
    "noshi ring leave"
  };
  if !is_inscription_id(ring) {
    return Err(Fail::new(format!(
      "{what} <ring id> [--site <folder|root|name>]"
    )));
  }
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  let (root, dir) = site_for_rings(ctx, &ni, site, what).await?;
  spend::ready(ctx, &ni, spend)?;
  let change = RingChange {
    root: root.clone(),
    join: if join { vec![ring.into()] } else { Vec::new() },
    leave: if join { Vec::new() } else { vec![ring.into()] },
    message,
    dir,
  };
  let plan = ni.plan_site_rings(&change, &options).await?;
  let commit = plan
    .inscriptions
    .first()
    .ok_or_else(|| Fail::new("The plan has no commit").code("bug"))?;
  let rings = commit
    .body
    .as_ref()
    .and_then(|op| op["rings"].as_array().cloned())
    .unwrap_or_default();
  let mut json = Map::new();
  json.insert("root".into(), root.clone().into());
  json.insert("ring".into(), ring.into());
  json.insert((if join { "joined" } else { "left" }).into(), true.into());
  json.insert("commit".into(), commit.id.clone().into());
  json.insert("rings".into(), rings.into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => Ok(Done::new(
      vec![
        match join {
          true => format!("Joined: {root} lists {ring}"),
          false => format!("Left: {root} no longer lists {ring}"),
        },
        format!("  version   {}", commit.id),
        match join {
          true => "  Public neighborhoods include the site on confirmation. Independent rings must also list it.".into(),
          false => "  It shows once the next block is mined.".into(),
        },
      ],
      Value::Object(json),
    )),
  }
}

/// noshi ring keep: for rings this wallet holds, the sites asking to join (their newest version lists the ring, which
/// doesn't list them, by the mirror), added to each ring's whole list in one commit and reveal. Nothing to add is no
/// error, so it can run from cron.
pub async fn ring_keep(
  ctx: &Ctx,
  rings: &[String],
  only: &[String],
  spend: &Spend,
) -> Result<Done, Fail> {
  if !only.is_empty() && rings.len() != 1 {
    return Err(Fail::new("Use --only with exactly one ring."));
  }
  if rings.is_empty() || rings.iter().any(|r| !is_inscription_id(r)) {
    return Err(Fail::new("noshi ring keep <ring id>… [--dry-run] [--yes]"));
  }
  let options = spend::options(spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  // run from cron, a keep that finds the last one still on its way waits for the next run: not an error
  if ni.ring_change_on_its_way().await? {
    return Ok(Done::new(
      vec![RING_ON_ITS_WAY.into()],
      json!({ "sent": false, "waiting": true }),
    ));
  }
  let mut keeping = Vec::new();
  for ring in rings {
    let found = ni.ring_keeping_selected(ring, only).await?;
    if keeping.iter().any(|k: &Keeping| k.ring == found.ring) {
      continue;
    }
    keeping.push(found);
  }
  let mut lines = Vec::new();
  for k in &keeping {
    lines.push(format!(
      "{}  {}  {} member{}{}",
      escaped(&k.ring),
      escaped(&k.title),
      k.members.len(),
      if k.members.len() == 1 { "" } else { "s" },
      match k.adds.len() {
        0 => ", nobody asking".to_string(),
        n => format!(", adds {n}: {}", escaped(&k.adds.join(", "))),
      }
    ));
    if !k.left_out.is_empty() {
      lines.push(format!(
        "  full: {} more asking don't fit under {} members; open a suburb ring for them: noshi ring create \"{}\"",
        k.left_out.len(),
        MOST_RING_MEMBERS,
        escaped(&k.suburb())
      ));
    }
    if !k.not_back.is_empty() {
      lines.push(format!(
        "  listed, not listing it back (kept): {}",
        escaped(&k.not_back.join(", "))
      ));
    }
  }
  let mut json = Map::new();
  json.insert(
    "rings".into(),
    serde_json::to_value(&keeping).unwrap_or_default(),
  );
  if keeping.iter().all(|k| k.adds.is_empty()) {
    lines.push("No sites need a keeper update.".into());
    json.insert("sent".into(), false.into());
    return Ok(Done::new(lines, Value::Object(json)));
  }
  spend::ready(ctx, &ni, spend)?;
  let plan = ni.plan_ring_keep(&keeping, &options).await?;
  let updates = plan
    .inscriptions
    .iter()
    .map(|i| json!({ "update": i.id, "ring": i.parent }))
    .collect::<Vec<_>>();
  json.insert("updates".into(), updates.into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(operation) => {
      json.insert("sent".into(), true.into());
      json.insert("txids".into(), operation.txids.clone().into());
      for i in &plan.inscriptions {
        lines.push(format!(
          "Ring updated: {}  ({})",
          i.id,
          i.parent.as_deref().unwrap_or("-")
        ));
      }
      lines.push("  The sites are in once it is mined.".into());
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

pub async fn ring_show(ctx: &Ctx, ring: &str) -> Result<Done, Fail> {
  if !is_inscription_id(ring) {
    return Err(Fail::new("noshi ring show <ring id>"));
  }
  let ni = ctx.ni()?;
  let Some(found) = ni.ring_view(ring).await? else {
    return Ok(Done::new(
      vec![format!("{ring} is not a ring")],
      json!({ "ring": null }),
    ));
  };
  let mut lines = vec![escaped(found["title"].as_str().unwrap_or("-"))];
  // active joins for a neighborhood, the owner's list for other rings
  for site in found["sites"].as_array().into_iter().flatten() {
    lines.push(format!(
      "  {}",
      escaped(site["member"].as_str().unwrap_or("-"))
    ));
  }
  Ok(Done::new(lines, found))
}

/// noshi inscribe's options; every file gets them.
#[derive(Args)]
pub struct InscribeArgs {
  /// The files to inscribe
  #[arg(required = true)]
  files: Vec<PathBuf>,
  /// Their MIME type [default: by extension]
  #[arg(long = "content-type")]
  content_type: Option<String>,
  /// br or gzip: compressed when that makes them smaller
  #[arg(long)]
  compress: Option<String>,
  /// Metadata as JSON (stored as CBOR), or @file.json
  #[arg(long)]
  metadata: Option<String>,
  /// Metadata as CBOR, from a file
  #[arg(long = "cbor-metadata", value_name = "FILE")]
  cbor_metadata: Option<PathBuf>,
  /// A metaprotocol tag
  #[arg(long)]
  metaprotocol: Option<String>,
  /// Serve another inscription's content (its id)
  #[arg(long)]
  delegate: Option<String>,
  /// An inscription this wallet holds that they are children of (repeat it)
  #[arg(long = "parent", value_name = "ID")]
  parents: Vec<String>,
  /// shared (one output, one sat apart) or separate (an output each)
  #[arg(long, default_value = "shared")]
  batch: String,
  #[command(flatten)]
  spend: Spend,
}

impl InscribeArgs {
  /// One file with every option at its default, as `noshi inscribe <file>` gives it (the terminal app's n on Files).
  pub fn file(path: PathBuf) -> Self {
    Self {
      files: vec![path],
      content_type: None,
      compress: None,
      metadata: None,
      cbor_metadata: None,
      metaprotocol: None,
      delegate: None,
      parents: Vec::new(),
      batch: "shared".into(),
      spend: Spend::default(),
    }
  }

  /// One file with the options the terminal app's o on Files asks for: its content type, compression (br or gzip),
  /// metadata (JSON or @file.json) and parents; the rest at their defaults.
  pub fn with_options(
    path: PathBuf,
    content_type: Option<String>,
    compress: Option<String>,
    metadata: Option<String>,
    parents: Vec<String>,
  ) -> Self {
    Self {
      content_type,
      compress,
      metadata,
      parents,
      ..Self::file(path)
    }
  }
}

pub async fn inscribe(ctx: &Ctx, args: &InscribeArgs) -> Result<Done, Fail> {
  let compression = match args.compress.as_deref() {
    None => None,
    Some("br") => Some(Compression::Br),
    Some("gzip") => Some(Compression::Gzip),
    Some(other) => {
      return Err(Fail::new(format!("--compress is br or gzip, not {other}")));
    }
  };
  let metadata = match (&args.metadata, &args.cbor_metadata) {
    (Some(_), Some(_)) => {
      return Err(Fail::new("--metadata or --cbor-metadata, one of the two"));
    }
    (Some(text), None) => {
      let text = match text.strip_prefix('@') {
        Some(file) => {
          std::fs::read_to_string(file).map_err(|err| Fail::new(format!("{file}: {err}")))?
        }
        None => text.clone(),
      };
      Some(Metadata::Json(serde_json::from_str(&text).map_err(
        |err| Fail::new(format!("--metadata isn't JSON: {err}")),
      )?))
    }
    (None, Some(file)) => {
      Some(Metadata::Cbor(std::fs::read(file).map_err(|err| {
        Fail::new(format!("{}: {err}", file.display()))
      })?))
    }
    (None, None) => None,
  };
  let batch = match args.batch.as_str() {
    "shared" => Batch::Shared,
    "separate" => Batch::Separate,
    other => {
      return Err(Fail::new(format!(
        "--batch is shared or separate, not {other}"
      )));
    }
  };
  let mut files = Vec::new();
  for path in &args.files {
    files.push(InscribeFile {
      name: Some(
        path
          .file_name()
          .map(|n| n.to_string_lossy().into_owned())
          .unwrap_or_else(|| path.display().to_string()),
      ),
      body: std::fs::read(path).map_err(|err| Fail::new(format!("{}: {err}", path.display())))?,
      content_type: args.content_type.clone(),
      compression,
      metadata: metadata.clone(),
      metaprotocol: args.metaprotocol.clone(),
      delegate: args.delegate.clone(),
      parents: None,
    });
  }
  let options = spend::options(&args.spend)?;
  let ni = ctx.ni()?;
  ni.chain().ord()?;
  spend::ready(ctx, &ni, &args.spend)?;
  let plan = ni
    .plan_inscribe(
      &Inscribe {
        files,
        parents: args.parents.clone(),
        batch,
      },
      &options,
    )
    .await?;
  let inscriptions = plan
    .inscriptions
    .iter()
    .map(|i| json!({ "id": i.id, "file": i.path, "contentType": i.content_type, "bytes": i.bytes }))
    .collect::<Vec<_>>();
  let mut json = Map::new();
  json.insert("inscriptions".into(), inscriptions.into());
  json.extend(cost_json(&plan));
  match spend::go(ctx, &ni, &plan, &args.spend, json.clone()).await? {
    Spent::Shown(done) => Ok(done),
    Spent::Sent(_) => {
      let mut lines = plan
        .inscriptions
        .iter()
        .map(|i| {
          format!(
            "Inscribed: {}  {}{}",
            i.id,
            format_bytes(i.bytes),
            i.path
              .as_ref()
              .map(|p| format!("  {p}"))
              .unwrap_or_default()
          )
        })
        .collect::<Vec<_>>();
      lines.push("  They show once the next block is mined.".into());
      Ok(Done::new(lines, Value::Object(json)))
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn titles(file: &str, text: &str) -> Result<Vec<(String, usize)>, String> {
    let dir = std::env::temp_dir().join(format!("noshi-rings-from-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(file);
    std::fs::write(&path, text).unwrap();
    let rings = rings_from(&path)
      .map(|rings| {
        rings
          .into_iter()
          .map(|r| (r.title, r.members.len()))
          .collect()
      })
      .map_err(|fail| fail.message);
    std::fs::remove_file(&path).unwrap();
    rings
  }

  /// `ring create --from`: the launch kit's manifest as it is, a list of titles or of rings, or a title a line.
  #[test]
  fn rings_from_a_file() {
    let want = |list: &[(&str, usize)]| {
      Ok(
        list
          .iter()
          .map(|(t, n)| (t.to_string(), *n))
          .collect::<Vec<_>>(),
      )
    };
    // the manifest's rings carry more than a title: the rest is left alone, and none has members
    assert_eq!(
      titles(
        "manifest.json",
        r#"{ "what": "…", "rings": [{ "n": 1, "title": "Area51", "slug": "area51" }, { "title": "Fan Club" }] }"#
      ),
      want(&[("Area51", 0), ("Fan Club", 0)])
    );
    assert_eq!(
      titles(
        "list.json",
        r#"["Tokyo", { "title": "Retro Web", "members": ["alice.ltc", "bob.ltc"] }]"#
      ),
      want(&[("Tokyo", 0), ("Retro Web", 2)])
    );
    assert_eq!(
      titles("day1.txt", "Area51\n\n  Main Street  \nWhat's Cool\n"),
      want(&[("Area51", 0), ("Main Street", 0), ("What's Cool", 0)])
    );
    for (file, text) in [
      ("empty.txt", "\n \n"),
      ("none.json", r#"{ "rings": [] }"#),
      ("other.json", r#"{ "titles": ["Area51"] }"#),
      ("number.json", "[1]"),
      (
        "members.json",
        r#"[{ "title": "X", "members": "alice.ltc" }]"#,
      ),
    ] {
      assert!(titles(file, text).is_err(), "{file}");
    }
  }
}
