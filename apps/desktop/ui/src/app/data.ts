// ni-desktop-ui — every read of the backend, as TanStack Query hooks with one set of keys, and the live updates:
// the backend's events (operations moving, new blocks, agent requests) mark what they touch as stale.

import { type QueryClient, useInfiniteQuery, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import type { BackendEvent, FileContent, PageFile, Site, SiteId, Target } from '../backend/types';
import { innerPage, parseLocation } from '../lib/location';
import { fromBase64, type PreviewFiles } from '../lib/preview';
import { useBackend } from './backend';
import { useRoute } from './router';

export const qk = {
  status: ['status'] as const,
  wallet: ['wallet'] as const,
  coins: ['coins'] as const,
  inscriptions: ['inscriptions'] as const,
  tokens: ['tokens'] as const,
  /** the wallet's LTC-20 at its inscription address, and the transfers waiting for their second step */
  ltc20: ['ltc20'] as const,
  names: ['names'] as const,
  lookup: (name: string) => ['lookup', name] as const,
  nameHistory: (name: string) => ['name-history', name] as const,
  sites: ['sites'] as const,
  site: (id: SiteId) => ['sites', id] as const,
  siteFiles: (id: SiteId) => ['sites', id, 'files'] as const,
  versions: (id: SiteId) => ['sites', id, 'versions'] as const,
  /** File contents live outside 'sites', so a site event doesn't reload what the editor holds. */
  file: (id: SiteId, path: string, version?: number) => ['file', id, path, version ?? 'draft'] as const,
  templates: ['templates'] as const,
  rings: ['rings'] as const,
  operations: ['operations'] as const,
  operation: (id: string) => ['operations', id] as const,
  agents: ['agents'] as const,
  allowances: ['allowances'] as const,
  requests: ['requests'] as const,
  audit: ['audit'] as const,
  agentSetup: ['agent-setup'] as const,
  settings: ['settings'] as const,
  search: (q: string) => ['search', q] as const,
  // browsing: what a location is changes with blocks and publishes; a file, by its id, never does
  target: (location: string) => ['browse', 'target', location] as const,
  pageFile: (id: string) => ['page-file', id] as const,
  feed: (only?: string) => ['browse', 'feed', only ?? 'everything'] as const,
  webrings: ['browse', 'webrings'] as const,
  guestbook: (name: string) => ['browse', 'guestbook', name] as const,
  networkSearch: (q: string) => ['browse', 'search', q] as const,
  shareLink: (name: string) => ['share-link', name] as const,
  bookmarks: ['bookmarks'] as const,
  /** the address book, one per network: keyed by it, so a switch never shows the other network's addresses */
  contacts: ['contacts'] as const,
  visits: ['visits'] as const,
  network: ['network'] as const,
};

export function useStatus() {
  const b = useBackend();
  return useQuery({ queryKey: qk.status, queryFn: () => b.status(), refetchInterval: 30_000 });
}

export function useWallet() {
  const b = useBackend();
  return useQuery({ queryKey: qk.wallet, queryFn: () => b.wallet() });
}

export function useCoins() {
  const b = useBackend();
  return useQuery({ queryKey: qk.coins, queryFn: () => b.coins() });
}

export function useInscriptions() {
  const b = useBackend();
  return useQuery({ queryKey: qk.inscriptions, queryFn: () => b.inscriptions() });
}

/** The wallet's runes and LTC-20 tokens: looked up at the mirror, a minute fresh. */
export function useTokens() {
  const b = useBackend();
  return useQuery({ queryKey: qk.tokens, queryFn: () => b.tokens(), staleTime: 60_000 });
}

/** The wallet's LTC-20 at its inscription address, with the transfers waiting to be sent. */
export function useLtc20Wallet(enabled = true) {
  const b = useBackend();
  return useQuery({ queryKey: qk.ltc20, queryFn: () => b.ltc20Wallet(), staleTime: 30_000, enabled });
}

export function useNames() {
  const b = useBackend();
  return useQuery({ queryKey: qk.names, queryFn: () => b.names() });
}

export function useLookup(name: string | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.lookup(name ?? ''), queryFn: () => b.lookupName({ name: name! }), enabled: !!name, staleTime: 5_000 });
}

/** Several names looked up at once (a pasted list), each as `useLookup` would. */
export function useLookups(names: string[]) {
  const b = useBackend();
  return useQueries({
    queries: names.map((name) => ({ queryKey: qk.lookup(name), queryFn: () => b.lookupName({ name }), staleTime: 5_000 })),
  });
}

