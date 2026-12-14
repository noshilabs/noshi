// noshi docs: the pages drawer on a phone, "on this page" following the reader, and the search box (⌘K or /), which
// looks through search.json: every page and each part of one, by title first and then by the words under it.

const root = document.body.dataset.root;

// ---------------------------------------------------------------- the pages drawer

const menu = document.querySelector('.bar__menu');
menu.addEventListener('click', () => menu.setAttribute('aria-expanded', document.body.classList.toggle('is-open')));
document.querySelector('.side').addEventListener('click', e => { if (e.target.closest('a')) document.body.classList.remove('is-open'); });
// the page you are on is in view in the sidebar, without moving the page itself
const here = document.querySelector('.side [aria-current]'), side = document.querySelector('.side');
if (here && here.offsetTop > side.clientHeight - 80) side.scrollTop = here.offsetTop - side.clientHeight / 2;

// ---------------------------------------------------------------- on this page

const marks = [...document.querySelectorAll('.toc a')];
if (marks.length) {
  const heads = marks.map(a => document.getElementById(a.hash.slice(1)));
  const here = () => {
    let at = 0;
    heads.forEach((h, i) => { if (h.getBoundingClientRect().top < 120) at = i; });
    if (innerHeight + scrollY >= document.body.scrollHeight - 4) at = heads.length - 1;
    marks.forEach((a, i) => a.classList.toggle('is-here', i === at));
  };
  addEventListener('scroll', here, { passive: true });
  here();
}

// ---------------------------------------------------------------- search

const find = document.querySelector('.find'), input = find.querySelector('input'), list = find.querySelector('.find__list');
let index, picked = 0;
const esc = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const mark = (s, words) => words.reduce((h, w) => h.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>'), esc(s));

async function open() {
  find.hidden = false;
  input.value = '';
  input.focus();
  index ??= await fetch(`${root}search.json`).then(r => r.json());
  show();
}
const close = () => { find.hidden = true; };

function show() {
  const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) { list.innerHTML = ''; return; }
  const hits = index.map(e => {
    const t = e.title.toLowerCase(), x = e.text.toLowerCase();
    if (!words.every(w => t.includes(w) || x.includes(w))) return null;
    return { e, score: words.reduce((s, w) => s + (t.startsWith(w) ? 6 : t.includes(w) ? 4 : 1), 0) + (e.page ? 0 : 1) };
  }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 12);
  picked = 0;
  list.innerHTML = hits.length ? hits.map(({ e }, i) => {
    const at = e.text.toLowerCase().indexOf(words[0]), from = Math.max(0, at - 40);
    const bit = at < 0 ? e.text.slice(0, 110) : `${from ? '…' : ''}${e.text.slice(from, from + 120)}`;
    return `<li role="option" aria-selected="${i === 0}"><a href="${root}${e.url}">${mark(e.title, words)}<small>${esc(e.page ?? e.group)} · ${mark(bit, words)}</small></a></li>`;
  }).join('') : '<li class="find__none">Nothing matches that. Try another word, like “name” or “publish”.</li>';
}

function move(by) {
  const items = [...list.querySelectorAll('[role=option]')];
  if (!items.length) return;
  picked = (picked + by + items.length) % items.length;
  items.forEach((li, i) => li.setAttribute('aria-selected', i === picked));
  items[picked].scrollIntoView({ block: 'nearest' });
}

document.querySelector('.bar__search').addEventListener('click', open);
input.addEventListener('input', show);
find.addEventListener('click', e => { if (e.target === find) close(); if (e.target.closest('a')) close(); });
addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName) && document.activeElement !== input;
  if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && find.hidden && !typing)) { e.preventDefault(); find.hidden ? open() : close(); return; }
  if (find.hidden) return;
  if (e.key === 'Escape') close();
  else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
  else if (e.key === 'Enter') { const a = list.querySelector('[aria-selected=true] a'); if (a) { location.href = a.href; close(); } }
});
