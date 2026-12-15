// The browser: Go to's places resolved by ni-core (its browse.rs),
// with what only the app knows added (its own site at a root: the site's id, changes not live yet, a version on its
// way; a claim of its own the mirror doesn't list yet), files by inscription id, the network's lists, bookmarks and
// history in $NI_HOME, per network. Stop gives up what Go to is loading (resolve and fetch), and the requests they
// had out. Visiting never spends and works locked. Signing a guestbook, and a site holder's rules for
// one, are plans like any spend: planned here, reviewed in the interface, confirmed by `confirm`.

use {
  crate::{
    chain::in_flight,
    desktop::Desktop,
    error::{AppError, Result},
    shapes::{
      BookmarkRequest, BookmarkUpdateRequest, ChainRequest, ContactRequest, ContactUpdateRequest,
      FeedRequest, FilesRequest, GuestbookRequest, GuestbookRulesRequest, IdRequest, LimitRequest,
      LocationRequest, NameRequest, NamesRequest, NetworkSearchRequest, OnRequest, RandomRequest,
      ResolveRequest, SignRequest, SiteRequest, TimeRequest, TokensRequest, VisitRequest,
    },
  },
  ni_core::{
    browse::{
      ANONYMOUS, Bookmark, BookmarkUpdate, FeedEntry, FileInfo, FilePage, FileShelf, Guestbook,
      NamePage, NetworkHit, PageFile, Place, Target, TargetKind, TokenPage, Visit, Webring,
      share_link,
    },
    contacts::{Contact, ContactUpdate},
    ni::Ni,
    plan::{Plan, PlanKind},
    plans::{Rules, Sign},
  },
  ni_protocol::Signers,
  std::{collections::HashSet, future::Future},
};

/// What's New's entries by default, and guestbook entries per followed site.
const FEED_LIMIT: u32 = 40;
const FILES_LIMIT: u32 = 60;
const FOLLOWED_SIGNS: u32 = 5;
/// Followed sites whose guestbooks What's New > Following reads.
const MAX_FOLLOWED: usize = 20;
/// Recent places Surf! avoids when it can.
const SURF_AVOIDS: usize = 12;

/// The name or root a location is about: what a feed entry, a bookmark or a visit names.
fn about(location: &str, ni: &Ni) -> Option<String> {
  match Place::parse(location, ni.network()) {
    Place::Name { name, .. } => Some(name),
    Place::Id { id, .. } => Some(id),
    _ => None,
  }
}

impl Desktop {
  pub async fn resolve(&self, req: ResolveRequest) -> Result<Target> {
    self
      .stoppable(async {
        let ni = self.ni();
        let mut target = ni.resolve(&req.input).await?;
        self.as_the_app_sees_it(&ni, &mut target).await;
        // WebView2 cannot navigate a child frame to nisite: under the Windows
        // frame policy. Use the isolated file renderer for live and cached sites.
        if cfg!(windows) && target.tree.is_some() {
          target.url = None;
        }
        Ok(target)
      })
      .await
  }

  /// Stop: what resolve and fetch are loading now gives up, with `cancelled`.
  pub async fn stop(&self) -> Result<()> {
    self.stopping.notify_waiters();
    Ok(())
  }

  /// `work`, unless Stop comes first: then it is dropped, and the requests it had out with it.
  async fn stoppable<T>(&self, work: impl Future<Output = Result<T>>) -> Result<T> {
    // a waiter from now on, polled or not, so a Stop that comes before the first poll counts
    let stopped = self.stopping.notified();
    tokio::select! {
      out = work => out,
      () = stopped => Err(AppError::cancelled("Stopped.")),
    }
  }