export function useNameHistory(name: string | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.nameHistory(name ?? ''), queryFn: () => b.nameHistory({ name: name! }), enabled: !!name });
}

export function useSites() {
  const b = useBackend();
  return useQuery({ queryKey: qk.sites, queryFn: () => b.sites() });
}

export function useSite(id: SiteId | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.site(id ?? ''), queryFn: () => b.site({ id: id! }), enabled: !!id });
}

export function useSiteFiles(id: SiteId | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.siteFiles(id ?? ''), queryFn: () => b.siteFiles({ id: id! }), enabled: !!id });
}

export function useVersions(id: SiteId | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.versions(id ?? ''), queryFn: () => b.versions({ id: id! }), enabled: !!id });
}

export function useFile(id: SiteId | null, path: string | null, version?: number) {
  const b = useBackend();
  return useQuery({
    queryKey: qk.file(id ?? '', path ?? '', version),
    queryFn: () => b.readFile({ id: id!, path: path!, ...(version !== undefined ? { version } : {}) }),
    enabled: !!id && !!path,
    staleTime: version !== undefined ? Number.POSITIVE_INFINITY : 0,
  });
}

export function useTemplates() {
  const b = useBackend();
  return useQuery({ queryKey: qk.templates, queryFn: () => b.templates(), staleTime: Number.POSITIVE_INFINITY });
}

/** A template's files, ready for a picture of it (New Site). */
export function useTemplateFiles(id: string | null): PreviewFiles | null {
  const b = useBackend();
  const q = useQuery({ queryKey: ['template-files', id ?? ''], queryFn: () => b.templateFiles({ id: id! }), enabled: !!id, staleTime: Number.POSITIVE_INFINITY });
  return useMemo(() => (q.data ? Object.fromEntries(q.data.map((f) => [f.path, { body: fromBase64(f.base64), contentType: f.contentType }])) : null), [q.data]);
}

export function useRings() {
  const b = useBackend();
  return useQuery({ queryKey: qk.rings, queryFn: () => b.rings() });
}

export function useOperations() {
  const b = useBackend();
  return useQuery({ queryKey: qk.operations, queryFn: () => b.operations({}) });
}

export function useOperation(id: string | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.operation(id ?? ''), queryFn: () => b.operation({ id: id! }), enabled: !!id });
}

/** `poll`: asks again every few seconds (Setup waits for an agent to connect, which no event tells). */
export function useAgents({ poll = false }: { poll?: boolean } = {}) {
  const b = useBackend();
  return useQuery({ queryKey: qk.agents, queryFn: () => b.agents(), refetchInterval: poll ? 2_000 : false });
}

export function useAllowances() {
  const b = useBackend();
  return useQuery({ queryKey: qk.allowances, queryFn: () => b.allowances() });
}

export function useRequests() {
  const b = useBackend();
  return useQuery({ queryKey: qk.requests, queryFn: () => b.requests() });
}

export function useAudit() {
  const b = useBackend();
  return useQuery({ queryKey: qk.audit, queryFn: () => b.audit({}) });
}

export function useAgentSetup() {
  const b = useBackend();
  return useQuery({ queryKey: qk.agentSetup, queryFn: () => b.agentSetup() });
}

export function useSettings() {
  const b = useBackend();
  return useQuery({ queryKey: qk.settings, queryFn: () => b.settings(), staleTime: Number.POSITIVE_INFINITY });
}

// ---------------------------------------------------------------- browsing

/** The browser's own pages, by their about: name. */
export const ABOUT_PAGES: Record<string, string> = {
  home: 'Start Page', new: "What's New!", cool: "What's Cool!", rings: 'Webrings', files: 'Files', network: 'Litecoin, live',
  history: 'History', bookmarks: 'Bookmarks', help: 'Help', market: 'Market',
};

/** An about: page is the browser's own: it needs no lookup, so it opens even when the core can't resolve. */
export function aboutTarget(location: string): Target | null {
  const p = parseLocation(location);
  if (p.kind !== 'about') return null;
  return {
    kind: 'about', location: `about:${p.page}`, title: ABOUT_PAGES[p.page] ?? `about:${p.page}`, query: p.page, ids: {},
    yours: false, editable: false, claimable: false, behind: 0, height: 0,
  };
}

