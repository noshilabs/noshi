// The Tauri side of the backend: one command per method of the interface's Backend (ui/src/backend/types.ts), named
// as ui/src/backend/invoke.ts calls it (`planNameClaim` → `plan_name_claim`, with the request as `req`), each a call to
// Desktop. Four more are the desktop's own: the folder picker, the activity that keeps the wallet unlocked, the
// system's menu bar, and a screen in a window of its own.

use {
  crate::{desktop::Desktop, error::AppError, shapes::*},
  ni_core::{
    browse::{
      Bookmark, FeedEntry, FileInfo, FilePage, FileShelf, Guestbook, NamePage, NetworkHit,
      PageFile, Target, TokenHoldings, TokenPage, Visit, Webring,
    },
    clients::Ltc20Token,
    contacts::Contact,
    netview::NetworkView,
    plan::{Operation, Plan},
  },
  std::sync::Arc,
  tauri::{AppHandle, State},
  tauri_plugin_dialog::DialogExt,
};

macro_rules! commands {
  ($($name:ident($($arg:ident: $ty:ty)?) -> $out:ty;)*) => {
    $(
      #[tauri::command]
      async fn $name(desktop: State<'_, Arc<Desktop>>, $($arg: $ty)?) -> Result<$out, AppError> {
        desktop.$name($($arg)?).await
      }
    )*

    /// The Backend's methods, as commands.
    #[cfg(test)]
    pub const BACKEND: &[&str] = &[$(stringify!($name)),*];

    pub fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
      tauri::generate_handler![$($name,)* pick_folder, touch, set_menu, open_window]
    }
  };
}

commands! {
  status() -> ChainStatus;
  search(req: SearchRequest) -> Vec<SearchResult>;
  network() -> NetworkView;

  wallet() -> Option<WalletInfo>;
  new_phrase() -> NewPhrase;
  create_wallet(req: CreateWalletRequest) -> WalletInfo;
  import_wallet(req: ImportWalletRequest) -> WalletInfo;
  unlock(req: UnlockRequest) -> WalletInfo;
  lock() -> ();
  reveal_phrase(req: PassphraseRequest) -> Vec<String>;
  mark_backed_up() -> ();
  set_passphrase(req: SetPassphraseRequest) -> WalletInfo;
  accounts() -> Vec<ni_core::accounts::Account>;
  add_account(req: AddAccountRequest) -> ni_core::accounts::Account;
  switch_account(req: AccountRequest) -> WalletInfo;
  rename_account(req: RenameAccountRequest) -> ();
  receive_address(req: ReceiveRequest) -> String;
  coins() -> Vec<Coin>;
  update_coin(req: UpdateCoinRequest) -> Coin;
  inscriptions() -> Vec<HeldInscription>;
  tokens() -> TokenHoldings;
  rune_info(req: RuneRequest) -> RuneDetail;
  ltc20_token(req: TickRequest) -> Option<Ltc20Token>;
  ltc20_wallet() -> Ltc20Wallet;
  faucet() -> Drip;

  app_allow(req: AppAllowRequest) -> ();
  app_connect(req: AppRequest) -> ni_core::asks::Holdings;
  app_coins(req: AppCoinsRequest) -> ni_core::asks::Purse;
  app_ready(req: AppCoinsRequest) -> ni_core::plan::Plan;
  app_seller(req: AppSellerRequest) -> ni_core::asks::Seller;
  app_look(req: AppLookRequest) -> ni_core::asks::Look;
  app_cancel(req: AppIdRequest) -> ();
  app_sign(req: AppSignRequest) -> AppSigned;
  app_release(req: AppReleaseRequest) -> AppReleased;
  app_withdraw(req: AppWithdrawRequest) -> AppWithdrawn;
  app_inscribe_transfer(req: AppInscribeTransferRequest) -> ni_core::plan::Plan;
  plan_market_home(req: MarketHomeRequest) -> Plan;

  names() -> Vec<Name>;
  lookup_name(req: NameRequest) -> NameLookup;
  name_history(req: NameRequest) -> Vec<NameEvent>;

  sites() -> Vec<Site>;
  site(req: SiteRequest) -> Site;
  site_files(req: SiteRequest) -> Vec<SiteFile>;
  read_file(req: ReadFileRequest) -> FileContent;
  write_file(req: WriteFileRequest) -> SiteFile;
  rename_file(req: RenameFileRequest) -> ();
  delete_file(req: DeleteFileRequest) -> ();
  discard_changes(req: SiteRequest) -> ();
  versions(req: SiteRequest) -> Vec<SiteVersion>;
  templates() -> Vec<Template>;
  template_files(req: TemplateRequest) -> Vec<FileContent>;
  create_site(req: NewSiteRequest) -> Site;
  rings() -> Vec<Ring>;

  plan_name_claim(req: ClaimRequest) -> Plan;
  plan_names_claim(req: ClaimManyRequest) -> Plan;
  plan_name_set(req: NameSetRequest) -> Plan;
  plan_name_transfer(req: TransferRequest) -> Plan;
  plan_publish(req: PublishRequest) -> Plan;
  plan_restore(req: RestoreRequest) -> Plan;
  plan_ring_create(req: RingCreateRequest) -> Plan;
  plan_ring_update(req: RingUpdateRequest) -> Plan;
  plan_inscribe(req: InscribeRequest) -> Plan;
  plan_send(req: SendRequest) -> Plan;
  plan_inscription_send(req: InscriptionSendRequest) -> Plan;
  plan_split(req: SplitRequest) -> Plan;
  plan_sign_message(req: MessageSignRequest) -> Plan;
  plan_recover(req: RecoverRequest) -> Plan;
  plan_sign(req: SignRequest) -> Plan;
  plan_guestbook_rules(req: GuestbookRulesRequest) -> Plan;
  plan_rune_mint(req: RuneMintRequest) -> Plan;
  plan_rune_send(req: RuneSendRequest) -> Plan;
  plan_rune_send_batch(req: RuneSendBatchRequest) -> Plan;
  plan_rune_etch(req: RuneEtchRequest) -> Plan;
  plan_ltc20(req: Ltc20Request) -> Plan;
  plan_ltc20_send(req: Ltc20SendRequest) -> Plan;
  plan_ltc20_transfer_batch(req: Ltc20BatchRequest) -> Plan;
  confirm(req: PlanIdRequest) -> Operation;
  discard_plan(req: PlanIdRequest) -> ();

  operations(req: LimitRequest) -> Vec<Operation>;
  operation(req: IdRequest) -> OperationDetail;
  resume_operation(req: IdRequest) -> Operation;

  agents() -> Vec<Agent>;
  allowances() -> Vec<Allowance>;
  set_allowance(req: AllowanceUpdate) -> Allowance;
  requests() -> Vec<AgentRequest>;
  approve_request(req: IdRequest) -> Operation;
  decline_request(req: DeclineRequest) -> ();
  redo_request(req: IdRequest) -> AgentRequest;
  audit(req: AuditRequest) -> Vec<AuditEntry>;
  revoke_agent(req: IdRequest) -> ();
  agent_setup() -> AgentSetup;

  resolve(req: ResolveRequest) -> Target;
  fetch(req: LocationRequest) -> PageFile;
  stop() -> ();
  feed(req: FeedRequest) -> Vec<FeedEntry>;
  files(req: FilesRequest) -> FilePage;
  network_names(req: NamesRequest) -> NamePage;
  network_tokens(req: TokensRequest) -> TokenPage;
  file_types(req: ChainRequest) -> Vec<FileShelf>;
  file_info(req: IdRequest) -> Option<FileInfo>;
  file_after(req: TimeRequest) -> Option<String>;
  old_web_asks(req: OnRequest) -> ();
  webrings() -> Vec<Webring>;
  random(req: RandomRequest) -> Option<String>;
  search_network(req: NetworkSearchRequest) -> Vec<NetworkHit>;
  guestbook(req: GuestbookRequest) -> Guestbook;
  share_link(req: NameRequest) -> Option<String>;
  bookmarks() -> Vec<Bookmark>;
  add_bookmark(req: BookmarkRequest) -> Bookmark;
  update_bookmark(req: BookmarkUpdateRequest) -> Bookmark;
  remove_bookmark(req: IdRequest) -> ();
  contacts() -> Vec<Contact>;
  add_contact(req: ContactRequest) -> Contact;
  update_contact(req: ContactUpdateRequest) -> Contact;
  remove_contact(req: IdRequest) -> ();
  history(req: LimitRequest) -> Vec<Visit>;
  record_visit(req: VisitRequest) -> ();
  clear_history() -> ();
  set_plan_tip(req: PlanTipRequest) -> ();

  settings() -> Settings;
  update_settings(req: SettingsUpdate) -> Settings;
  check_endpoint(req: CheckEndpointRequest) -> EndpointStatus;
}