  /// What only the app knows about a place: its own site at the root (an id, changes not live yet, a version on its
  /// way), and a claim of its own that the mirror doesn't list yet.
  async fn as_the_app_sees_it(&self, ni: &Ni, target: &mut Target) {
    if let Some(root) = target.ids.root.clone()
      && let Ok(entries) = self.site_entries()
    {
      for entry in entries
        .into_iter()
        .filter(|e| e.network == ni.network().as_str())
      {
        let head = self.head(ni, &entry).await;
        if head.root.as_deref() != Some(root.as_str()) {
          continue;
        }
        target.yours = true;
        target.editable = true;
        target.site_id = Some(entry.id.clone());
        target.upcoming = head
          .versions
          .iter()
          .find(|v| v.height.is_none())
          .map(|v| v.number);
        if let Ok(site) = self.site(SiteRequest { id: entry.id }).await
          && site.changes > 0
        {
          target.changes = Some(site.changes);
        }
        break;
      }
    }
    if target.kind == TargetKind::Free
      && let Some(name) = target.name.clone()
    {
      let claiming = ni.operations().unwrap_or_default().into_iter().find(|op| {
        op.kind == PlanKind::NameClaim
          && op.name.as_deref() == Some(name.as_str())
          && in_flight(op.state)
      });
      if claiming.is_some() {
        // this wallet's own claim, on its way: not free for anyone else to claim from here
        target.kind = TargetKind::Name;
        target.yours = true;
        target.claimable = false;
        target.nearby = None;
      }
    }
  }

  pub async fn fetch(&self, req: LocationRequest) -> Result<PageFile> {
    self
      .stoppable(async { Ok(self.ni().fetch(&req.location).await?) })
      .await
  }

  /// The network's files by what they are, newest first: a page of a kind's or a type's.
  pub async fn files(&self, req: FilesRequest) -> Result<FilePage> {
    Ok(
      self
        .ni()
        .files(
          req.chain.as_deref(),
          req.of.as_deref(),
          req.before.as_deref(),
          req.limit.unwrap_or(FILES_LIMIT),
        )
        .await?,
    )
  }

  /// The network's names, newest first: a page of them.
  pub async fn network_names(&self, req: NamesRequest) -> Result<NamePage> {
    Ok(
      self
        .ni()
        .names(req.before.as_deref(), req.limit.unwrap_or(FILES_LIMIT))
        .await?,
    )
  }

  /// A page of the network's runes or LTC-20 tokens, newest first.
  pub async fn network_tokens(&self, req: TokensRequest) -> Result<TokenPage> {
    Ok(
      self
        .ni()
        .tokens(&req.standard, req.cursor.as_deref())
        .await?,
    )
  }

  /// Whether a frame's way to the old web is asked about (sitehost.rs, `ASKS`).
  pub async fn old_web_asks(&self, req: OnRequest) -> Result<()> {
    crate::sitehost::set_asks(req.on);
    Ok(())
  }

  /// The first file inscribed after a moment, to list the files from (Files' scrubber).
  pub async fn file_after(&self, req: TimeRequest) -> Result<Option<String>> {
    Ok(self.ni().file_after(req.chain.as_deref(), req.time).await?)
  }

  pub async fn file_types(&self, req: ChainRequest) -> Result<Vec<FileShelf>> {
    Ok(self.ni().file_types(req.chain.as_deref()).await?)
  }

  pub async fn file_info(&self, req: IdRequest) -> Result<Option<FileInfo>> {
    Ok(self.ni().file_info(&req.id).await?)
  }

