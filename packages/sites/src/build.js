// The router page: router/shell.html with router/router.js, and the ni-protocol modules it uses, bundled into one
// inline module script. A tiny bundler with no dependencies: each module runs in its own function scope, its
// `import { … } from '…'` lines become destructuring of other modules' exports, and barrels (`export { … } from`)
// are followed to the module that defines the name. Unused modules and top-level declarations stay out, and so do
// comments, but nothing is renamed or minified. The output is the same bytes on every call: no timestamps, no
// absolute paths, modules in import order.

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LABEL_ROOT = resolve(HERE, '../..'); // packages/, so labels read "protocol/src/ids.js"
const ENTRY = resolve(HERE, '../router/router.js');
const SHELL = resolve(HERE, '../router/shell.html');
const MARK = '<!-- ni:router -->';
// Modules the router gets in a smaller form. ni-protocol's ICANN list (10 KB) only decides what is a name, and the
// router reads nothing but `commit` children, which hold no names; any other child counts for nothing either way.
const STUBS = new Map([
  [realpathSync(resolve(HERE, '../../protocol/src/icann.js')), 'export function isIcannTld() {\n  return false;\n}\n'],
]);

const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?[ \t]*\n?/gm;
const REEXPORT_RE = /^export\s*\{([^}]*)\}\s*from\s*'([^']+)';?[ \t]*\n?/gm;
const EXPORT_LIST_RE = /^export\s*\{([^}]*)\};?[ \t]*\n?/gm;
const EXPORT_DECL_RE = /^export\s+((?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm;
const DECL_RE = /^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/;
const CONTINUES_RE = /^(?:\s|[)}\]]|$)/;

// "a, b as c" → [['a', 'a'], ['b', 'c']]
function names(list) {
  return list.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    const [name, as = name] = s.split(/\s+as\s+/);
    return [name, as];
  });
}

function locate(spec, from) {
  const file = spec.startsWith('.') ? resolve(dirname(from), spec) : fileURLToPath(import.meta.resolve(spec));
  return realpathSync(file);
}

// Comments on lines of their own go (the source has them); ones after code stay
function stripComments(code) {
  return code.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*\n/gm, '').replace(/^[ \t]*\/\/.*\n/gm, '')
    .replace(/\n{3,}/g, '\n\n').trim();
}

