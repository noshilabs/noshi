// crash-ui — the people of the demo network: four who make things, and a crowd who play and buy them (the mock's
// `extend`, after the neighborhoods: seed.ts). Nothing here is a new kind of record. A person is what the chain already
// has: an address, the names it holds, the sites on those names and the files it holds in coins of its own. Their
// page in noshi is that address's page (person.tsx), and who they say they are is their own name's site: its title is
// their name, its description what they make.
//
//   Dmitri Vale    vale.ltc     first-person shooters, at the finish of a big studio's (Breachline, on three.js)
//   Tomás Reyes    reyes.ltc    a squad in the dark against a swarm (Hollow Relay)
//   Kenji Moro     moro.ltc     vector games, the way the cabinets of 1980 drew them (Belt Line, Ironfield)
//   Mina Sato      mina.ltc     little packs of low-poly food for people making games: four packs of six models, each a
//                               GLB file, each pack a parent with its models for children; her shop shows them all
//
// The crowd is made, not written: a few dozen names put together from two lists by a seeded generator, so every
// launch has the same people saying the same things. They sign the guestbooks of what they played, and some of them
// bought one of Mina's models (it is theirs now: the file is held at their address, and her shop still shows it by
// recursion). The four ship their work in versions over the week the network has been up, with the notes a person
// writes: What's New has something from each of them.

import type { InscriptionId, SiteVersion, Timestamp } from '@ni/backend/types';
import { blob, type MockState } from '@ni/backend/fixtures';
import { PACKS } from './food/kitchen';
import lowpoly from './food/lowpoly.js?raw';
import kitchenPage from './kitchen.html?raw';

/** The files the house shares that a work may name: the runtimes, by the path a tree gives them. */
export interface Shared { [path: string]: InscriptionId }

/** Every file of the studios' sites, by its place under this folder: ./studios/<site>/<path>, and the vector programs. */
const STUDIO_TEXT = import.meta.glob<string>('./studios/*/**/*.{html,js,css,txt,json,svg}', { query: '?raw', import: 'default', eager: true });
const PROGRAMS = import.meta.glob<string>('./studios/*.js', { query: '?raw', import: 'default', eager: true });

/** A thing someone made: a site (from a folder, a vector program, or a page with its files) with its versions' notes. */
interface Work {
  name: string;
  title: string;
  /** For their page and the guestbook's talk. */
  kind: 'shooter' | 'squad' | 'vector' | 'shop';
  blurb: string;
  /** Newest last: the note of each version, and how many days before the network's day it went up. */
  versions: { message: string; days: number }[];
  from: { folder: string } | { program: string } | { shop: true };
}

interface Maker {
  name: string;
  person: string;
  makes: string;
  about: string;
  /** Their own name's page: each made by its own hand. */
  style: string;
  works: Work[];
}