  /// What's New: the mirror's new sites and versions; Following keeps the sites bookmarked to follow and adds their
  /// guestbooks' newest entries; My rings keeps the sites in the webrings this wallet holds or its sites list.
  pub async fn feed(&self, req: FeedRequest) -> Result<Vec<FeedEntry>> {
    let ni = self.ni();
    let limit = req.limit.unwrap_or(FEED_LIMIT).clamp(1, 1000);
    let mut entries = ni.feed(req.before, limit).await?;
    match req.only.as_deref() {
      None => {}
      Some("following") => {
        let followed = ni
          .bookmarks()?
          .into_iter()
          .filter(|b| b.follow)
          .filter_map(|b| about(&b.location, &ni))
          .collect::<Vec<_>>();
        entries.retain(|e| followed.contains(&e.name));
        let mut seen = HashSet::new();
        for site in followed
          .into_iter()
          .filter(|s| seen.insert(s.clone()))
          .take(MAX_FOLLOWED)
        {
          // a site without a guestbook on this mirror just has none to show
          let Ok(book) = ni.guestbook_entries(&site, FOLLOWED_SIGNS).await else {
            continue;
          };
          entries.extend(
            book
              .into_iter()
              .filter(|g| req.before.is_none_or(|before| g.height < before))
              .map(|g| FeedEntry {
                id: format!("g:{}", g.id),
                kind: "guestbook".into(),
                name: site.clone(),
                title: None,
                note: Some(g.text),
                version: None,
                ring: None,
                from: Some(g.from.unwrap_or_else(|| ANONYMOUS.into())),
                height: g.height,
                at: g.at,
              }),
          );
        }
        entries.sort_by(|a, b| b.height.cmp(&a.height).then_with(|| b.at.cmp(&a.at)));
        entries.truncate(limit as usize);
      }
      Some("rings") => {
        let mut rings = self
          .rings()
          .await
          .unwrap_or_default()
          .into_iter()
          .map(|r| r.id)
          .collect::<HashSet<_>>();
        for site in self.sites().await.unwrap_or_default() {
          rings.extend(site.rings);
        }
        let mut members = HashSet::new();
        for ring in self
          .webrings()
          .await?
          .into_iter()
          .filter(|r| rings.contains(&r.id))
        {
          members.extend(ring.members.into_iter().map(|m| m.name));
        }
        entries.retain(|e| members.contains(&e.name));
      }
      Some(other) => {
        return Err(AppError::invalid(format!(
          "Unknown part of What's New \"{other}\" (following or rings)"
        )));
      }
    }
    Ok(entries)
  }

  /// Every webring with its members, kept until the next block: listing them asks the mirror about each member.
  pub async fn webrings(&self) -> Result<Vec<Webring>> {
    if let Some(rings) = &self.state.lock().expect("not poisoned").cache.webrings {
      return Ok(rings.clone());
    }
    let rings = self.ni().webrings().await?;
    self.state.lock().expect("not poisoned").cache.webrings = Some(rings.clone());
    Ok(rings)
  }

