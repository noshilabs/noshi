// crash-ui — what a small file says, in a line: a protocol's message read as what it does ("Transfer 5,300,000,000
// ILTC", in ltc-20), a text's first line, a JSON file's keys. Only what the file itself says; nothing is looked up,
// and nothing is believed beyond being shown (a message says what it wants to do; whether it counted is its
// protocol's indexer's to say, not this line's).

/** A file's line: what it says, and the protocol it is in, when it is a protocol's message. */
export interface Gist {
  line: string;
  protocol: string | null;
}

/** How long a line may be. */
const LONGEST = 140;

const cut = (text: string): string => (text.length > LONGEST ? `${text.slice(0, LONGEST - 1)}…` : text);

/** A whole number written in the message, grouped as people read it; anything else as it was written. */
function amount(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value.toLocaleString('en-US');
  if (typeof value !== 'string' || value === '') return null;
  const [whole, part] = value.split('.');
  if (!/^\d+$/.test(whole ?? '') || (part !== undefined && !/^\d+$/.test(part))) return value;
  const grouped = BigInt(whole!).toLocaleString('en-US');
  return part ? `${grouped}.${part}` : grouped;
}

const words = (op: string): string => {
  const said = op.replace(/[_-]+/g, ' ').trim();
  return said ? said[0]!.toUpperCase() + said.slice(1) : '';
};

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** A protocol's message (`{"p": …, "op": …}`), as what it does. */
export function messageGist(message: Record<string, unknown>): Gist | null {
  const protocol = text(message.p);
  const op = text(message.op);
  if (!protocol || !op) return null;
  const tick = text(message.tick)?.toUpperCase() ?? text(message.currency) ?? null;
  const parts: string[] = [words(op)];
  const amt = amount(message.amt) ?? amount(message.denomination);
  if (tick) parts.push(amt ? `${amt} ${tick}` : tick);
  else if (amt) parts.push(amt);
  const name = text(message.display_name) ?? text(message.name);
  if (name && !tick) parts.push(name);
  const max = amount(message.max);
  const lim = amount(message.lim);
  const terms = [max && `supply ${max}`, lim && `${lim} a mint`].filter(Boolean);
  const said = terms.length ? `${parts.join(' ')}, ${terms.join(', ')}` : parts.join(' ');
  return { line: cut(said), protocol };
}

/** What a small file says, from its text and type; null when there is nothing to say beyond its type. */
export function gistOf(body: string, type: string): Gist | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[') || /json/i.test(type)) {
    try {
      const value: unknown = JSON.parse(trimmed);
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const message = messageGist(value as Record<string, unknown>);
        if (message) return message;
        const keys = Object.keys(value);
        return keys.length ? { line: cut(`JSON: ${keys.slice(0, 8).join(', ')}${keys.length > 8 ? '…' : ''}`), protocol: null } : null;
      }
      if (Array.isArray(value)) return { line: `JSON: a list of ${value.length.toLocaleString('en-US')}`, protocol: null };
    } catch {
      // not JSON after all: its first line
    }
  }
  const first = trimmed.split(/\r?\n/).find((l) => l.trim())?.trim() ?? '';
  return first ? { line: cut(first.replace(/\s+/g, ' ')), protocol: null } : null;
}

/** JSON laid out to be read (two spaces in), or the text as it was when it isn't JSON. */
export function laidOut(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
}