const MAKERS: Maker[] = [
  {
    name: 'vale.ltc', person: 'Dmitri Vale', makes: 'First-person shooters',
    about: 'Twelve years on shooters at large studios, now one person with one engine. Every frame on chain, nothing streamed.',
    style: 'body{background:#000;color:#fff;font:15px/1.6 -apple-system,"Helvetica Neue",sans-serif;margin:0}main{max-width:640px;margin:18vh auto 0;padding:0 28px}h1{font-size:44px;font-weight:600;letter-spacing:-.02em;margin:0}p{color:#bbb}a{color:#fff}',
    works: [{
      name: 'breachline.ltc', title: 'Breachline', kind: 'shooter',
      blurb: 'Hold a space-station hangar against waves of hovering drones that circle, take cover and show every shot before they fire.',
      versions: [
        { message: 'Bay Nine opens. Sentinels, one rifle, no way out', days: 6.4 },
        { message: 'Drones take cover now, and their eyes heat up before they fire', days: 3.1 },
        { message: 'Heavy sentinels from wave three. The rifle counts its rounds', days: 0.9 },
      ],
      from: { folder: 'breachline' },
    }],
  },
  {
    name: 'reyes.ltc', person: 'Tomás Reyes', makes: 'Squads in the dark',
    about: 'Small teams, bad odds, one flashlight each. I make the kind of game where you hear them before you see them.',
    style: 'body{background:#050505;color:#e8e8e8;font:13px/1.7 ui-monospace,Menlo,monospace;margin:0}main{max-width:560px;margin:12vh 0 0 12vw;padding:0 24px}h1{font-size:22px;font-weight:500;letter-spacing:.08em;margin:0 0 4px}p{color:#9a9a9a}a{color:#fff}',
    works: [{
      name: 'hollowrelay.ltc', title: 'Hollow Relay', kind: 'squad',
      blurb: 'A three-person salvage squad restarts a dead relay station by flashlight while a swarm pours out of the vents.',
      versions: [
        { message: 'Three soldiers, one flashlight each, and a station that grows itself from a seed', days: 5.8 },
        { message: 'Doors weld and hold until the claws get through. Sentries, spitters, and a tracker that pings as they close', days: 2.6 },
        { message: 'The big plated ones come during the restart. Squadmates go down and can be picked back up', days: 0.6 },
      ],
      from: { folder: 'hollowrelay' },
    }],
  },
  {
    name: 'moro.ltc', person: 'Kenji Moro', makes: 'Vector games',
    about: 'Lines of light on black, the way the cabinets of 1980 drew them. No pixels were harmed.',
    style: 'body{background:#000;color:#fff;font:14px/1.6 ui-monospace,Menlo,monospace;margin:0;text-align:right}main{max-width:520px;margin:20vh 12vw 0 auto;padding:0 24px}h1{font-size:30px;font-weight:300;letter-spacing:.3em;margin:0}p{color:#8f8f8f}a{color:#fff}',
    works: [
      {
        name: 'beltline.ltc', title: 'Belt Line', kind: 'vector',
        blurb: 'A rock belt round a small world. Everything falls toward it, your shots too: fire along the orbit and they fly straight, against it and they curl in.',
        versions: [
          { message: 'Rocks on round orbits. Shots fall too, and the ones fired backwards come round again', days: 7.2 },
          { message: 'No more wrapping: the rim pulls things home. Rocks break along their seams', days: 4.0 },
          { message: 'The hunter, a two-second path line, and a jump that sometimes loses its speed', days: 1.4 },
        ],
        from: { program: 'beltline' },
      },
      {
        name: 'ironfield.ltc', title: 'Ironfield', kind: 'vector',
        blurb: 'A wireframe tank battle on a plain at night, under the mountains and a ringed world, with a scope that sweeps.',
        versions: [
          { message: 'A plain, a horizon and one crawler. It drives, it stops, it shoots', days: 3.6 },
          { message: 'Slabs, teeth and pylons to hide behind; the sweeping scope and the cracked glass', days: 1.9 },
          { message: 'The skimmer, and it can be led into a pylon', days: 0.3 },
        ],
        from: { program: 'ironfield' },
      },
    ],
  },
  {
    name: 'mina.ltc', person: 'Mina Sato', makes: 'Low-poly food',
    about: 'Little packs of food for people making games. Chunky, flat, a few colours each. Use them in anything you make.',
    style: 'body{background:#fff;color:#111;font:15px/1.6 -apple-system,"Helvetica Neue",sans-serif;margin:0}main{max-width:520px;margin:16vh auto 0;padding:0 28px;text-align:center}h1{font-size:34px;font-weight:600;letter-spacing:-.01em;margin:0}p{color:#555}a{color:#111}ul{text-align:left}',
    works: [{
      name: 'kitchen.ltc', title: "Mina's Kitchen", kind: 'shop',
      blurb: 'Every pack, every model, turning on the counter.',
      versions: [
        { message: 'Breakfast and Street Food', days: 6.9 },
        { message: 'The Sushi Bar', days: 3.4 },
        { message: 'The Fruit Stand', days: 1.1 },
      ],
      from: { shop: true },
    }],
  },
];

// ---------------------------------------------------------------- the crowd

/** Two halves of a name, put together by the generator. */
const FIRST = ['night', 'kiln', 'lumen', 'orbit', 'nori', 'static', 'pixel', 'moss', 'ember', 'quiet', 'ferro', 'tide',
  'velvet', 'glitch', 'cinder', 'aster', 'hollow', 'copper', 'ion', 'drift', 'polar', 'sable', 'mango', 'basil'];
