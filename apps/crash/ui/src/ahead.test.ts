import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { Backend, PageFile, Target } from '@ni/backend/types';

// the app's data layer reads the address bar as it loads: these tests run without a browser
vi.stubGlobal('location', { hash: '', search: '', pathname: '/' });
vi.stubGlobal('addEventListener', () => {});
const { qk } = await import('@ni/app/data');
const { ahead, arrive } = await import('./ahead');

const ID = (n: number) => `${String(n).padStart(64, 'a')}i0`;

function fake(tree: Record<string, string> | null) {
  const asked = { resolve: [] as string[], fetch: [] as string[] };
  const backend = {
    resolve: async ({ input }: { input: string }) => {
      asked.resolve.push(input);
      if (tree === null) throw new Error('unreachable');
      return { kind: 'site', location: input, tree } as unknown as Target;
    },
    fetch: async ({ location }: { location: string }) => {
      asked.fetch.push(location);
      return { id: location, base64: '', contentType: 'text/html' } as unknown as PageFile;
    },
  } as unknown as Backend;
  return { backend, asked };
}

describe('loading a place ahead of going there', () => {
  it('resolves the place and fetches every file of its page, into the caches the page itself reads', async () => {
    const qc = new QueryClient();
    const { backend, asked } = fake({ 'index.html': ID(1), 'noshi-gpu.js': ID(2) });
    expect(await ahead(qc, backend, 'scry.ltc')).toBe(2);
    expect(asked.resolve).toEqual(['scry.ltc']);
    expect(asked.fetch.sort()).toEqual([ID(1), ID(2)]);
    expect(qc.getQueryData(qk.target('scry.ltc'))).toMatchObject({ kind: 'site' });
    expect(qc.getQueryData(qk.pageFile(ID(1)))).toMatchObject({ id: ID(1) });
  });

  it('fetches a file once, however often it is asked ahead, and files two sites share once', async () => {
    const qc = new QueryClient();
    const { backend, asked } = fake({ 'index.html': ID(1), 'noshi-gpu.js': ID(2) });
    await ahead(qc, backend, 'scry.ltc');
    await ahead(qc, backend, 'scry.ltc');
    await ahead(qc, backend, 'ward.ltc');
    expect(asked.fetch.length).toBe(2);
  });

  it('is quiet about a place that does not answer, and leaves nothing behind', async () => {
    const qc = new QueryClient();
    const { backend, asked } = fake(null);
    expect(await ahead(qc, backend, 'gone.ltc')).toBe(0);
    expect(asked.fetch).toEqual([]);
    expect(qc.getQueryData(qk.target('gone.ltc'))).toBeUndefined();
  });

  it('does not fetch a page of very many files, nor one with none', async () => {
    const qc = new QueryClient();
    const many = Object.fromEntries(Array.from({ length: 81 }, (_, i) => [`f${i}`, ID(i)]));
    expect(await ahead(qc, fake(many).backend, 'big.ltc')).toBe(0);
    expect(await ahead(qc, fake({}).backend, 'empty.ltc')).toBe(0);
  });

  it('a ring\'s step arrives at the site\'s own name, with its page loaded', async () => {
    const qc = new QueryClient();
    const asked: string[] = [];
    const backend = {
      resolve: async ({ input }: { input: string }) => {
        asked.push(input);
        return { kind: 'site', location: input, name: 'scry.ltc', tree: { 'index.html': ID(1) } } as unknown as Target;
      },
      fetch: async ({ location }: { location: string }) => ({ id: location, base64: '', contentType: 'text/html' }) as unknown as PageFile,
    } as unknown as Backend;
    expect(await arrive(qc, backend, '/ni/ring/r/next?from=sigil.ltc')).toBe('scry.ltc');
    expect(asked).toEqual(['/ni/ring/r/next?from=sigil.ltc', 'scry.ltc']);
    expect(qc.getQueryData(qk.target('scry.ltc'))).toMatchObject({ name: 'scry.ltc' });
    expect(qc.getQueryData(qk.pageFile(ID(1)))).toMatchObject({ id: ID(1) });
    // a step that doesn't answer, or names no site, is gone to as it is
    expect(await arrive(qc, fake(null).backend, '/ni/ring/r/next?from=x.ltc')).toBe('/ni/ring/r/next?from=x.ltc');
    expect(await arrive(qc, fake({ 'index.html': ID(2) }).backend, 'f'.repeat(64) + 'i0')).toBe('f'.repeat(64) + 'i0');
  });
});