  /// Surf!: a named site with a version, never this wallet's own nor one in `not`, and rarely one seen lately.
  pub async fn random(&self, req: RandomRequest) -> Result<Option<String>> {
    let ni = self.ni();
    let mut not = req.not.unwrap_or_default();
    not.extend(
      self
        .names()
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|n| n.name),
    );
    let recent = ni
      .history(SURF_AVOIDS)
      .unwrap_or_default()
      .into_iter()
      .filter_map(|v| about(&v.location, &ni))
      .filter(|r| !not.contains(r))
      .collect::<Vec<_>>();
    let mut avoiding = not.clone();
    avoiding.extend(recent);
    if let Some(site) = ni.random_site(&avoiding, req.ring.as_deref()).await? {
      return Ok(Some(site));
    }
    // everything was seen lately: any but the ones it must never be
    Ok(ni.random_site(&not, req.ring.as_deref()).await?)
  }

  pub async fn search_network(&self, req: NetworkSearchRequest) -> Result<Vec<NetworkHit>> {
    Ok(
      self
        .ni()
        .search_network(&req.query, req.limit.unwrap_or(20))
        .await?,
    )
  }

  /// A site's guestbook, a page of it, newest first.
  pub async fn guestbook(&self, req: GuestbookRequest) -> Result<Guestbook> {
    Ok(
      self
        .ni()
        .guestbook_page(&req.name, req.before.as_deref(), req.limit)
        .await?,
    )
  }

  /// The link that opens a site in any browser: its own host when the network has a sites domain, else the mirror's
  /// /ni/<name>/ on the network's explorer.
  pub async fn share_link(&self, req: NameRequest) -> Result<Option<String>> {
    let ni = self.ni();
    let network = ni.network();
    let mirror = self.explorer_of(network, ni.endpoints());
    Ok(share_link(
      &req.name,
      self.sites_domain(network).as_deref(),
      mirror.as_deref(),
    ))
  }

  pub async fn bookmarks(&self) -> Result<Vec<Bookmark>> {
    Ok(self.ni().bookmarks()?)
  }

  pub async fn add_bookmark(&self, req: BookmarkRequest) -> Result<Bookmark> {
    Ok(self.ni().add_bookmark(
      &req.location,
      &req.title,
      req.folder,
      req.follow.unwrap_or(false),
    )?)
  }

  pub async fn update_bookmark(&self, req: BookmarkUpdateRequest) -> Result<Bookmark> {
    Ok(self.ni().update_bookmark(
      &req.id,
      BookmarkUpdate {
        title: req.title,
        folder: req.folder,
        follow: req.follow,
      },
    )?)
  }

  pub async fn remove_bookmark(&self, req: IdRequest) -> Result<()> {
    Ok(self.ni().remove_bookmark(&req.id)?)
  }

  /// The address book, this network's: recipients saved with a label, for the wallet's send forms.
  pub async fn contacts(&self) -> Result<Vec<Contact>> {
    Ok(self.ni().contacts()?)
  }

  pub async fn add_contact(&self, req: ContactRequest) -> Result<Contact> {
    Ok(self.ni().add_contact(&req.label, &req.address)?)
  }

  pub async fn update_contact(&self, req: ContactUpdateRequest) -> Result<Contact> {
    Ok(self.ni().update_contact(
      &req.id,
      ContactUpdate {
        label: req.label,
        address: req.address,
      },
    )?)
  }

  pub async fn remove_contact(&self, req: IdRequest) -> Result<()> {
    Ok(self.ni().remove_contact(&req.id)?)
  }

  pub async fn history(&self, req: LimitRequest) -> Result<Vec<Visit>> {
    Ok(self.ni().history(req.limit.unwrap_or(50))?)
  }

  /// A place shown, for the history on this computer.
  pub async fn record_visit(&self, req: VisitRequest) -> Result<()> {
    Ok(self.ni().record_visit(&req.location, &req.title)?)
  }

  pub async fn clear_history(&self) -> Result<()> {
    Ok(self.ni().clear_history()?)
  }

  /// Sign Guestbook: the plan for a `sign` op, reviewed like any spend before `confirm`.
  pub async fn plan_sign(&self, req: SignRequest) -> Result<Plan> {
    let ni = self.ni();
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni
      .plan_guestbook_sign(
        &Sign {
          site: req.site,
          message: req.message,
          from: req.from.filter(|f| !f.trim().is_empty()),
          registration: None,
        },
        &options,
      )
      .await?;
    self.checked(&ni, plan)
  }

  /// A guestbook's rules, from its site's holder: the plan for a `guestbook` op, reviewed like any spend.
  pub async fn plan_guestbook_rules(&self, req: GuestbookRulesRequest) -> Result<Plan> {
    let ni = self.ni();
    let signers = match req.signers.as_deref() {
      None => None,
      Some(word) => Some(Signers::parse(word).ok_or_else(|| {
        AppError::invalid(format!(
          "Who may sign: anyone, names or nobody, not \"{word}\""
        ))
      })?),
    };
    let options = self.options(&ni, req.fee_rate).await?;
    let plan = ni
      .plan_guestbook_rules(
        &Rules {
          site: req.site,
          signers,
          hide: req.hide,
        },
        &options,
      )
      .await?;
    self.checked(&ni, plan)
  }
}