const mentions = (text, name) => new RegExp(`(?<![\\w$])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text);

// A module's code with only the top-level declarations that `roots` reach. A declaration starts at column 0 and runs
// until the next line that does; anything else at column 0 (a statement) is always kept.
function shake(code, roots) {
  const chunks = [];
  for (const line of code.split('\n')) {
    const m = DECL_RE.exec(line);
    if (!m && chunks.length && CONTINUES_RE.test(line)) chunks.at(-1).text += '\n' + line;
    else chunks.push({ name: m?.[1] ?? null, text: line });
  }
  const want = new Set(roots);
  const live = (c) => c.name === null || want.has(c.name);
  for (let grew = true; grew;) {
    grew = false;
    for (const c of chunks.filter(live)) {
      for (const d of chunks) {
        if (d.name && !want.has(d.name) && mentions(c.text, d.name)) grew = want.add(d.name);
      }
    }
  }
  return chunks.filter(live).map((c) => c.text).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Parse one module: its imports, re-exports, own exports and body without import/export syntax. */
function load(file, cache) {
  if (cache.has(file)) return cache.get(file);
  let code = STUBS.get(file) ?? readFileSync(file, 'utf8');
  const imports = [];
  const reexports = new Map();
  const exports = [];
  code = code.replace(IMPORT_RE, (m, list, spec) => {
    imports.push({ file: locate(spec, file), names: names(list) });
    return '';
  });
  code = code.replace(REEXPORT_RE, (m, list, spec) => {
    for (const [name, as] of names(list)) reexports.set(as, { file: locate(spec, file), name });
    return '';
  });
  code = code.replace(EXPORT_LIST_RE, (m, list) => {
    for (const [name, as] of names(list)) exports.push([name, as]);
    return '';
  });
  code = code.replace(EXPORT_DECL_RE, (m, kind, name) => {
    exports.push([name, name]);
    return `${kind} ${name}`;
  });
  const left = /^\s*(import|export)\b.*$/m.exec(code);
  if (left) throw new Error(`${file}: unsupported module syntax: ${left[0].trim()}`);
  const mod = { file, label: relative(LABEL_ROOT, file).split(sep).join('/'), imports, reexports, exports,
    code: stripComments(code) };
  cache.set(file, mod);
  return mod;
}

// The module that defines `name`, following barrels
function origin(file, name, cache) {
  const mod = load(file, cache);
  if (mod.reexports.has(name)) {
    const r = mod.reexports.get(name);
    return origin(r.file, r.name, cache);
  }
  if (!mod.exports.some(([, as]) => as === name)) throw new Error(`${mod.label} does not export ${name}`);
  return { file, name };
}

/**
 * One script from an ES module graph: modules in dependency order, each `const __mN = (() => { … })();`.
 * @param {string} entry absolute path of the entry module
 * @param {string} [call] an export of the entry to call at the end
 * @returns {string}
 */
export function bundle(entry, call) {
  const cache = new Map();
  const order = [];
  const deps = new Map(); // file → [{ file, pairs: [[name, local]] }], imports grouped by defining module
  const visiting = new Set();
  const visit = (file) => {
    if (deps.has(file)) return;
    if (visiting.has(file)) throw new Error(`import cycle at ${load(file, cache).label}`);
    visiting.add(file);
    const groups = new Map();
    for (const imp of load(file, cache).imports) {
      for (const [name, local] of imp.names) {
        const o = origin(imp.file, name, cache);
        if (!groups.has(o.file)) groups.set(o.file, []);
        groups.get(o.file).push([o.name, local]);
      }
    }
    for (const dep of groups.keys()) visit(dep);
    visiting.delete(file);
    deps.set(file, [...groups].map(([f, pairs]) => ({ file: f, pairs })));
    order.push(file);
  };
  visit(realpathSync(entry));

  // Shake from the entry down: a module's needed exports are known once every importer has been shaken
  const entryFile = order.at(-1);
  const needed = new Map(order.map((f) => [f, new Set()]));
  for (const [, as] of load(entryFile, cache).exports) if (!call || as === call) needed.get(entryFile).add(as);
  const shaken = new Map();
  for (const file of [...order].reverse()) {
    const mod = load(file, cache);
    if (mod.reexports.size) throw new Error(`${mod.label}: re-exports in a bundled module are not supported`);
    const exports = mod.exports.filter(([, as]) => needed.get(file).has(as));
    const code = shake(mod.code, exports.map(([n]) => n));
    const imports = [];
    for (const { file: f, pairs } of deps.get(file)) {
      const used = pairs.filter(([, local]) => mentions(code, local));
      for (const [n] of used) needed.get(f).add(n);
      if (used.length) imports.push({ file: f, used });
    }
    shaken.set(file, { mod, code, exports, imports });
  }

  const vars = new Map(order.map((f, i) => [f, `__m${i}`]));
  const parts = [`// ni-router bundle: ${order.map((f) => load(f, cache).label).join(', ')}`];
  for (const file of order) {
    const { mod, code, exports, imports } = shaken.get(file);
    const head = imports.map(({ file: f, used }) =>
      `const { ${used.map(([n, l]) => (n === l ? n : `${n}: ${l}`)).join(', ')} } = ${vars.get(f)};`);
    const ret = exports.map(([n, as]) => (n === as ? n : `${as}: ${n}`)).join(', ');
    parts.push(`\n// --- ${mod.label}\nconst ${vars.get(file)} = (() => {\n${[...head, code].join('\n')}\n` +
      `return { ${ret} };\n})();`);
  }
  if (call) parts.push(`\n${vars.get(order.at(-1))}.${call}();`);
  return parts.join('\n') + '\n';
}

let cached = null;

/**
 * The router page, self-contained: shell.html with the bundled router inline. Deterministic; built once per process.
 * @returns {string}
 */
export function routerHtml() {
  if (cached !== null) return cached;
  const shell = readFileSync(SHELL, 'utf8');
  if (!shell.includes(MARK)) throw new Error(`router/shell.html has no ${MARK}`);
  const js = bundle(ENTRY, 'start');
  if (/<\/script|<!--/i.test(js)) throw new Error('the router bundle contains "</script" or "<!--"');
  cached = shell.replace(MARK, () => js.trimEnd());
  return cached;
}