const SECOND = ['jar', 'fox', 'line', 'works', 'byte', 'wren', 'loop', 'yard', 'cat', 'dash', 'tone', 'mint', 'run', 'cast'];
const ENDINGS = ['.ltc', '.ltc', '.ltc', '.lit'];
const CROWD = 42;

/** A small, fast generator with a seed (mulberry32): the same people, the same words, every launch. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** What the crowd writes in a guestbook, by the kind of thing: {n} is a number the generator picks. */
const SAYS: Record<Work['kind'], string[]> = {
  shooter: [
    'Wave {n} on the second try. The drones that hang back and charge are the ones to watch.',
    'The rifle feels heavy in exactly the right way.',
    'Runs smooth on my laptop. I do not understand how this is a website.',
    'Crouched behind the crates on the catwalk and held wave {n}. Then they flanked me.',
    'Aim down sights changed everything. Score {k}.',
    'The light coming off the drones on the floor. Who made this.',
    'Please add a second arena.',
  ],
  squad: [
    'Lost both of the squad at the generator and still made the lift.',
    'Weld the door, drop the turret behind it, walk away. Works until it doesn\'t.',
    'That tracker tone is going to be in my dreams.',
    'Restarted the core in {m} minutes with everyone alive.',
    'Played with the lights off. Mistake.',
    'The spitters leave the floor burning, watch your feet.',
  ],
  vector: [
    'Slinging shots round the planet to hit things behind it. So good.',
    'Best {k}. The hunter got me every time after that.',
    'This looks right on a dark screen with the brightness down.',
    'The scope sweep is perfect.',
    'Jumping near the planet is a gamble every time.',
    'Lines only and it still feels fast.',
  ],
  shop: [
    'Bought the croissant for my café game. It is perfect.',
    'Could you do a bakery pack next?',
    'The ramen bowl is in my game now, credit in the readme.',
    'These are so clean. Exactly the right number of faces.',
    'Using the fruit stand for a market level, thank you.',
    'The donut sprinkles. Ten out of ten.',
  ],
};

// ---------------------------------------------------------------- pages

const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A maker's own page on their name: who they are, what they make, and their works, each a link to its name. */
function profilePage(m: Maker): string {
  const works = m.works.map((w) => `<li><a href="/ni/${w.name}/">${escape(w.title)}</a>: ${escape(w.blurb)}</li>`).join('\n');
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="theme-color" content="${m.style.includes('background:#fff') ? '#ffffff' : '#000000'}">
<meta name="description" content="${escape(m.about)}">
<meta name="x-makes" content="${escape(m.makes)}">
<title>${escape(m.person)}</title>
<style>${m.style}ul{padding-left:18px}li{margin:8px 0}</style>
</head>
<body>
<main>
<h1>${escape(m.person)}</h1>
<p>${escape(m.makes)}. ${escape(m.about)}</p>
<ul>
${works}
</ul>
</main>
</body>
</html>
`;
}

/** A vector program's page, as the neighborhoods' are made (seed.ts): the runtime, and the program. */
/** A program's page: noshi-gpu.js runs it full screen. Its maker's name, linked to theirs, sits in a corner until the
 *  first key or click. */
function programPage(title: string, program: string, maker: { person: string; name: string }): string {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="theme-color" content="#000000">
<title>${escape(title)}</title>
<style>#by{position:fixed;left:16px;bottom:14px;z-index:4;font:11px/1 -apple-system,Helvetica Neue,sans-serif;color:#fff;opacity:.45;text-decoration:none}#by:hover{opacity:.85}</style>
</head>
<body>
<a id="by" href="/ni/${escape(maker.name)}/">${escape(title)} by ${escape(maker.person)}</a>
<script>addEventListener('keydown',function(){var a=document.getElementById('by');if(a)a.remove();},{once:true});</script>
<script src="noshi-gpu.js"></script>
<script>
${program}</script>
</body>
</html>
`;
}