/// Backend methods the interface doesn't call yet. Each comes off this list once ui/src/backend/types.ts, invoke.ts and
/// the mock have it (lib.rs's test says so).
#[cfg(test)]
pub const NOT_IN_UI_YET: &[&str] = &[];

/// A folder for a new site, from the system's folder dialog (null when the person cancels). Debug builds take
/// NI_E2E_FOLDER instead when it is set: WebDriver can't drive the system's dialog (apps/desktop/e2e).
#[tauri::command]
async fn pick_folder(
  app: AppHandle,
  desktop: State<'_, Arc<Desktop>>,
) -> Result<Option<PickedFolder>, AppError> {
  #[cfg(debug_assertions)]
  if let Some(path) = std::env::var_os("NI_E2E_FOLDER") {
    return desktop
      .inspect_folder(std::path::Path::new(&path))
      .map(Some);
  }
  let (picked, chosen) = tokio::sync::oneshot::channel();
  app
    .dialog()
    .file()
    .set_title("Open a folder as a site")
    .pick_folder(move |folder| {
      let _ = picked.send(folder);
    });
  let Some(folder) = chosen.await.ok().flatten() else {
    return Ok(None);
  };
  let path = folder
    .into_path()
    .map_err(|err| AppError::invalid(err.to_string()))?;
  desktop.inspect_folder(&path).map(Some)
}

/// The system's menu bar, as the interface's own menus have it (menu.rs). False where the window keeps its own bar:
/// the interface then draws its menus itself.
#[tauri::command]
fn set_menu(app: AppHandle, menus: Vec<crate::menu::MenuSpec>) -> Result<bool, AppError> {
  crate::menu::set(&app, &menus).map_err(|err| AppError::invalid(err.to_string()))
}

/// One of the app's own screens in a window of its own (lib.rs, open_tool). Async: a window made from a command that
/// holds the main thread never appears on Windows.
#[tauri::command]
async fn open_window(app: AppHandle, path: String) -> Result<(), AppError> {
  crate::open_tool(&app, &path).map_err(AppError::invalid)
}

/// The person did something in the window (the interface tells at most once a minute): the lock after idle time starts
/// over.
#[tauri::command]
fn touch(desktop: State<'_, Arc<Desktop>>) {
  desktop.touch();
}

/// Every command, as build.rs lists them for the app's permission set (capabilities/main.json).
#[cfg(test)]
pub fn all() -> Vec<&'static str> {
  let mut all = BACKEND.to_vec();
  all.extend(["pick_folder", "touch", "set_menu", "open_window"]);
  all
}
