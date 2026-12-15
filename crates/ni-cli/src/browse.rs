// Looking round without the app: the network's names, its files by what they are (Litecoin's, or Bitcoin's with
// --chain bitcoin), how many of each kind there are, and every webring with its sites. Reading only: nothing here
// spends, and only the wallet's own rings (and sites, site.rs) need its addresses; the rest needs only the mirror (and
// the Bitcoin mirror for Bitcoin's files).

use {
  crate::{
    ctx::Ctx,
    out::{Done, Fail, escaped},
  },
  ni_core::{clients::OwnerInfo, ni::Ni},
  serde_json::json,
};

/// noshi files: newest first, every file or `of` a kind (image, code, text, …) or a type (image/png); `before` a file's
/// id, to page. The last line says how to ask for the next page.
pub async fn list(
  ctx: &Ctx,
  chain: Option<&str>,
  of: Option<&str>,
  before: Option<&str>,
  limit: u32,
) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let page = ni.files(chain, of, before, limit).await?;
  let mut lines: Vec<String> = page
    .files
    .iter()
    .map(|f| {
      format!(
        "{}  {:<9} {:<26} {:>9}  block {}",
        escaped(&f.id),
        escaped(&f.kind),
        escaped(&f.media),
        bytes(f.bytes),
        f.height
      )
    })
    .collect();
  if lines.is_empty() {
    lines.push("No files".into());
  }
  let next = if page.more {
    page.files.last().map(|f| f.id.clone())
  } else {
    None
  };
  if let Some(next) = &next {
    // the same question, one page on
    let mut again = String::from("noshi files");
    if let Some(chain) = chain {
      again.push_str(&format!(" --chain {chain}"));
    }
    if let Some(of) = of {
      again.push_str(&format!(" --of {of}"));
    }
    lines.push(format!("More: {again} --before {next}"));
  }
  Ok(Done::new(
    lines,
    json!({ "chain": chain.unwrap_or("litecoin"), "files": page.files, "more": page.more, "before": next }),
  ))
}

/// noshi names: the network's names, newest first, each with its registration (the inscription that holds it), its
/// number and its block; `before` a registration's id, to page. The last line says how to ask for the next page.
pub async fn names(ctx: &Ctx, before: Option<&str>, limit: u32) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let page = ni.names(before, limit).await?;
  let mut lines: Vec<String> = page
    .names
    .iter()
    .map(|n| {
      format!(
        "{:<28} #{:<8} block {:<8} {}",
        escaped(&n.name),
        n.number,
        n.height,
        escaped(&n.id)
      )
    })
    .collect();
  if lines.is_empty() {
    lines.push("No names".into());
  }
  let next = if page.more {
    page.names.last().map(|n| n.id.clone())
  } else {
    None
  };
  if let Some(next) = &next {
    lines.push(format!("More: noshi names --before {next}"));
  }
  Ok(Done::new(
    lines,
    json!({ "network": ni.network(), "names": page.names, "more": page.more, "before": next }),
  ))
}

/// noshi files types: each kind with how many files it has, and its fullest types.
pub async fn types(ctx: &Ctx, chain: Option<&str>) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let shelves = ni.file_types(chain).await?;
  let mut lines = Vec::new();
  for shelf in &shelves {
    lines.push(format!("{:<9} {}", escaped(&shelf.kind), shelf.count));
    for t in &shelf.types {
      lines.push(format!("  {:<30} {}", escaped(&t.media), t.count));
    }
  }
  if lines.is_empty() {
    lines.push("No files".into());
  }
  Ok(Done::new(
    lines,
    json!({ "chain": chain.unwrap_or("litecoin"), "kinds": shelves }),
  ))
}