/** What a location is: a site's page, a free name, a webring… (Backend.resolve). view-source: and guestbook: are its page's. */
export function useTarget(location: string | null) {
  const b = useBackend();
  const l = location ? innerPage(location) : null;
  return useQuery({
    queryKey: qk.target(l ?? ''),
    queryFn: () => aboutTarget(l!) ?? b.resolve({ input: l! }),
    enabled: !!l, staleTime: 5_000, retry: false,
  });
}

/** One file as the browser fetched it: where it came from and when (Page Info's FROM). */
export function usePageFile(id: string | null | undefined) {
  const b = useBackend();
  return useQuery({ queryKey: qk.pageFile(id ?? ''), queryFn: () => b.fetch({ location: id! }), enabled: !!id, staleTime: Number.POSITIVE_INFINITY });
}

/**
 * Every file of a version, by inscription id, for the frame: null until all of them are in; how many are in so far,
 * for the status bar; and where the page came from (your node, the mirror, or this computer's copy).
 */
export function usePageFiles(tree: Record<string, string> | undefined): {
  files: PreviewFiles | null; error: unknown; loaded: number; total: number; from: PageFile['from'] | null; fetchedAt: string | null;
} {
  const b = useBackend();
  const entries = Object.entries(tree ?? {});
  const result = useQueries({
    queries: entries.map(([, id]) => ({ queryKey: qk.pageFile(id), queryFn: () => b.fetch({ location: id }), staleTime: Number.POSITIVE_INFINITY, retry: 1 })),
    combine: (results) => ({
      data: results.length > 0 && results.every((r) => r.data) ? results.map((r) => r.data!) : null,
      error: results.find((r) => r.error)?.error ?? null,
      loaded: results.filter((r) => r.data).length,
      // the oldest copy decides: one file from this computer's cache makes the page a copy
      from: results.some((r) => r.data?.from === 'cache') ? 'cache' as const : results.find((r) => r.data)?.data?.from ?? null,
      fetchedAt: results.map((r) => r.data?.fetchedAt).filter((x): x is string => !!x).sort()[0] ?? null,
    }),
  });
  const files = useMemo<PreviewFiles | null>(() => {
    if (!result.data) return null;
    const out: PreviewFiles = {};
    result.data.forEach((f, i) => {
      out[entries[i]![0]] = { body: fromBase64(f.base64), contentType: f.contentType };
    });
    return out;
    // the files are the same as long as the ids are
    // oxlint-disable-next-line react/exhaustive-deps
  }, [result.data]);
  return { files, error: result.error, loaded: result.loaded, total: entries.length, from: result.from, fetchedAt: result.fetchedAt };
}

export function useFeed(only?: 'following' | 'rings', limit = 40) {
  const b = useBackend();
  return useQuery({ queryKey: [...qk.feed(only), limit], queryFn: () => b.feed({ limit, ...(only ? { only } : {}) }) });
}

export function useWebrings() {
  const b = useBackend();
  return useQuery({ queryKey: qk.webrings, queryFn: () => b.webrings() });
}

/** A site's guestbook, its first page: the rules, the counts and the newest entries (`name`: a name or a root). */
export function useGuestbook(name: string | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.guestbook(name ?? ''), queryFn: () => b.guestbook({ name: name! }), enabled: !!name, retry: false });
}

/** Every page of a site's guestbook asked for so far, newest first: More asks for the next. */
export function useGuestbookPages(name: string | null, limit = 20) {
  const b = useBackend();
  return useInfiniteQuery({
    queryKey: [...qk.guestbook(name ?? ''), 'pages', limit],
    queryFn: ({ pageParam }) => b.guestbook({ name: name!, limit, ...(pageParam ? { before: pageParam } : {}) }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.more ? last.entries.at(-1)?.id ?? null : null),
    enabled: !!name,
    retry: false,
  });
}

export function useNetworkSearch(query: string | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.networkSearch(query ?? ''), queryFn: () => b.searchNetwork({ query: query!, limit: 40 }), enabled: !!query });
}

export function useShareLink(name: string | null) {
  const b = useBackend();
  return useQuery({ queryKey: qk.shareLink(name ?? ''), queryFn: () => b.shareLink({ name: name! }), enabled: !!name });
}

export function useVisits(limit = 10) {
  const b = useBackend();
  return useQuery({ queryKey: [...qk.visits, limit], queryFn: () => b.history({ limit }) });
}

