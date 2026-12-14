// crash-ui — loading ahead: the place you are likely to go next (a ring's next and previous sites, the tile or
// folder under the pointer) is resolved and its page's files fetched before you ask, into the same caches the page
// reads (react-query, by place and by inscription id), so going there shows it at once. Underneath, the Rust side
// keeps every file it fetched on this computer's disk (ni-core, browse.rs), on every OS alike: nothing here is the
// platform's. A file is fetched once however many sites share it, and nothing is said when a place doesn't answer.

import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Backend, Target } from '@ni/backend/types';
import { useBackend } from '@ni/app/backend';
import { browseTo } from '@ni/app/browse';
import { aboutTarget, qk } from '@ni/app/data';
import { innerPage } from '@ni/lib/location';
import { COLD } from './flags';

/** A page of more files than this isn't fetched ahead: it would crowd out what is being looked at. */
const AHEAD_FILES = 80;

/** Loads `location` ahead. Resolves to how many files it asked for (0 when there was nothing to do). */
export async function ahead(qc: QueryClient, backend: Pick<Backend, 'resolve' | 'fetch'>, location: string): Promise<number> {
  const place = innerPage(location);
  let target: Target;
  try {
    target = await qc.fetchQuery({
      queryKey: qk.target(place), queryFn: () => aboutTarget(place) ?? backend.resolve({ input: place }), staleTime: 5_000, retry: false,
    });
  } catch {
    return 0;
  }
  const ids = [...new Set(Object.values(target.tree ?? {}))];
  if (ids.length === 0 || ids.length > AHEAD_FILES) return 0;
  await Promise.all(ids.map((id) => qc.prefetchQuery({
    queryKey: qk.pageFile(id), queryFn: () => backend.fetch({ location: id }), staleTime: Number.POSITIVE_INFINITY, retry: false,
  })));
  return ids.length;
}

/**
 * Where a step that leads somewhere else ends (a ring's next or previous site), loaded: the site's own name, to go to
 * once its page is ready, so the window changes from one page straight to the next. `location` itself when the step
 * doesn't say whose site it is, or doesn't answer: going there shows what happened.
 */
export async function arrive(qc: QueryClient, backend: Pick<Backend, 'resolve' | 'fetch'>, location: string): Promise<string> {
  const place = innerPage(location);
  try {
    const target = await qc.fetchQuery({
      queryKey: qk.target(place), queryFn: () => aboutTarget(place) ?? backend.resolve({ input: place }), staleTime: 5_000, retry: false,
    });
    if (!target.name) return location;
    await ahead(qc, backend, target.name);
    return target.name;
  } catch {
    return location;
  }
}

/** `ahead` for the app's backend. It does nothing for someone who asked their system to save data, or when measuring cold. */
export function useAhead(): (location: string) => void {
  const backend = useBackend();
  const qc = useQueryClient();
  return useCallback((location: string) => {
    if (COLD || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    void ahead(qc, backend, location);
  }, [backend, qc]);
}

/** Goes where a step leads once its page is loaded (arrive): no blank moment between two pages. */
export function useStep(): (location: string) => void {
  const backend = useBackend();
  const qc = useQueryClient();
  return useCallback((location: string) => {
    void arrive(qc, backend, location).then((to) => browseTo(to));
  }, [backend, qc]);
}