/// noshi ring list: every webring on the network, its id (for noshi ring show and update) and its sites.
pub async fn rings(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let rings = ni.webrings().await?;
  let mut lines = Vec::new();
  for ring in &rings {
    let sites = ring
      .members
      .iter()
      .map(|s| escaped(&s.name))
      .collect::<Vec<_>>();
    lines.push(format!(
      "{}  {}  ({} sites)",
      escaped(&ring.id),
      escaped(&ring.title),
      sites.len()
    ));
    if !sites.is_empty() {
      lines.push(format!("  {}", sites.join(", ")));
    }
  }
  if lines.is_empty() {
    lines.push("No webrings".into());
  }
  Ok(Done::new(lines, json!({ "rings": rings })))
}

/// What this wallet holds, as the mirror's owner index says: the names, site roots and rings at its inscription
/// address (receive(1)), and at its receive address, where an older `ni` inscribed them (as the app reads them).
/// Refused by a mirror that keeps no address index.
pub async fn held(ni: &Ni) -> Result<OwnerInfo, Fail> {
  let api = ni.chain().ni()?;
  let (receive, _) = ni.addresses()?;
  let mut addresses = vec![ni.inscription_address()?];
  if !addresses.contains(&receive) {
    addresses.push(receive);
  }
  let mut held: Option<OwnerInfo> = None;
  for address in &addresses {
    let Some(info) = api.owner_info(address).await? else {
      continue;
    };
    match held.as_mut() {
      None => held = Some(info),
      Some(held) => {
        held.names.extend(info.names);
        held.sites.extend(info.sites);
        held.rings.extend(info.rings);
      }
    }
  }
  held.ok_or_else(|| {
    Fail::new(format!(
      "{} can't say what an address holds: it keeps no address index",
      api.base()
    ))
    .code("unsupported")
  })
}

/// noshi ring list --mine: the webrings this wallet holds (`ring update` changes them), each with its members and the
/// sites asking to join (their newest version lists the ring, which doesn't list them yet).
pub async fn own_rings(ctx: &Ctx) -> Result<Done, Fail> {
  let ni = ctx.ni()?;
  let held = held(&ni).await?;
  let api = ni.chain().ni()?;
  let mut lines = Vec::new();
  let mut rings = Vec::new();
  let open = ni.open_ring_ids().await;
  for id in &held.rings {
    let Some(mut ring) = api.ring_info(id).await? else {
      continue;
    };
    if open.contains(id) {
      ring.include_joins();
    }
    let members = ring
      .sites
      .iter()
      .map(|s| escaped(&s.member))
      .collect::<Vec<_>>();
    let asking = ring
      .asking
      .iter()
      .map(|a| escaped(a.name.as_deref().unwrap_or(&a.site)))
      .collect::<Vec<_>>();
    lines.push(format!(
      "{}  {}  ({} site{}{})",
      escaped(id),
      escaped(&ring.title),
      members.len(),
      if members.len() == 1 { "" } else { "s" },
      match asking.len() {
        0 => String::new(),
        n => format!(", {n} asking to join"),
      }
    ));
    if !members.is_empty() {
      lines.push(format!("  {}", members.join(", ")));
    }
    if !asking.is_empty() {
      lines.push(format!("  asking: {}", asking.join(", ")));
    }
    rings.push(json!({
      "id": id, "number": ring.number, "height": ring.height, "title": ring.title,
      "members": ring.sites.iter().map(|s| &s.member).collect::<Vec<_>>(),
      "asking": ring.asking.iter().map(|a| &a.site).collect::<Vec<_>>(),
    }));
  }
  if lines.is_empty() {
    lines.push("This wallet holds no webrings yet (noshi ring create makes one)".into());
  }
  Ok(Done::new(lines, json!({ "rings": rings })))
}

/// A file's size as a person reads it.
fn bytes(n: u64) -> String {
  match n {
    n if n >= 1_000_000 => format!("{:.1} MB", n as f64 / 1_000_000.0),
    n if n >= 1_000 => format!("{:.1} KB", n as f64 / 1_000.0),
    n => format!("{n} B"),
  }
}