/** A pack's cover: its title and what is in it, in type on black. */
function packCover(title: string, items: string[]): string {
  const lines = items.map((t, i) => `<text x="40" y="${232 + i * 26}" font-size="17" fill="#9a9a9a">${escape(t)}</text>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 480" width="480" height="480">
<rect width="480" height="480" fill="#000"/>
<text x="40" y="96" font-family="-apple-system,Helvetica Neue,sans-serif" font-size="15" fill="#9a9a9a">Mina Sato</text>
<text x="40" y="150" font-family="-apple-system,Helvetica Neue,sans-serif" font-size="40" font-weight="600" fill="#fff">${escape(title)}</text>
<g font-family="-apple-system,Helvetica Neue,sans-serif">${lines}</g>
<text x="40" y="440" font-family="-apple-system,Helvetica Neue,sans-serif" font-size="13" fill="#666">${items.length} low-poly models, GLB</text>
</svg>
`;
}

// ---------------------------------------------------------------- seeding

/** The day the network's things were made: as seed.ts, so the two agree. */
const MADE = Date.parse('2026-11-12T12:00:00');

/** Seeds the people into `s`: the crowd's names, each maker's name and page, their works with their versions and
 *  guestbooks, Mina's packs (held at her address, a few at their buyers'), and the Studios neighborhood. */
export function seedPeople(s: MockState, shared: Shared): void {
  const now = Math.min(Date.now(), MADE);
  const iso = (days: number): Timestamp => new Date(now - days * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const at = (days: number) => Math.max(1, s.height - Math.round((days * 86_400) / s.blockSeconds));
  const rand = seeded(1980);
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  const held = (s.held ??= new Map());
  const ring: InscriptionId = `${s.ids.txid()}i0`;

  // the crowd: a name each, no site, and an address of their own
  const crowd: { name: string; owner: string }[] = [];
  const taken = new Set([...s.others.keys(), ...s.names.map((n) => n.name)]);
  while (crowd.length < CROWD) {
    const name = `${pick(FIRST)}${pick(SECOND)}${pick(ENDINGS)}`;
    if (taken.has(name)) continue;
    taken.add(name);
    const owner = s.ids.address(s.network);
    crowd.push({ name, owner });
    s.others.set(name, { owner, site: null, registrationId: `${s.ids.txid()}i0`, height: at(7 + rand()) });
  }

  /** A site on a name: its versions over the days, every one with the same files (what changed is in its note). */
  const site = (name: string, title: string, owner: string, tree: Record<string, InscriptionId>, notes: { message: string; days: number }[], rings: InscriptionId[] = []) => {
    const root: InscriptionId = `${s.ids.txid()}i0`;
    const versions: SiteVersion[] = [];
    for (const [i, note] of notes.entries()) {
      const before = versions.at(-1);
      versions.push({
        number: i + 1, commitId: `${s.ids.txid()}i0`, height: at(note.days), message: note.message, rings, tree,
        parent: before?.commitId ?? null, at: iso(note.days),
        changes: before ? { added: 0, changed: 1 + Math.floor(rand() * 3), removed: 0 } : { added: Object.keys(tree).length, changed: 0, removed: 0 },
      });
    }
    const first = notes[0]?.days ?? 1;
    s.others.set(name, { owner, site: root, registrationId: `${s.ids.txid()}i0`, height: at(first + 0.2) });
    s.web.push({ name, title, root, owner, versions, createdAt: iso(first) });
    return root;
  };
  /** Files inscribed in one go: path → id, the first at i1 (the commit is i0). */
  const inscribe = (files: Record<string, string | Uint8Array>): Record<string, InscriptionId> => {
    const tx = s.ids.txid();
    return Object.fromEntries(Object.entries(files).map(([path, body], i) => {
      const id: InscriptionId = `${tx}i${i + 1}`;
      s.contents.set(id, blob(path, body));
      return [path, id];
    }));
  };
  /** What the crowd wrote in a work's guestbook since it went up. */
  const signs = (root: InscriptionId, kind: Work['kind'], since: number) => {
    // each line once: two people never write the same words
    const deck = [...SAYS[kind]];
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [deck[i], deck[j]] = [deck[j]!, deck[i]!];
    }
    const count = Math.min(deck.length, 4 + Math.floor(rand() * 7));
    const entries = deck.slice(0, count).map((line) => {
      const days = rand() * since;
      const text = line.replace('{n}', String(8 + Math.floor(rand() * 14))).replace('{k}', (12_000 + Math.floor(rand() * 90) * 1000).toLocaleString('en-US'))
        .replace('{m}', String(9 + Math.floor(rand() * 12)));
      return { id: `${s.ids.txid()}i0`, from: rand() < 0.88 ? pick(crowd).name : null, text, height: at(days), at: iso(days) };
    }).sort((a, b) => b.height - a.height || b.at.localeCompare(a.at));
    s.guestbooks.set(root, { entries, rules: { id: null, signers: 'anyone', hide: [] } });
  };

  const studios: string[] = [];
  for (const m of MAKERS) {
    const owner = s.ids.address(s.network);
    // their own name first: it is the one they are known by (the first of theirs with a site)
    const since = Math.max(...m.works.flatMap((w) => w.versions.map((v) => v.days))) + 0.4;
    site(m.name, m.person, owner, inscribe({ 'index.html': profilePage(m) }), [{ message: 'Hello', days: since }]);

    for (const w of m.works) {
      let tree: Record<string, InscriptionId> | null = null;
      if ('folder' in w.from) {
        const under = `./studios/${w.from.folder}/`;
        const files = Object.fromEntries(Object.entries(STUDIO_TEXT).filter(([p]) => p.startsWith(under)).map(([p, text]) => [p.slice(under.length), text]));
        if (!files['index.html']) continue;
        tree = inscribe(files);
        if (files['index.html'].includes('three.min.js') && shared['three.min.js']) tree['three.min.js'] = shared['three.min.js'];
      } else if ('program' in w.from) {
        const program = PROGRAMS[`./studios/${w.from.program}.js`];
        if (!program || !shared['noshi-gpu.js']) continue;
        tree = { ...inscribe({ 'index.html': programPage(w.title, program, m) }), 'noshi-gpu.js': shared['noshi-gpu.js'] };
      } else {
        tree = kitchen(owner);
      }
      const root = site(w.name, w.title, owner, tree, w.versions, [ring]);
      signs(root, w.kind, w.versions[0]!.days);
      studios.push(w.name);
    }
  }

  /** Mina's packs, each a cover with its six models for children, held at her address but for what the crowd bought;
   *  and her shop, a page that names every model and the viewer that turns them. */
  function kitchen(owner: string): Record<string, InscriptionId> {
    const tree: Record<string, InscriptionId> = {};
    PACKS.forEach((pack) => {
      const tx = s.ids.txid();
      const cover: InscriptionId = `${tx}i0`;
      s.contents.set(cover, blob(`${pack.id}.svg`, packCover(pack.title, pack.items.map((i) => i.title))));
      held.set(cover, { owner, parents: [] });
      pack.items.forEach((item, i) => {
        const id: InscriptionId = `${tx}i${i + 1}`;
        s.contents.set(id, blob(item.file, item.glb()));
        // one in four has been bought, by someone in the crowd
        held.set(id, { owner: rand() < 0.25 ? pick(crowd).owner : owner, parents: [cover] });
        tree[`${pack.id}/${item.file}`] = id;
      });
      tree[`${pack.id}/cover.svg`] = cover;
    });
    const viewer: InscriptionId = `${s.ids.txid()}i0`;
    s.contents.set(viewer, blob('lowpoly.js', lowpoly));
    tree['lowpoly.js'] = viewer;
    const models = PACKS.map((p) => `<section data-pack="${escape(p.title)}" data-blurb="${escape(p.blurb)}">\n${
      p.items.map((i) => `<link rel="x-model" href="${p.id}/${i.file}" title="${escape(i.title)}">`).join('\n')}\n</section>`).join('\n');
    Object.assign(tree, inscribe({ 'index.html': kitchenPage.replace('<!--#models-->', models) }));
    return tree;
  }

  // the neighborhood they are all in, newest of all
  if (studios.length) {
    s.rings.push({
      id: ring, title: 'Studios', members: studios, mine: false, height: at(7.5),
      owner: s.others.get('moro.ltc')?.owner ?? s.ids.address(s.network), neighborhood: true,
      number: s.rings.reduce((n, r) => Math.max(n, r.number), 0) + 1,
    });
  }
}
