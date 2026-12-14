// ni-builder — comparing two versions: which files changed (by inscription id), and a line diff of a text file.

/**
 * Files added, removed and changed between two trees (path → absolute inscription id). A file kept from one version
 * to the next keeps its id, so a different id means different bytes, or the same bytes inscribed again.
 * @param {Object<string,string>} from the older tree
 * @param {Object<string,string>} to the newer tree
 * @returns {{ added: string[], removed: string[], changed: string[], same: string[] }} paths, sorted
 */
export function diffTrees(from = {}, to = {}) {
  const out = { added: [], removed: [], changed: [], same: [] };
  for (const path of [...new Set([...Object.keys(from), ...Object.keys(to)])].sort()) {
    if (!Object.hasOwn(from, path)) out.added.push(path);
    else if (!Object.hasOwn(to, path)) out.removed.push(path);
    else out[from[path] === to[path] ? 'same' : 'changed'].push(path);
  }
  return out;
}

const MAX_CELLS = 4_000_000;

/**
 * A line diff: the longest common subsequence after the common start and end are taken off. Past MAX_CELLS
 * (about 2,000 × 2,000 changed lines) the middle is shown as removed, then added.
 * @param {string} a the older text
 * @param {string} b the newer text
 * @returns {{ op: ' '|'-'|'+', text: string }[]}
 */
export function diffLines(a, b) {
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
  const head = x.slice(0, start).map((text) => ({ op: ' ', text }));
  const tail = x.slice(endX).map((text) => ({ op: ' ', text }));
  const mx = x.slice(start, endX);
  const my = y.slice(start, endY);
  const n = mx.length;
  const m = my.length;
  if (n * m > MAX_CELLS) {
    return [...head, ...mx.map((text) => ({ op: '-', text })), ...my.map((text) => ({ op: '+', text })), ...tail];
  }
  // lcs[i][j]: the LCS length of mx[i…] and my[j…], one row at a time
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = mx[i] === my[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const mid = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && mx[i] === my[j]) {
      mid.push({ op: ' ', text: mx[i++] });
      j++;
    } else if (i < n && (j === m || lcs[i + 1][j] >= lcs[i][j + 1])) {
      mid.push({ op: '-', text: mx[i++] }); // removals before additions, as diff -u shows them
    } else {
      mid.push({ op: '+', text: my[j++] });
    }
  }
  return [...head, ...mid, ...tail];
}

/**
 * A diff with long unchanged stretches folded: `context` lines kept around each change, the rest counted.
 * @param {{ op: string, text: string }[]} lines from diffLines
 * @param {number} [context]
 * @returns {({ op: string, text: string }|{ op: '…', skipped: number })[]}
 */
export function foldDiff(lines, context = 3) {
  const near = lines.map(() => false);
  lines.forEach((l, i) => {
    if (l.op === ' ') return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) near[k] = true;
  });
  const out = [];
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
