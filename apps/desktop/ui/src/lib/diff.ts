// ni-desktop-ui — comparing two versions of a site: which files changed (by inscription id), and a line diff of a
// text file. From packages/builder/src/diff.js.

export interface TreeDiff {
  added: string[];
  removed: string[];
  changed: string[];
  same: string[];
}

/**
 * Files added, removed and changed between two trees (path → inscription id). A file kept from one version to the
 * next keeps its id, so a different id means different bytes, or the same bytes inscribed again.
 */
export function diffTrees(from: Record<string, string> = {}, to: Record<string, string> = {}): TreeDiff {
  const out: TreeDiff = { added: [], removed: [], changed: [], same: [] };
  for (const path of [...new Set([...Object.keys(from), ...Object.keys(to)])].sort()) {
    if (!Object.hasOwn(from, path)) out.added.push(path);
    else if (!Object.hasOwn(to, path)) out.removed.push(path);
    else out[from[path] === to[path] ? 'same' : 'changed'].push(path);
  }
  return out;
}

export type DiffOp = ' ' | '-' | '+';
export interface DiffLine {
  op: DiffOp;
  text: string;
  /** Line numbers in the old and new text (null where the line isn't there). */
  a: number | null;
  b: number | null;
}
export type FoldedLine = DiffLine | { op: '…'; skipped: number };

const MAX_CELLS = 4_000_000;

/**
 * A line diff: the longest common subsequence after the common start and end are taken off. Past MAX_CELLS (about
 * 2,000 × 2,000 changed lines) the middle is shown as removed, then added.
 */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = String(a).split('\n');
  const y = String(b).split('\n');
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let endX = x.length;
  let endY = y.length;
  while (endX > start && endY > start && x[endX - 1] === y[endY - 1]) {
    endX--;
    endY--;
  }
  const ops: { op: DiffOp; text: string }[] = x.slice(0, start).map((text) => ({ op: ' ', text }));
  const mx = x.slice(start, endX);
  const my = y.slice(start, endY);
  const n = mx.length;
  const m = my.length;
  if (n * m > MAX_CELLS) {
    ops.push(...mx.map((text) => ({ op: '-' as const, text })), ...my.map((text) => ({ op: '+' as const, text })));
  } else {
    const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i]![j] = mx[i] === my[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && mx[i] === my[j]) {
        ops.push({ op: ' ', text: mx[i++]! });
        j++;
      } else if (i < n && (j === m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
        ops.push({ op: '-', text: mx[i++]! }); // removals before additions, as diff -u shows them
      } else {
        ops.push({ op: '+', text: my[j++]! });
      }
    }
  }
  ops.push(...x.slice(endX).map((text) => ({ op: ' ' as const, text })));
  let la = 0;
  let lb = 0;
  return ops.map(({ op, text }) => {
    if (op === ' ') return { op, text, a: ++la, b: ++lb };
    if (op === '-') return { op, text, a: ++la, b: null };
    return { op, text, a: null, b: ++lb };
  });
}

/** A diff with long unchanged stretches folded: `context` lines kept around each change, the rest counted. */
export function foldDiff(lines: DiffLine[], context = 3): FoldedLine[] {
  const near = lines.map(() => false);
  lines.forEach((l, i) => {
    if (l.op === ' ') return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) near[k] = true;
  });
  const out: FoldedLine[] = [];
  let skipped = 0;
  lines.forEach((l, i) => {
    if (near[i]) {
      if (skipped) out.push({ op: '…', skipped });
      skipped = 0;
      out.push(l);
    } else {
      skipped++;
    }
  });
  if (skipped) out.push({ op: '…', skipped });
  return out;
}

/** "+12 −3" counts of a diff. */
export function diffStat(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.op === '+') added++;
    else if (l.op === '-') removed++;
  }
  return { added, removed };
}