export function useBookmarks() {
  const b = useBackend();
  return useQuery({ queryKey: qk.bookmarks, queryFn: () => b.bookmarks() });
}

/** The address book of the network on screen (Backend.contacts). */
export function useContacts() {
  const b = useBackend();
  const network = useStatus().data?.network;
  return useQuery({ queryKey: [...qk.contacts, network], queryFn: () => b.contacts(), enabled: !!network });
}

/**
 * "Litecoin, live" (Backend.network). Asked once a minute while it is shown; in between the core's `network` events
 * bring each change. `live` false reads it once, for the start page's counts.
 */
export function useNetwork({ live = true }: { live?: boolean } = {}) {
  const b = useBackend();
  return useQuery({ queryKey: qk.network, queryFn: () => b.network(), refetchInterval: live ? 60_000 : false, staleTime: live ? 5_000 : 60_000, retry: 1 });
}

/** What each backend event makes stale. */
export function invalidateFor(qc: QueryClient, e: BackendEvent): void {
  const stale = (...keys: readonly (readonly unknown[])[]) => {
    for (const queryKey of keys) void qc.invalidateQueries({ queryKey });
  };
  switch (e.type) {
    case 'operation':
      stale(qk.operations, qk.status, qk.wallet, qk.coins, qk.inscriptions, qk.tokens, qk.ltc20, qk.names, qk.sites, qk.requests, ['name-history'], ['lookup'], ['browse']);
      break;
    case 'block':
      stale(qk.status, qk.wallet, qk.coins, qk.inscriptions, qk.tokens, qk.ltc20, qk.names, qk.operations, qk.sites, qk.rings, ['name-history'], ['lookup'], ['browse']);
      break;
    case 'request':
      stale(qk.requests, qk.audit, qk.allowances, qk.operations);
      break;
    case 'wallet':
      stale(qk.wallet, qk.coins, qk.inscriptions, qk.tokens, qk.ltc20);
      break;
    case 'sites':
      stale(qk.sites, ['browse', 'target']);
      break;
    case 'settings':
      qc.setQueryData(qk.settings, e.settings);
      break;
    case 'network':
      qc.setQueryData(qk.network, e.network);
      break;
  }
}

/** Keeps the cache in step with the backend's events. */
export function useLiveUpdates(): void {
  const b = useBackend();
  const qc = useQueryClient();
  useEffect(() => b.subscribe((e) => invalidateFor(qc, e)), [b, qc]);
}

/**
 * The site the toolbar's Publish button and File → Publish act on: the site on screen, else the one changed most
 * recently that has something to publish.
 */
export function usePublishTarget(): Site | null {
  const sites = useSites().data ?? [];
  const { parts } = useRoute();
  const id = parts[0] === 'sites' && parts[1] && parts[1] !== 'new' ? parts[1] : null;
  const here = id ? sites.find((s) => s.id === id) : undefined;
  if (here) return here;
  return [...sites].filter((s) => s.changes > 0 || !s.root).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
}

/** True when a site has something to publish: changes, or no version yet. */
export const canPublish = (s: Site | null | undefined): boolean => !!s && (s.changes > 0 || !s.root);

/**
 * Every file of a site's draft, read for the preview, with `overrides` (the editor's unsaved text) on top. null until
 * all of them are in.
 */
export function useDraftFiles(id: SiteId | null, overrides?: Record<string, string>): { files: PreviewFiles | null; contents: FileContent[] | null } {
  const b = useBackend();
  const list = useSiteFiles(id).data;
  const paths = (list ?? []).filter((f) => f.state !== 'removed').map((f) => f.path);
  const contents = useQueries({
    queries: paths.map((p) => ({ queryKey: qk.file(id ?? '', p), queryFn: () => b.readFile({ id: id!, path: p }), enabled: !!id })),
    combine: (results) => (results.length > 0 && results.every((r) => r.data) ? results.map((r) => r.data!) : null),
  });
  const files = useMemo<PreviewFiles | null>(() => {
    if (!contents) return null;
    const out: PreviewFiles = {};
    const enc = new TextEncoder();
    for (const f of contents) {
      const text = overrides?.[f.path];
      out[f.path] = { body: text !== undefined ? enc.encode(text) : fromBase64(f.base64), contentType: f.contentType };
    }
    return out;
  }, [contents, overrides]);
  return { files, contents };
}
