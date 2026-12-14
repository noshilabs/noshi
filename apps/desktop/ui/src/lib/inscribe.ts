// ni-desktop-ui — what the Inscribe screen works out before a plan is made: a typed text as a file, a pasted list of
// names, Dublin Core metadata, a file's size once compressed, and about what it will all cost. The plan has the exact
// numbers; these are for the screen while you type.

import type { ChainStatus, Litoshis } from '../backend/types';
import { cleanName } from './names';

export type TextFormat = 'plain' | 'json' | 'markdown';

/** A typed text as an inscription: its content type, and the file name the plan shows. */
export const TEXT_FORMATS: Record<TextFormat, { label: string; contentType: string; file: string }> = {
  plain: { label: 'Plain text', contentType: 'text/plain;charset=utf-8', file: 'text.txt' },
  json: { label: 'JSON', contentType: 'application/json', file: 'data.json' },
  markdown: { label: 'Markdown', contentType: 'text/markdown;charset=utf-8', file: 'text.md' },
};

/** Why a typed text can't be inscribed as its format: only JSON has rules. */
export function textProblem(text: string, format: TextFormat): string | null {
  if (format !== 'json' || !text.trim()) return null;
  try {
    JSON.parse(text);
    return null;
  } catch (e) {
    return `Not JSON: ${(e as Error).message}`;
  }
}

/**
 * A pasted list of names (one a line, or separated by commas or spaces): each made canonical, once, in the order
 * typed; what can't be a name is kept apart, as typed.
 */
export function parseNames(text: string): { names: string[]; bad: string[] } {
  const names: string[] = [];
  const bad: string[] = [];
  for (const word of text.split(/[\s,;]+/).filter(Boolean)) {
    const name = cleanName(word);
    if (!name) {
      if (!bad.includes(word)) bad.push(word);
    } else if (!names.includes(name)) names.push(name);
  }
  return { names, bad };
}

/** The Dublin Core fields the Inscribe screen offers, in the order it shows them. */
export const DUBLIN_CORE = ['title', 'creator', 'description', 'subject', 'type', 'relation', 'license', 'language'] as const;
export type DublinCore = Partial<Record<(typeof DUBLIN_CORE)[number], string>>;

/**
 * An inscription's metadata (CBOR, tag 5): the Dublin Core fields that were filled in, over any other fields given
 * as a JSON object. Undefined when there is nothing to inscribe; an error's words when `other` isn't a JSON object.
 */
export function metadataOf(fields: DublinCore, other: string): { metadata?: Record<string, unknown>; error?: string } {
  let extra: Record<string, unknown> = {};
  if (other.trim()) {
    try {
      const parsed: unknown = JSON.parse(other);
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'A JSON object, like {"edition": 3}.' };
      extra = parsed as Record<string, unknown>;
    } catch (e) {
      return { error: `Not JSON: ${(e as Error).message}` };
    }
  }
  const filled = Object.fromEntries(DUBLIN_CORE.flatMap((key) => (fields[key]?.trim() ? [[key, fields[key]!.trim()]] : [])));
  const metadata = { ...extra, ...filled };
  return Object.keys(metadata).length ? { metadata } : {};
}

/**
 * A file's size gzipped, where the browser can compress (CompressionStream); null where it can't. Brotli, which the
 * wallet uses by default, is usually a little smaller still.
 */
export async function gzipSize(bytes: Uint8Array): Promise<number | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const packed = new Blob([bytes as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'));
    return (await new Response(packed).arrayBuffer()).byteLength;
  } catch {
    return null;
  }
}

export interface InscribeEstimate {
  network: Litoshis;
  postage: Litoshis;
  total: Litoshis;
}

/**
 * About what a batch costs before it is planned: the network fee at the normal speed for a commit and a reveal that
 * carries `bytes`, and the postage of each output. Nothing else: inscribing is free.
 */
export function inscribeEstimate(
  status: ChainStatus,
  batch: { bytes: number; inscriptions: number; outputs: number; postage: Litoshis },
): InscribeEstimate {
  const vbytes = 154 + 110 + 43 * batch.outputs + 30 * batch.inscriptions + Math.ceil(batch.bytes / 4);
  const network = Math.ceil(vbytes * status.fees.normal);
  const postage = batch.postage * batch.outputs;
  return { network, postage, total: network + postage };
}
