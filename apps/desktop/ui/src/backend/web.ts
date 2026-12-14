// ni-desktop-ui — the mock's new internet: about two dozen sites other people made, in four neighborhoods (webrings,
// GeoCities style), each with versions, a guestbook and links to the others, so the browser has somewhere to go, and
// What's Cool, the webring cool.ltc keeps of the sites it likes (the start page's What's Cool!). Newcomers is the open
// ring every new site can list, kept by the playground's ring keeper (cool.ltc) like the neighborhoods. Built the same way
// every time from a seed, on every network, with or without a wallet. With a wallet, its names stay its own
// (fixtures.ts) and Area 51 is its webring.
//
// Pages are written the way people wrote them in 1998: tables, marquees, a counter, a webring bar. Links between
// sites use the gateway's form (/ni/bob.ltc/) and the ring bars its ring links (/ni/ring/<id>/next?from=bob.ltc), so
// they work on any mirror and the app follows them in place.

import type { GuestbookEntry, InscriptionId, SiteVersion, Timestamp } from './types';
import type { Blob, Ids, MockGuestbook, MockRing, MockState, MockWebSite } from './fixtures';
import { diffTrees } from '../lib/diff';
import { contentTypeFor } from '../lib/paths';

type Hood = 'area51' | 'arcade' | 'athens' | 'heartland' | 'cool' | 'newcomers';
type Theme = 'space' | 'paper' | 'arcade' | 'country' | 'lined' | 'plain';

/** A later version: when (minutes ago), its note, the line it adds to the site's news, and files it adds. */
interface Update {
  min: number;
  note: string;
  line?: string;
  adds?: Record<string, string>;
  /** Webrings it starts listing. */
  joins?: Hood[];
}

interface Spec {
  name: string;
  title: string;
  /** Who holds it: people hold one name or several. */
  who: string;
  rings: Hood[];
  theme: Theme;
  accent: string;
  /** Minutes ago: the first version. */
  born: number;
  /** index.html's body in version `v`; `news` is the "What's new" list, as far as the version goes. */
  body: (news: string, v: number) => string;
  pages?: Record<string, string>;
  updates?: Update[];
  /** Entries, from a name or anonymous (null). */
  guestbook?: [from: string | null, text: string, min: number][];
  /** The owner's rules: who may sign, and entries (by their text) or names left out. */
  rules?: { signers?: MockGuestbook['rules']['signers']; hideText?: string[]; hideNames?: string[] };
  images?: (keyof typeof IMAGES)[];
  counter?: number;
}

/** The webrings: the four neighborhoods the start page features, and What's Cool, a curator's ring. */
const HOODS: Record<Hood, { title: string; owner: string; born: number; neighborhood: boolean; number: number }> = {
  area51: { title: 'Area 51', owner: 'alice', born: 11_200, neighborhood: true, number: 128 },
  arcade: { title: 'Arcade', owner: 'pixel', born: 10_400, neighborhood: true, number: 141 },
  athens: { title: 'Athens', owner: 'okafor', born: 10_900, neighborhood: true, number: 133 },
  heartland: { title: 'Heartland', owner: 'bob', born: 11_000, neighborhood: true, number: 130 },
  cool: { title: "What's Cool", owner: 'cool', born: 9_400, neighborhood: false, number: 164 },
  newcomers: { title: 'Newcomers', owner: 'cool', born: 8_900, neighborhood: true, number: 177 },
};

/** Newcomers' ring inscription: a fixed id, so the ids of everything seeded after the rings stay as they were. */
const NEWCOMERS = `${'4e657763'}${'6f6d6572'.repeat(7)}i0`;

/** Ring order: the ring lists these names; a site is a member when it lists the ring back. */
const RING_LISTS: Record<Hood, string[]> = {
  area51: ['alice.ltc', 'carol.ltc', 'roswell.ltc', 'starbase.ltc', 'comet.lit', 'bob.ltc'],
  arcade: ['pixel.ltc', 'dave.ltc', 'joystick.ltc', 'chiptune.lit', 'mazes.ltc'],
  athens: ['teach.ltc', 'hello.lit', 'poems.ltc', 'hallo.ltc', 'quotes.ltc', 'books.ltc'],
  heartland: ['bob.ltc', 'recipes.ltc', 'garden.ltc', 'cats.ltc', 'quilts.lit'],
  cool: ['pixel.ltc', 'poems.ltc', 'bob.ltc', 'recipes.ltc', 'mazes.ltc', 'pluto.ltc'],
  newcomers: ['helo.ltc', 'pluto.ltc', 'quilts.lit', 'books.ltc'],
};

// ---------------------------------------------------------------- pictures (tiny, hand-drawn SVG)

const badge = (bg: string, fg: string, top: string, bottom: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="88" height="31" viewBox="0 0 88 31"><rect width="88" height="31" fill="#000"/>` +
  `<rect x="1" y="1" width="86" height="29" fill="${bg}"/><text x="44" y="13" font-family="Verdana,sans-serif" font-size="9" ` +
  `font-weight="bold" fill="${fg}" text-anchor="middle">${top}</text><text x="44" y="25" font-family="Verdana,sans-serif" ` +
  `font-size="8" fill="${fg}" text-anchor="middle">${bottom}</text></svg>\n`;

const IMAGES = {
  'construction.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="34" viewBox="0 0 40 34"><path d="M20 2 38 32H2z" fill="#ffd400" stroke="#000" stroke-width="2"/><path d="M18 12h4l-1 11h-2zM18 26h4v3h-4z" fill="#000"/></svg>\n`,
  'new.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="18" viewBox="0 0 34 18"><path d="M2 9 6 1l4 4 4-4 4 4 4-4 4 4 4-4 2 8-2 8-4-4-4 4-4-4-4 4-4-4-4 4-4-4z" fill="#ff2a2a" stroke="#000"/><text x="17" y="12.5" font-family="Verdana,sans-serif" font-size="8" font-weight="bold" fill="#fff" text-anchor="middle">NEW!</text></svg>\n`,
  'fish.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24" viewBox="0 0 48 24"><path d="M4 12C12 2 30 2 38 12 30 22 12 22 4 12z" fill="#4fa3d1" stroke="#000"/><path d="M38 12 47 4v16z" fill="#2f7fb0" stroke="#000"/><circle cx="12" cy="10" r="2" fill="#000"/></svg>\n`,
  'rocket.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="48" viewBox="0 0 24 48"><path d="M12 2C18 10 18 26 16 34H8C6 26 6 10 12 2z" fill="#eee" stroke="#000"/><path d="M8 26 2 38l6-2zM16 26l6 12-6-2z" fill="#d22" stroke="#000"/><circle cx="12" cy="16" r="3" fill="#39f" stroke="#000"/><path d="M9 35h6l-3 11z" fill="#fa0"/></svg>\n`,
  'ufo.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="30" viewBox="0 0 56 30"><ellipse cx="28" cy="12" rx="10" ry="8" fill="#9fe8ff" stroke="#000"/><ellipse cx="28" cy="17" rx="26" ry="7" fill="#9a9a9a" stroke="#000"/><circle cx="14" cy="17" r="2" fill="#ff0"/><circle cx="28" cy="19" r="2" fill="#ff0"/><circle cx="42" cy="17" r="2" fill="#ff0"/><path d="M22 24l-4 6M34 24l4 6" stroke="#6f6"/></svg>\n`,
  'cat.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40"><path d="M8 4l6 8h12l6-8 2 18c0 9-6 14-14 14S6 31 6 22z" fill="#f2a14b" stroke="#000"/><circle cx="15" cy="20" r="2" fill="#000"/><circle cx="25" cy="20" r="2" fill="#000"/><path d="M18 25h4l-2 2zM4 24h10M4 28h10M26 24h10M26 28h10" stroke="#000"/></svg>\n`,
  'star.svg': `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 20 20"><path d="M10 1l2.6 6 6.4.6-4.8 4.3 1.4 6.4L10 15l-5.6 3.3 1.4-6.4L1 7.6 7.4 7z" fill="#ffe14d" stroke="#000"/></svg>\n`,
  'notepad.svg': badge('#ffffff', '#000080', 'MADE WITH', 'NOTEPAD'),
  'anybrowser.svg': badge('#000080', '#ffff66', 'BEST VIEWED', 'WITH ANY BROWSER'),
  'newinternet.svg': badge('#008080', '#ffffff', 'NEW INTERNET', 'ON LITECOIN'),
};

// ---------------------------------------------------------------- looks

function css(theme: Theme, accent: string): string {
  const ring = `.ringbar { margin: 22px auto 8px; border: 2px outset #c0c0c0; background: #000080; color: #ffffff; }
.ringbar td { padding: 6px 12px; text-align: center; font: 13px Verdana, sans-serif; }
.ringbar a { color: #ffff66; }
.foot { text-align: center; font-size: 13px; }
.digits { background: #000000; color: #00ff00; font-family: "Courier New", monospace; padding: 1px 4px; border: 2px inset #808080; }
.badges img { margin: 2px; }
`;
  switch (theme) {
    case 'space':
      return `body { background: #000022 url(img/stars.gif); color: #ffffcc; font-family: "Times New Roman", Times, serif; margin: 20px; }
h1, h2 { color: ${accent}; text-align: center; }
a { color: #66ffff; }
a:visited { color: #ff99ff; }
.box { max-width: 580px; margin: 16px auto; padding: 12px 16px; background: #c0c0c0; color: #000000; border: 4px outset #ffffff; }
.box a { color: #0000ee; }
.box a:visited { color: #551a8b; }
table.grid td, table.grid th { padding: 3px 10px; border-bottom: 1px dotted #808080; text-align: left; }
center p { max-width: 580px; }
${ring}`;
    case 'paper':
      return `body { max-width: 640px; margin: 32px auto; padding: 0 16px; background: #fbf7ec; color: #2b2118; font: 17px/1.55 Georgia, "Times New Roman", serif; }
h1 { font-weight: normal; color: ${accent}; border-bottom: 3px double #c9b99a; padding-bottom: 6px; }
h2 { font-size: 19px; color: ${accent}; margin-top: 28px; }
a { color: #1a4fa3; }
a:visited { color: #6b2f8f; }
pre, code { font: 14px "Courier New", monospace; background: #efe7d2; }
pre { padding: 10px; white-space: pre-wrap; }
blockquote { margin: 14px 0; padding-left: 14px; border-left: 3px solid #c9b99a; font-style: italic; }
${ring}`;
    case 'arcade':
      return `body { margin: 20px; background: #000000; color: #33ff33; font: 15px "Courier New", Courier, monospace; text-align: center; }
h1 { color: ${accent}; text-shadow: 3px 3px #ff00ff; letter-spacing: 2px; }
h2 { color: #ffff00; }
a { color: #00ffff; }
a:visited { color: #ff66ff; }
table.grid { margin: 10px auto; border: 3px ridge #33ff33; border-collapse: collapse; }
table.grid td, table.grid th { padding: 4px 14px; border-bottom: 1px dashed #116611; }
pre { display: inline-block; text-align: left; line-height: 1.1; color: #ffffff; }
ul { display: inline-block; text-align: left; }
canvas { border: 4px ridge #888888; background: #000000; max-width: 100%; }
.blink { animation: blink 1s steps(1) infinite; }
@keyframes blink { 50% { visibility: hidden; } }
${ring}`;
    case 'country':
      return `body { margin: 20px; color: #3b2412; font-family: "Times New Roman", Times, serif; background-color: #ffffff;
  background-image: repeating-linear-gradient(0deg, rgba(190, 40, 40, 0.13) 0 12px, transparent 12px 24px),
    repeating-linear-gradient(90deg, rgba(190, 40, 40, 0.13) 0 12px, transparent 12px 24px); }
h1 { color: ${accent}; text-align: center; font-family: Georgia, serif; }
h2 { color: ${accent}; }
.box { max-width: 600px; margin: 14px auto; padding: 14px 18px; background: #fffbe8; border: 3px ridge #8b5a2b; }
a { color: #0000cc; }
a:visited { color: #663399; }
table.grid td, table.grid th { padding: 3px 10px; border-bottom: 1px solid #e0cfa8; text-align: left; }
${ring}`;
    case 'lined':
      return `body { margin: 0; padding: 24px 24px 24px 84px; color: #1d2b53; font: 17px/27px "Comic Sans MS", "Chalkboard SE", cursive;
  background-color: #ffffff; background-image: linear-gradient(90deg, transparent 62px, #f19a9a 62px 64px, transparent 64px),
    repeating-linear-gradient(#ffffff 0 26px, #b9d3f3 26px 27px); }
h1 { color: ${accent}; font-size: 30px; line-height: 54px; margin: 0; }
h2 { color: ${accent}; font-size: 21px; margin: 27px 0 0; }
a { color: #0047ab; }
ul, ol, p { margin: 0 0 27px; }
${ring}`;
    case 'plain':
      return `body { margin: 16px; background: #c0c0c0; color: #000000; font-family: "Times New Roman", Times, serif; }
h1 { color: ${accent}; }
a { color: #0000ee; }
a:visited { color: #551a8b; }
table.grid td, table.grid th { padding: 3px 10px; text-align: left; }
hr { border: 1px inset #ffffff; }
${ring}`;
  }
}

// ---------------------------------------------------------------- the sites

const back = '<p><a href="index.html">&lt;&lt; Back to the front page</a></p>';

const SITES: Spec[] = [
  // ------------------------------------------------ Area 51: space, sky and the unexplained
  {
    name: 'alice.ltc', title: "Alice's Corner of the Web", who: 'alice', rings: ['area51'], theme: 'space', accent: '#ffffff', born: 11_150,
    images: ['star.svg', 'construction.svg', 'newinternet.svg'], counter: 1_337,
    body: (news) => `<center>
<h1><img src="img/star.svg" alt="*"> Alice's Corner of the Web <img src="img/star.svg" alt="*"></h1>
<marquee width="70%" scrollamount="4">Welcome, traveler! Pull up a chair and stay a while.</marquee>
<p><img src="img/construction.svg" alt="Under construction"> <b>Always under construction</b></p>
<table class="box"><tr><td>
<p>Hi, I'm Alice. I keep the <b>Area 51</b> webring: homepages about space, the sky and things nobody can explain.
If your site fits, list Area 51 when you publish and I'll add you.</p>
<p>My favorite sites in the ring:</p>
<ul>
<li><a href="/ni/carol.ltc/">Carol's Star Charts</a>: what's up in the sky tonight</li>
<li><a href="/ni/roswell.ltc/">The Roswell Files</a>: sightings sent in by readers</li>
<li><a href="/ni/starbase.ltc/">Starbase 7</a>: a model rocket club</li>
</ul>
${news}
</td></tr></table>
<p class="badges"><img src="img/newinternet.svg" alt="New Internet on Litecoin"></p>
</center>`,
    updates: [{ min: 6_100, note: 'Added my favorite sites', line: 'Added my favorite sites in the ring.' }],
    guestbook: [['carol.ltc', 'Thanks for starting the ring! Clear skies.', 9_800], ['roswell.ltc', 'Area 51 forever. The truth is out there, and now so is this ring.', 7_400]],
  },
  {
    name: 'carol.ltc', title: "Carol's Star Charts", who: 'carol', rings: ['area51'], theme: 'space', accent: '#ffcc66', born: 9_900,
    images: ['star.svg', 'new.svg', 'anybrowser.svg'], counter: 4_211,
    body: (news) => `<center>
<h1>Carol's Star Charts</h1>
<p><i>Backyard astronomy from a cold porch in Duluth, through Bessie, my six-inch reflector.</i></p>
</center>
<table class="box"><tr><td>
<h2>Up tonight</h2>
<table class="grid">
<tr><th>What</th><th>When</th><th>Where to look</th></tr>
<tr><td>Jupiter</td><td>rises 7:40 pm</td><td>low in the east, brightest thing there</td></tr>
<tr><td>The Pleiades</td><td>all night</td><td>east, a little dipper of seven stars</td></tr>
<tr><td>Orion Nebula</td><td>after 11 pm</td><td>the fuzzy middle star of Orion's sword</td></tr>
<tr><td>Leonid meteors</td><td>peak Nov 17</td><td>northeast, after midnight</td></tr>
</table>
<p><img src="img/new.svg" alt="New!"> <a href="meteors.html">How to watch a meteor shower</a> (no telescope needed)</p>
${news}
<p>Sign my <a href="guestbook.html">guestbook</a>, and visit my friends at <a href="/ni/roswell.ltc/">The Roswell Files</a>
and <a href="/ni/pluto.ltc/">the Pluto fan club</a>.</p>
</td></tr></table>
<p class="badges" align="center"><img src="img/anybrowser.svg" alt="Best viewed with any browser"></p>`,
    pages: {
      'meteors.html': `<h1>How to Watch a Meteor Shower</h1>
<table class="box"><tr><td>
<ol>
<li>Get away from street lights. A dark yard beats a big telescope.</li>
<li>Lie back on a lawn chair and look about halfway up the sky.</li>
<li>Give your eyes twenty minutes. No phones!</li>
<li>Count. A good Leonid night gives fifteen an hour.</li>
</ol>
<p>Bring cocoa. Bring a friend. Bring <a href="#top">your sense of wonder</a>.</p>
${back}
</td></tr></table>`,
    },
    updates: [
      { min: 7_300, note: 'Added the meteor guide', line: 'Wrote up how to watch the Leonids.' },
      { min: 2_900, note: 'Jupiter rise times for November', line: 'New rise times for Jupiter.' },
      { min: 62, note: 'Joined Area 51', line: 'Joined the Area 51 webring!', joins: ['area51'] },
    ],
    guestbook: [['starbase.ltc', 'Found the Orion Nebula with your chart. My kids screamed.', 6_000], ['pluto.ltc', 'Say hi to Pluto next time you are out there.', 3_100], ['dave.ltc', 'found u thru the area 51 ring. cool site', 40]],
  },
  {
    name: 'roswell.ltc', title: 'The Roswell Files', who: 'mulder', rings: ['area51'], theme: 'space', accent: '#66ff66', born: 10_300,
    images: ['ufo.svg', 'construction.svg'], counter: 51_051,
    body: (news) => `<center>
<p><img src="img/ufo.svg" alt="UFO"></p>
<h1>THE ROSWELL FILES</h1>
<p>Reader sightings, 1947 to today. <blink>I want to believe.</blink></p>
</center>
<table class="box"><tr><td>
<p>Every sighting below was sent in by a reader. I can't prove any of them. Neither can you.</p>
<table class="grid">
<tr><th>When</th><th>Where</th><th>What</th></tr>
<tr><td>Mar 1997</td><td>Phoenix, AZ</td><td>Five lights in a V, silent, for twenty minutes</td></tr>
<tr><td>Jul 2003</td><td>Lake Bemidji, MN</td><td>A cigar shape over the water (sent by <a href="/ni/bob.ltc/monster.html">bob.ltc</a>)</td></tr>
<tr><td>Aug 2019</td><td>Truth or Consequences, NM</td><td>A green flash, then the radio played polkas</td></tr>
<tr><td>Oct 2026</td><td>The playground chain</td><td>Two blocks four seconds apart. Coincidence?</td></tr>
</table>
${news}
<p><a href="classified.html">Classified files</a> | <a href="guestbook.html">Report a sighting (guestbook)</a></p>
</td></tr></table>`,
    pages: {
      'classified.html': `<center><h1>ACCESS DENIED</h1><p><img src="img/construction.svg" alt="!"></p>
<p>This page has been inscribed on Litecoin, so nobody can take it down.<br>Unfortunately it has also been redacted.</p>
<p>&#9608;&#9608;&#9608;&#9608;&#9608;&#9608; &#9608;&#9608;&#9608; &#9608;&#9608;&#9608;&#9608;&#9608;&#9608;&#9608;&#9608; &#9608;&#9608;</p>
${back}</center>`,
    },
    updates: [
      { min: 5_200, note: 'New sighting from Lake Bemidji', line: 'A new sighting from Lake Bemidji, thanks Bob!' },
      { min: 900, note: 'The playground chain sighting', line: 'Something odd on the playground chain.' },
    ],
    guestbook: [['bob.ltc', 'That cigar over the lake was real. Ask anyone at the shop.', 5_000], ['carol.ltc', 'Pretty sure your Phoenix lights were Jupiter and Venus :)', 4_100], ['helo.ltc', 'Some of these are helicopters. Most of them, honestly.', 300]],
  },
  {
    name: 'starbase.ltc', title: 'Starbase 7 Model Rocket Club', who: 'gus', rings: ['area51'], theme: 'plain', accent: '#990000', born: 9_400,
    images: ['rocket.svg', 'notepad.svg'],
    body: (news) => `<table width="100%"><tr><td width="60"><img src="img/rocket.svg" alt="Rocket"></td>
<td><h1>Starbase 7 Model Rocket Club</h1><p>Est. 1994. Launches every second Saturday at the old Miller farm.</p></td></tr></table>
<hr>
<h2>Next launches</h2>
<table class="grid" border="1">
<tr><th>Date</th><th>Field</th><th>Engines</th></tr>
<tr><td>Nov 8</td><td>Miller farm</td><td>A to D</td></tr>
<tr><td>Nov 22</td><td>Miller farm</td><td>A to E (bring your waiver)</td></tr>
<tr><td>Dec 6</td><td>School gym</td><td>Indoor gliders only</td></tr>
</table>
<h2>Rocket of the month</h2>
<p><b>The Big Bertha</b>: fat, slow and impossible to lose. 600 feet on a C6-5, and she floats down like a leaf.</p>
<h2>Safety code</h2>
<ul><li>Never point it at anything you love.</li><li>Count down out loud from five.</li><li>Recover from trees with a pole, not a ladder.</li></ul>
${news}
<p>Club friends: <a href="/ni/carol.ltc/">Carol's Star Charts</a> | <a href="/ni/comet.lit/">Comet Watch</a></p>
<p class="badges"><img src="img/notepad.svg" alt="Made with Notepad"></p>`,
    updates: [
      { min: 6_700, note: 'Spring launch dates', line: 'Posted the launch dates.' },
      { min: 1_100, note: 'Rocket of the month: Big Bertha', line: 'New rocket of the month.' },
    ],
    guestbook: [['comet.lit', 'Saw your Bertha go up from my yard!', 1_000]],
  },
  {
    name: 'comet.lit', title: 'Comet Watch', who: 'ines', rings: ['area51'], theme: 'space', accent: '#99ccff', born: 8_800,
    images: ['star.svg'],
    body: (news) => `<center><h1>&#9732; Comet Watch &#9732;</h1><p>Which comets you can see, and when to look.</p></center>
<table class="box"><tr><td>
<table class="grid">
<tr><th>Comet</th><th>Best</th><th>Brightness</th></tr>
<tr><td>12P/Pons-Brooks</td><td>April</td><td>binoculars</td></tr>
<tr><td>13P/Olbers</td><td>July</td><td>small telescope</td></tr>
<tr><td>2P/Encke</td><td>October</td><td>faint, dark skies</td></tr>
</table>
<p>A comet looks like a smudge with a tail pointing away from the sun. If it moves against the stars over an hour,
you've got one. If it doesn't, it's a galaxy, and that's fine too.</p>
${news}
<p>Rocket friends at <a href="/ni/starbase.ltc/">Starbase 7</a>.</p>
</td></tr></table>`,
    updates: [{ min: 3_500, note: 'Added Encke', line: 'Encke comes back this fall.' }],
  },
  {
    name: 'pluto.ltc', title: 'Pluto Is Still A Planet!', who: 'pip', rings: ['area51', 'newcomers'], theme: 'space', accent: '#cc99ff', born: 4_600,
    images: ['star.svg', 'new.svg'], counter: 9_009,
    body: (news) => `<center>
<h1>PLUTO IS STILL A PLANET!</h1>
<p><i>The official fan club, since 2006.</i></p>
<marquee scrollamount="3">Members: 1,204 and counting * Bring back the ninth planet * Kuiper belt pride *</marquee>
</center>
<table class="box"><tr><td>
<h2>Pluto facts</h2>
<ul>
<li>It has a heart. A big one, made of nitrogen ice.</li>
<li>Five moons. Charon is so big they orbit each other.</li>
<li>A year on Pluto is 248 Earth years. Nobody has had a birthday there yet.</li>
</ul>
<h2>Join the club</h2>
<p>Sign the <a href="guestbook.html">guestbook</a>. That's it, you're in. No dues.</p>
${news}
</td></tr></table>`,
    updates: [{ min: 2_000, note: 'Pluto facts', line: 'Added the heart fact.', joins: ['cool'] }],
    guestbook: [
      ['comet.lit', 'Charter member. Pluto forever.', 4_500], [null, 'Is Pluto still a planet? Asking for my dog.', 4_300],
      ['starbase.ltc', 'We named our Big Bertha after Charon. Sorry, Charon.', 4_100], [null, 'Signed from the school library :)', 3_900],
      ['roswell.ltc', 'The truth is out there. Specifically, 5.9 billion km out there.', 3_700], ['carol.ltc', 'Member #1,203 reporting for duty.', 3_000],
      [null, 'nine planets, final answer', 2_800], ['dave.ltc', 'pluto would beat mercury in a fight', 2_500],
      ['quotes.ltc', '"The smallest planet has the biggest heart." Me, just now.', 2_300], [null, 'BUY CHEAP NAMES NOW at bestnames.ltc', 2_100],
      ['books.ltc', 'Reading about New Horizons. That heart photo!', 1_900], ['cats.ltc', 'Mittens supports dwarf planet rights.', 1_700],
      [null, 'Hello from Kuiper belt enthusiasts everywhere.', 1_500], ['teach.ltc', 'My class voted 24 to 3: planet.', 1_200],
      ['mazes.ltc', 'Drew a maze in the shape of the heart. It is maze #8.', 1_000], ['hallo.ltc', 'Pluto ist ein Planet!', 800],
      [null, 'First time on The New Internet. This is the best page.', 500], ['helo.ltc', 'No helicopters on Pluto. Checked.', 300],
      ['garden.ltc', 'Planting a Pluto bed next spring: small, cold, beloved.', 120], [null, 'go pluto go', 45],
    ],
    rules: { hideText: ['BUY CHEAP NAMES NOW at bestnames.ltc'] },
  },
  {
    name: 'helo.ltc', title: "Helo Spotters' Log", who: 'rich', rings: ['area51', 'newcomers'], theme: 'plain', accent: '#004d00', born: 2_700,
    body: (news) => `<h1>Helo Spotters' Log</h1>
<p>Helicopters seen over the county, by tail number. Not UFOs, sorry <a href="/ni/roswell.ltc/">roswell.ltc</a>.</p>
<table class="grid" border="1">
<tr><th>Date</th><th>Type</th><th>Notes</th></tr>
<tr><td>Oct 28</td><td>Bell 206</td><td>News chopper, circled the fair twice</td></tr>
<tr><td>Oct 25</td><td>Robinson R44</td><td>Flight school, lots of wobbling</td></tr>
<tr><td>Oct 19</td><td>Sikorsky S-76</td><td>Medical, landed at St. Luke's</td></tr>
</table>
${news}`,
    updates: [{ min: 400, note: 'Three new sightings', line: 'Three sightings this week.' }],
  },

  // ------------------------------------------------ Arcade: games, codes and high scores
  {
    name: 'pixel.ltc', title: "Pixel's Arcade", who: 'pixel', rings: ['arcade'], theme: 'arcade', accent: '#ffff00', born: 10_350,
    images: ['star.svg'],
    body: (news) => `<h1>PIXEL'S ARCADE</h1>
<p class="blink">INSERT COIN</p>
<p>No coin needed. Catch the falling stars: arrow keys or the mouse move your basket.</p>
<canvas id="game" width="400" height="300"></canvas>
<script>
(function () {
  var c = document.getElementById('game'), g = c.getContext('2d'), W = c.width, H = c.height;
  var x = W / 2, stars = [], score = 0, best = 0, lives = 3, t = 0, over = false;
  function reset() { stars = []; score = 0; lives = 3; over = false; }
  document.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft') x -= 26; else if (e.key === 'ArrowRight') x += 26;
    else if (e.key === ' ' && over) reset(); else return;
    e.preventDefault();
  });
  c.addEventListener('mousemove', function (e) { var r = c.getBoundingClientRect(); x = (e.clientX - r.left) * W / r.width; });
  c.addEventListener('click', function () { if (over) reset(); });
  function frame() {
    t++;
    x = Math.max(22, Math.min(W - 22, x));
    if (!over && t % 30 === 0) stars.push({ x: 12 + Math.random() * (W - 24), y: -8, v: 1.4 + Math.random() + score / 25 });
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#ff0';
    stars.forEach(function (s) { s.y += s.v; g.fillRect(s.x - 3, s.y - 3, 6, 6); });
    stars = stars.filter(function (s) {
      if (s.y > H - 24 && s.y < H - 8 && Math.abs(s.x - x) < 24) { score++; best = Math.max(best, score); return false; }
      if (s.y > H) { if (!over && --lives <= 0) over = true; return false; }
      return true;
    });
    g.fillStyle = '#0f0'; g.fillRect(x - 22, H - 16, 44, 8);
    g.fillStyle = '#fff'; g.font = '14px monospace';
    g.fillText('SCORE ' + score + '   BEST ' + best + '   LIVES ' + Math.max(0, lives), 10, 20);
    if (over) g.fillText('GAME OVER: CLICK TO PLAY AGAIN', W / 2 - 128, H / 2);
    requestAnimationFrame(frame);
  }
  frame();
})();
</script>
<h2>HIGH SCORES</h2>
<table class="grid">
<tr><th>#</th><th>Name</th><th>Score</th></tr>
<tr><td>1</td><td><a href="/ni/dave.ltc/">dave.ltc</a></td><td>212</td></tr>
<tr><td>2</td><td><a href="/ni/joystick.ltc/">joystick.ltc</a></td><td>187</td></tr>
<tr><td>3</td><td>pixel.ltc</td><td>99</td></tr>
</table>
${news}
<p><a href="guestbook.html">Guestbook</a> | <a href="/ni/joystick.ltc/">The High Score Hall</a></p>`,
    updates: [
      { min: 7_800, note: 'High score table', line: 'A high score table. Beat Dave!' },
      { min: 2_400, note: 'Faster stars', line: 'Stars fall faster as you score.' },
      { min: 8, note: 'New level: the mouse works too', line: 'You can play with the mouse now.', joins: ['cool'] },
    ],
    guestbook: [['dave.ltc', '212. Come at me.', 7_000], ['mazes.ltc', 'Lost an hour to this. Worth it.', 1_900], ['cats.ltc', 'Mittens tried to catch the stars on my screen', 600]],
  },
  {
    name: 'dave.ltc', title: "Dave's Cheat Codes", who: 'dave', rings: ['arcade'], theme: 'arcade', accent: '#ff9900', born: 9_700,
    body: (news) => `<h1>DAVE'S CHEAT CODES</h1>
<p>Codes I found myself or got from my cousin. Use them wisely.</p>
<table class="grid">
<tr><th>Game</th><th>Code</th><th>What it does</th></tr>
<tr><td>Castle Crasher 2</td><td>hold SELECT + B at the title</td><td>99 lives</td></tr>
<tr><td>Moon Kart</td><td>drive backwards into the first tunnel</td><td>secret cheese track</td></tr>
<tr><td>Dungeon Dad</td><td>name your hero DADJOKES</td><td>every sword is a spoon</td></tr>
<tr><td>Star Catcher</td><td>there are no cheats. I checked.</td><td>you have to be good</td></tr>
</table>
${news}
<p>Play Star Catcher at <a href="/ni/pixel.ltc/">Pixel's Arcade</a>. I'm number one.</p>`,
    updates: [
      { min: 4_800, note: 'Moon Kart cheese track', line: 'The cheese track is real.' },
      { min: 700, note: 'Dungeon Dad code', line: 'Spoons. Trust me.' },
    ],
    guestbook: [['joystick.ltc', 'The cheese track is real!!! I owe you a soda.', 4_500]],
  },
  {
    name: 'joystick.ltc', title: 'The High Score Hall', who: 'jo', rings: ['arcade'], theme: 'arcade', accent: '#ff3333', born: 8_100,
    body: (news) => `<h1>THE HIGH SCORE HALL</h1>
<p>Send me a photo of your screen and you're in. Honor system.</p>
<table class="grid">
<tr><th>Game</th><th>Champion</th><th>Score</th></tr>
<tr><td>Star Catcher</td><td><a href="/ni/dave.ltc/">dave.ltc</a></td><td>212</td></tr>
<tr><td>Brick Party</td><td>jo</td><td>48,110</td></tr>
<tr><td>Space Lanes</td><td><a href="/ni/mazes.ltc/">mazes.ltc</a></td><td>9,950</td></tr>
<tr><td>Frog Crossing</td><td>vacant!</td><td>&mdash;</td></tr>
</table>
${news}`,
    updates: [{ min: 3_000, note: 'Space Lanes record', line: 'mazes.ltc took Space Lanes.' }],
  },
  {
    name: 'chiptune.lit', title: 'The Chiptune Jukebox', who: 'lu', rings: ['arcade'], theme: 'arcade', accent: '#00ffcc', born: 7_600,
    body: (news) => `<h1>THE CHIPTUNE JUKEBOX</h1>
<marquee scrollamount="5">NOW PLAYING: "Rain on a Gameboy" by lu * 4 channels of pure joy *</marquee>
<table class="grid">
<tr><th>Track</th><th>Length</th><th>Mood</th></tr>
<tr><td>Rain on a Gameboy</td><td>2:41</td><td>cozy</td></tr>
<tr><td>Boss Fight at the Laundromat</td><td>1:58</td><td>panic</td></tr>
<tr><td>Saturday Morning (8 bit)</td><td>3:05</td><td>cereal</td></tr>
</table>
<p>The files are MIDI and tracker modules. Your browser decides how they sound.</p>
${news}`,
    updates: [{ min: 1_500, note: 'Boss Fight at the Laundromat', line: 'New track: Boss Fight at the Laundromat.' }],
  },
  {
    name: 'mazes.ltc', title: 'Mazes by Hand', who: 'theo', rings: ['arcade'], theme: 'arcade', accent: '#ffffff', born: 6_900,
    body: (news) => `<h1>MAZES BY HAND</h1>
<p>One maze a week, drawn in a text editor. Start at S, find E.</p>
<h2>Maze #7: The Spiral</h2>
<pre>+--+--+--+--+--+--+
|S          |     |
+  +--+--+  +  +  +
|  |     |     |  |
+  +  +  +--+--+  +
|  |  |  E  |     |
+  +  +--+  +  +--+
|     |        |  |
+--+--+--+--+--+--+</pre>
<p>Stuck? <a href="#hint">Hint below.</a></p>
${news}
<p id="hint">Hint: go down first. It's always down first.</p>`,
    updates: [{ min: 2_200, note: 'Maze #7: The Spiral', line: 'Maze #7 is up.', joins: ['cool'] }],
    guestbook: [['teach.ltc', 'My students finished #7 in four minutes. Make them harder!', 1_700]],
  },

  // ------------------------------------------------ Athens: learning, writing and reading
  {
    name: 'teach.ltc', title: "Mr. Okafor's Classroom", who: 'okafor', rings: ['athens'], theme: 'lined', accent: '#c0392b', born: 10_850,
    images: ['star.svg'],
    body: (news) => `<h1>Mr. Okafor's 5th Grade Classroom</h1>
<p>Room 12, Jefferson Elementary. Parents, homework is posted here every Monday.</p>
<h2>This week</h2>
<ul>
<li>Math: page 74, problems 1 to 15 (odd ones only!)</li>
<li>Reading: two chapters of your book, and one sentence about each</li>
<li>Science: bring a leaf for Thursday</li>
</ul>
<h2>Spelling words</h2>
<p>orbit &middot; canyon &middot; harbor &middot; lunar &middot; fabric &middot; pepper</p>
<h2>Class pet</h2>
<p>Pickles the hamster says hello. He is having a big week.</p>
${news}
<p>We are learning HTML! Our lesson is at <a href="/ni/hello.lit/">Hello, World</a>.</p>`,
    updates: [
      { min: 8_200, note: 'Spelling words', line: 'New spelling words.' },
      { min: 1_400, note: 'Science: bring a leaf', line: 'Science homework is up.' },
    ],
    guestbook: [['poems.ltc', 'Thank you for teaching my grandson to love books.', 6_400], ['books.ltc', 'Pickles for president.', 2_000]],
  },
  {
    name: 'hello.lit', title: 'Hello, World! HTML in Ten Minutes', who: 'okafor', rings: ['athens'], theme: 'paper', accent: '#1d5c3a', born: 9_300,
    body: (news) => `<h1>Hello, World! HTML in Ten Minutes</h1>
<p>Every page on The New Internet is plain HTML. You can read the HTML of any page you visit, so steal like an
artist.</p>
<h2>1. Words</h2>
<pre>&lt;h1&gt;My Page&lt;/h1&gt;
&lt;p&gt;Hello! This is my page.&lt;/p&gt;</pre>
<h2>2. Links</h2>
<p>A link to another page of your site:</p>
<pre>&lt;a href="about.html"&gt;About me&lt;/a&gt;</pre>
<p>A link to someone else's site, by their name:</p>
<pre>&lt;a href="/ni/bob.ltc/"&gt;Bob's Bait Shop&lt;/a&gt;</pre>
<p>Try it: <a href="/ni/bob.ltc/">Bob's Bait Shop</a>.</p>
<h2>3. Pictures</h2>
<pre>&lt;img src="img/cat.gif" alt="My cat"&gt;</pre>
${news}
<p><a href="#top">Back to the top</a></p>`,
    updates: [{ min: 4_400, note: 'Lesson 2: links between names', line: 'Lesson 2 now covers linking to other names.' }],
  },
  {
    name: 'poems.ltc', title: 'Rain on a Tin Roof', who: 'ruth', rings: ['athens'], theme: 'paper', accent: '#7a2e2e', born: 8_600,
    body: (news) => `<h1>Rain on a Tin Roof</h1>
<p><i>Poems by Ruth, who is 81 and learned HTML from her grandson's teacher.</i></p>
<h2>November</h2>
<blockquote>The garden has gone to sleep<br>with its boots on.<br>I leave the porch light burning<br>in case it wakes.</blockquote>
<h2>The Kettle</h2>
<blockquote>It sings before it is ready,<br>the way I did<br>at nineteen.</blockquote>
<h2>Tin Roof</h2>
<blockquote>Every storm I ever loved<br>arrived like this:<br>loud, and then gone,<br>and the frogs applauding.</blockquote>
${news}
<p>Leave a note in my <a href="guestbook.html">guestbook</a>. I read every one.</p>`,
    updates: [
      { min: 5_900, note: 'The Kettle', line: 'A new poem: The Kettle.' },
      { min: 180, note: 'Tin Roof', line: 'A new poem: Tin Roof.', joins: ['cool'] },
    ],
    guestbook: [['teach.ltc', 'November made me stop and look out the window. Thank you, Ruth.', 5_500], ['hallo.ltc', 'Wunderschön. Beautiful.', 3_300], ['quilts.lit', 'The kettle one is me exactly.', 150]],
  },
  {
    name: 'hallo.ltc', title: 'Hallo aus Hamburg!', who: 'jonas', rings: ['athens'], theme: 'plain', accent: '#003399', born: 7_900,
    images: ['construction.svg'],
    body: (news) => `<center>
<h1>Hallo aus Hamburg!</h1>
<p><img src="img/construction.svg" alt="Baustelle"> <b>Baustelle / Under construction</b></p>
</center>
<p>Ich bin Jonas, 34, Hafenarbeiter und Hobbykoch. Willkommen auf meiner Homepage!</p>
<p><i>I'm Jonas, 34, I work at the port and cook for fun. Welcome to my homepage!</i></p>
<ul>
<li>Fischbrötchen: das beste Frühstück der Welt</li>
<li>My favorite site: <a href="/ni/recipes.ltc/">Grandma Rosa's Recipe Box</a></li>
<li>For the English speakers: <a href="/ni/hello.lit/">learn HTML here</a></li>
</ul>
${news}`,
    updates: [{ min: 3_800, note: 'English translation', line: 'Now in English too.' }],
  },
  {
    name: 'quotes.ltc', title: 'Quote of the Day', who: 'quill', rings: ['athens'], theme: 'paper', accent: '#2c3e7a', born: 7_200,
    body: (news) => `<h1>Quote of the Day</h1>
<blockquote>"Go confidently in the direction of your dreams. Live the life you have imagined."<br>&mdash; Henry David Thoreau</blockquote>
<h2>From the archive</h2>
<ul>
<li><a href="#twain">Mark Twain, on starting</a></li>
<li><a href="#emerson">Ralph Waldo Emerson, on the road</a></li>
<li><a href="#dickinson">Emily Dickinson, on hope</a></li>
</ul>
<p id="twain">"The secret of getting ahead is getting started." &mdash; Mark Twain</p>
<p id="emerson">"Do not go where the path may lead, go instead where there is no path and leave a trail." &mdash; Emerson</p>
<p id="dickinson">"Hope is the thing with feathers that perches in the soul." &mdash; Emily Dickinson</p>
${news}
<p><a href="#top">Top</a></p>`,
    updates: [{ min: 1_000, note: 'Thoreau for November', line: 'Thoreau for November.' }],
  },
  {
    name: 'books.ltc', title: 'The Paperback Exchange', who: 'nell', rings: ['athens', 'newcomers'], theme: 'paper', accent: '#5b3a1a', born: 6_300,
    body: (news) => `<h1>The Paperback Exchange</h1>
<p>What I'm reading, what I've finished, and what I'll trade you for it.</p>
<h2>Reading now</h2>
<p><i>Moby-Dick</i>. Page 212. The whale has not shown up yet. I have questions.</p>
<h2>Finished this year</h2>
<ol>
<li><i>Pride and Prejudice</i>: five stars, would argue with Mr. Darcy again</li>
<li><i>The Time Machine</i>: short, strange, perfect for a train</li>
<li><i>Little Women</i>: cried at the part everyone cries at</li>
</ol>
<h2>Up for trade</h2>
<p>Two copies of <i>Great Expectations</i>. Long story.</p>
${news}`,
    updates: [{ min: 2_600, note: 'Finished Little Women', line: 'Finished Little Women.' }],
  },

  // ------------------------------------------------ Heartland: home, food, pets and the lake
  {
    name: 'bob.ltc', title: "Bob's Bait Shop", who: 'bob', rings: ['heartland'], theme: 'country', accent: '#1f5f8b', born: 10_950,
    images: ['fish.svg', 'new.svg', 'anybrowser.svg'], counter: 2_048,
    body: (news, v) => `<center>
<p><img src="img/fish.svg" alt="Fish"> <img src="img/fish.svg" alt="Fish"> <img src="img/fish.svg" alt="Fish"></p>
<h1>Bob's Bait Shop</h1>
<p><b>Live bait &middot; Tackle &middot; Coffee &middot; Lake report</b><br>County Road 9, by the boat launch. Open 5 am, every day the lake is wet.</p>
</center>
<table class="box"><tr><td>
<h2>Today's lake report</h2>
<p>Water 48&deg;. Walleye biting on the north shore at dusk. Perch everywhere. Don't bother with the bay.</p>
<h2>Prices</h2>
<table class="grid">
<tr><td>Nightcrawlers (dozen)</td><td>$3.50</td></tr>
<tr><td>Fathead minnows (scoop)</td><td>$4.00</td></tr>
<tr><td>Coffee</td><td>free if you tell me a fish story</td></tr>
</table>
${v >= 3 ? '<p><img src="img/new.svg" alt="New!"> <a href="monster.html">Lake Monster Sightings</a></p>' : ''}
${news}
<p>Sign the <a href="guestbook.html">guestbook</a>. Grandma Rosa's walleye recipe is at <a href="/ni/recipes.ltc/">her recipe box</a>.</p>
</td></tr></table>
<p class="badges" align="center"><img src="img/anybrowser.svg" alt="Best viewed with any browser"></p>`,
    updates: [
      { min: 8_400, note: 'Prices for the season', line: 'Prices for the season.' },
      {
        min: 5_100, note: 'Lake Monster Sightings', line: 'The Benny page is up.', joins: ['area51'],
        adds: {
          'monster.html': `<h1>Lake Monster Sightings</h1>
<table class="box"><tr><td>
<p>Folks call him Benny. Nobody has a good picture. Here's what we've got:</p>
<ul>
<li>1987: Earl saw a hump, then two humps, then he quit drinking.</li>
<li>2003: a cigar shape over the water at dusk (sent to <a href="/ni/roswell.ltc/">The Roswell Files</a>).</li>
<li>2026: something took my whole stringer of perch. Benny or a pike. You decide.</li>
</ul>
${back}
</td></tr></table>`,
        },
      },
      { min: 1_800, note: 'Walleye on the north shore', line: 'Walleye on the north shore.', joins: ['cool'] },
      { min: 2, note: 'New MIDI file', line: 'A new MIDI file: "Loons at Dusk". Turn your speakers up.' },
    ],
    guestbook: [['recipes.ltc', 'Your coffee is better than mine. Do not tell anyone.', 7_900], ['roswell.ltc', 'Benny is real. I believe.', 4_900], [null, 'Caught a 9 lb walleye off the north shore. Thanks Bob!', 2_600], ['dave.ltc', 'The Marquee Still Works!', 1_200]],
  },
  {
    name: 'recipes.ltc', title: "Grandma Rosa's Recipe Box", who: 'rosa', rings: ['heartland'], theme: 'country', accent: '#a0302a', born: 10_100,
    body: (news) => `<h1>Grandma Rosa's Recipe Box</h1>
<table class="box"><tr><td>
<p>Fifty years of index cards, typed up by my granddaughter. Stains not included.</p>
<ul>
<li><a href="walleye.html">Pan-fried walleye</a> (for Bob)</li>
<li><a href="pie.html">Sour cream raisin pie</a></li>
<li><a href="soup.html">Sunday chicken soup</a></li>
</ul>
${news}
<p>Write me in the <a href="guestbook.html">guestbook</a> if you make one. I want to know how it turned out.</p>
</td></tr></table>`,
    pages: {
      'walleye.html': `<h1>Pan-Fried Walleye</h1><table class="box"><tr><td>
<p>Two fillets, one egg, a cup of crushed saltines, butter. Dip in egg, roll in crackers, fry in butter until golden,
three minutes a side. Lemon if you have it. Bob's fish if you can get it.</p>${back}</td></tr></table>`,
      'pie.html': `<h1>Sour Cream Raisin Pie</h1><table class="box"><tr><td>
<p>1 cup sour cream, 1 cup raisins, 3/4 cup sugar, 2 egg yolks, cinnamon. Cook until thick, pour into a baked crust,
top with meringue from the whites. Do not open the oven to peek. I'll know.</p>${back}</td></tr></table>`,
      'soup.html': `<h1>Sunday Chicken Soup</h1><table class="box"><tr><td>
<p>One chicken, two onions, three carrots, a fistful of parsley, all the time you have. Skim. Wait. Skim again.
Noodles at the end, never at the start.</p>${back}</td></tr></table>`,
    },
    updates: [
      { min: 7_700, note: 'Sour cream raisin pie', line: 'Added the pie. Finally.' },
      { min: 640, note: 'Sunday chicken soup', line: 'Sunday soup, by request.', joins: ['cool'] },
    ],
    guestbook: [['hallo.ltc', 'Made the pie. My wife cried. Danke, Rosa!', 3_600], ['bob.ltc', 'The walleye recipe is famous at the shop now.', 2_100]],
  },
  {
    name: 'garden.ltc', title: 'Zone 7 Garden Diary', who: 'mo', rings: ['heartland'], theme: 'country', accent: '#2e7d32', born: 8_700,
    body: (news) => `<h1>Zone 7 Garden Diary</h1>
<table class="box"><tr><td>
<p>Four raised beds, one stubborn fig tree, and a rabbit named Trouble who eats everything.</p>
<table class="grid">
<tr><th>Bed</th><th>Now</th><th>Next</th></tr>
<tr><td>1</td><td>garlic, just planted</td><td>harvest in July</td></tr>
<tr><td>2</td><td>kale (the rabbit won't touch it)</td><td>more kale</td></tr>
<tr><td>3</td><td>resting under leaves</td><td>tomatoes in May</td></tr>
<tr><td>4</td><td>Trouble's favorite lettuce</td><td>a fence</td></tr>
</table>
${news}
</td></tr></table>`,
    updates: [
      { min: 4_000, note: 'Garlic in', line: 'Garlic is in for the winter.' },
      { min: 350, note: 'A fence for bed 4', line: 'Ordered a fence. Sorry, Trouble.' },
      { min: 3, note: 'First frost', line: 'First frost last night. The kale loved it.' },
    ],
  },
  {
    name: 'cats.ltc', title: 'The Cats of Elm Street', who: 'june', rings: ['heartland'], theme: 'country', accent: '#8e44ad', born: 7_400,
    images: ['cat.svg'], counter: 777,
    body: (news) => `<center><h1><img src="img/cat.svg" alt="Cat"> The Cats of Elm Street <img src="img/cat.svg" alt="Cat"></h1></center>
<table class="box"><tr><td>
<p>Every cat on our street, with their opinions.</p>
<ul>
<li><b>Mittens</b> (mine): believes the mailman is a threat to the nation.</li>
<li><b>Biscuit</b> (number 14): orange, therefore one brain cell, shared with the neighborhood.</li>
<li><b>Mr. Whiskers</b> (the corner house): seventeen years old and still the boss.</li>
<li><b>Ghost</b> (nobody's): seen twice. Possibly a raccoon.</li>
</ul>
${news}
</td></tr></table>`,
    updates: [{ min: 1_300, note: 'Ghost spotted again', line: 'Ghost was seen again. Still maybe a raccoon.' }],
    guestbook: [['pixel.ltc', 'Biscuit is my spirit animal.', 900]],
  },
  {
    name: 'quilts.lit', title: 'Quilting Bee Patterns', who: 'edna', rings: ['heartland', 'newcomers'], theme: 'country', accent: '#b03a2e', born: 6_000,
    body: (news) => `<h1>Quilting Bee Patterns</h1>
<table class="box"><tr><td>
<p>The Tuesday quilting bee shares its patterns. Free to use. Send us a picture.</p>
<ul>
<li>Log Cabin, the easy way (start with a red middle)</li>
<li>Flying Geese: forty-two triangles and a lot of patience</li>
<li>Grandmother's Flower Garden: hexagons, by hand, all winter</li>
</ul>
${news}
</td></tr></table>`,
    updates: [{ min: 2_300, note: 'Flying Geese', line: 'Flying Geese, with the corners that line up.' }],
  },
  {
    name: 'cool.ltc', title: "What's Cool: Links of the Week", who: 'cool', rings: [], theme: 'plain', accent: '#cc0000', born: 9_500,
    images: ['new.svg', 'star.svg'],
    body: (news) => `<h1><img src="img/star.svg" alt="*"> What's Cool <img src="img/star.svg" alt="*"></h1>
<p>Hand-picked sites from all over The New Internet. If it made me smile, it's here.</p>
<table class="grid" border="1">
<tr><td><img src="img/new.svg" alt="New!"></td><td><a href="/ni/pixel.ltc/">Pixel's Arcade</a></td><td>a real game, right in the page</td></tr>
<tr><td></td><td><a href="/ni/poems.ltc/">Rain on a Tin Roof</a></td><td>Ruth's poems; bring tissues</td></tr>
<tr><td></td><td><a href="/ni/bob.ltc/">Bob's Bait Shop</a></td><td>the lake report and a lake monster</td></tr>
<tr><td></td><td><a href="/ni/mazes.ltc/">Mazes by Hand</a></td><td>made in a text editor</td></tr>
<tr><td></td><td><a href="/ni/recipes.ltc/">Grandma Rosa's Recipe Box</a></td><td>the pie</td></tr>
<tr><td></td><td><a href="/ni/pluto.ltc/">Pluto Is Still A Planet!</a></td><td>join the club</td></tr>
</table>
${news}
<p>Want to be cool? Sign my <a href="guestbook.html">guestbook</a> with your name.</p>`,
    updates: [
      { min: 5_600, note: 'Links of the week', line: 'New links this week.' },
      { min: 30, note: 'Pixel goes to the top', line: "Pixel's Arcade is the coolest thing this week." },
    ],
    guestbook: [['chiptune.lit', 'Put my jukebox on next week? Please?', 20]],
    rules: { signers: 'names' },
  },
];

/** Names that are held but have no site: an Under Construction page, a name just claimed, a name squatted. */
const BARE: { name: string; who: string; min: number }[] = [
  { name: 'zed.ltc', who: 'zed', min: 1_440 },
  { name: 'google.lits', who: 'carol', min: 9_400 },
  { name: 'nova.ltc', who: 'nova', min: 1 },
];

// ---------------------------------------------------------------- building

const enc = new TextEncoder();
const escapeHtml = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const fileBlob = (path: string, body: string | Uint8Array): Blob => ({
  body: typeof body === 'string' ? enc.encode(body) : body,
  contentType: contentTypeFor(path),
});

function page(title: string, body: string, extra = ''): string {
  return `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">
<html>
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<a name="top"></a>
${body}
${extra}</body>
</html>
`;
}

function newsList(lines: string[]): string {
  if (!lines.length) return '';
  return `<p><b>What's new:</b></p>\n<ul>\n${lines.map((l) => `<li>${l}</li>`).join('\n')}\n</ul>`;
}

function ringBar(name: string, rings: { id: string; title: string }[]): string {
  return rings.map((r) => `<table class="ringbar" align="center"><tr><td>
This site is a member of the <b>${escapeHtml(r.title)}</b> WebRing<br>
[ <a href="/ni/ring/${r.id}/prev?from=${name}">&lt;&lt; Prev</a> | <a href="/ni/ring/${r.id}/random?from=${name}">Random</a> |
<a href="/ni/ring/${r.id}/list">List Sites</a> | <a href="/ni/ring/${r.id}/next?from=${name}">Next &gt;&gt;</a> ]
</td></tr></table>
`).join('');
}

/**
 * A site's guestbook page, as the starter templates write one: it lists the entries the mirror has
 * (/r/ni/guestbook/<name>), each signer linked to their homepage, and says how to sign. The entries shown when the
 * page was made stay below as its own words, for a browser that can't ask the mirror.
 */
const entryRow = (e: GuestbookEntry): string =>
  `<p>${e.from ? `<b><a href="/ni/${e.from}/">${e.from}</a></b>` : '<b>Anonymous</b>'} wrote: ${escapeHtml(e.text)}</p>`;

function guestbookPage(name: string, entries: GuestbookEntry[]): string {
  return page(`Guestbook: ${name}`, `<h1>Sign My Guestbook!</h1>
<table class="box"><tr><td>
<p>Thanks for stopping by! Sign it with <b>Sign the Guestbook</b> in your browser's toolbar.</p>
<div id="entries">
${entries.slice(-3).reverse().map(entryRow).join('\n')}
</div>
${back}
</td></tr></table>
<script>
(function () {
  var box = document.getElementById('entries');
  var get = function (url) { return fetch(url).then(function (r) { return r.ok ? r.json() : Promise.reject(r); }); };
  get('/r/ni/guestbook/${name}').then(function (book) {
    box.textContent = '';
    book.entries.forEach(function (e) {
      var p = document.createElement('p'), b = document.createElement('b');
      if (e.name) { var a = document.createElement('a'); a.href = '/ni/' + e.name + '/'; a.textContent = e.name; b.append(a); }
      else b.textContent = 'Anonymous';
      p.append(b, ' wrote: ', e.message);
      box.append(p);
    });
    if (!book.entries.length) box.textContent = 'Nobody has signed yet. Be the first!';
  }, function () {});
})();
</script>`);
}

export interface WebWallet {
  /** The wallet's receive address: it owns Area 51. */
  address: string;
  /** Names the wallet holds: they aren't part of the web. */
  names: string[];
  /** The wallet's own Area 51 ring. */
  area51: { id: InscriptionId; height: number | null; number: number };
}

/**
 * Seeds the network into `s`: other people's names (with their owners and registrations), their sites with every
 * version's files, the four neighborhood webrings and guestbooks. `ids` should be the web's own, so the wallet's ids
 * stay the same with or without it.
 */
export function seedWeb(s: MockState, ids: Ids, now: number, bgGif: Uint8Array, wallet?: WebWallet): void {
  const iso = (min: number): Timestamp => new Date(now - min * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const at = (min: number) => Math.max(1, s.height - Math.round((min * 60) / s.blockSeconds));
  const people = new Map<string, string>();
  const address = (who: string) => {
    if (!people.has(who)) people.set(who, ids.address(s.network));
    return people.get(who)!;
  };
  const skip = new Set(wallet?.names ?? []);

  // the four neighborhoods, What's Cool and Newcomers
  const rings = new Map<Hood, MockRing>();
  for (const [hood, h] of Object.entries(HOODS) as [Hood, (typeof HOODS)[Hood]][]) {
    const mine = hood === 'area51' && !!wallet;
    rings.set(hood, {
      id: mine ? wallet!.area51.id : hood === 'newcomers' ? NEWCOMERS : `${ids.txid()}i0`,
      title: h.title,
      members: RING_LISTS[hood].filter((n) => !skip.has(n) || mine),
      mine,
      height: mine ? wallet!.area51.height : at(h.born),
      owner: mine ? wallet!.address : address(h.owner),
      neighborhood: h.neighborhood,
      number: mine ? wallet!.area51.number : h.number,
    });
  }
  // the wallet's newest name is in its ring too, as it was before the web
  if (wallet) rings.get('area51')!.members.splice(3, 0, ...wallet.names.filter((n) => n === 'lab.ltc'));
  s.rings = [...rings.values()];

  for (const spec of SITES) {
    if (skip.has(spec.name)) continue;
    const owner = address(spec.who);
    const regTx = ids.txid();
    s.others.set(spec.name, { owner, site: null, registrationId: `${regTx}i0`, height: at(spec.born + 30) });
    // guestbook entries, oldest first in the book: each a sign, an inscription of its signer's
    const entries: GuestbookEntry[] = (spec.guestbook ?? [])
      .map(([from, text, min]) => ({ id: `${ids.txid()}i0`, from, text, height: at(min), at: iso(min) }))
      .sort((a, b) => a.at.localeCompare(b.at));

    const root = `${ids.txid()}i0`;
    if (entries.length) {
      const r = spec.rules ?? {};
      s.guestbooks.set(root, {
        entries,
        rules: {
          id: spec.rules ? `${ids.txid()}i0` : null, signers: r.signers ?? 'anyone',
          hide: [...entries.filter((e) => r.hideText?.includes(e.text)).map((e) => e.id), ...(r.hideNames ?? [])],
        },
      });
    }
    const style = `${ids.txid()}i0`;
    s.contents.set(style, fileBlob('style.css', css(spec.theme, spec.accent)));
    const shared: Record<string, string> = { 'style.css': style };
    if (spec.theme === 'space') {
      const stars = `${ids.txid()}i0`;
      s.contents.set(stars, fileBlob('img/stars.gif', bgGif));
      shared['img/stars.gif'] = stars;
    }
    for (const img of spec.images ?? []) {
      const id = `${ids.txid()}i0`;
      s.contents.set(id, fileBlob(`img/${img}`, IMAGES[img]));
      shared[`img/${img}`] = id;
    }

    const steps: Update[] = [{ min: spec.born, note: 'First version' }, ...(spec.updates ?? [])];
    const versions: SiteVersion[] = [];
    let tree: Record<string, InscriptionId> = {};
    let listed: Hood[] = spec.rings.filter((r) => !(spec.updates ?? []).some((u) => u.joins?.includes(r)));
    steps.forEach((step, i) => {
      const commitTx = ids.txid();
      let n = 1;
      const add = (path: string, html: string) => {
        const id = `${commitTx}i${n++}`;
        s.contents.set(id, fileBlob(path, html));
        return id;
      };
      listed = [...new Set([...listed, ...(step.joins ?? [])])];
      const lines = steps.slice(1, i + 1).map((u) => u.line).filter((l): l is string => !!l).reverse();
      const ringList = listed.map((h) => rings.get(h)!).map((r) => ({ id: r.id, title: r.title }));
      const foot = `<p class="foot">${spec.counter ? `You are visitor number <span class="digits">${String(spec.counter + i * 37).padStart(6, '0')}</span>. ` : ''}` +
        `Last updated at block ${at(step.min).toLocaleString('en-US')}.</p>\n`;
      const next: Record<string, InscriptionId> = { ...shared };
      next['index.html'] = add('index.html', page(spec.title, spec.body(newsList(lines), i + 1), ringBar(spec.name, ringList) + foot));
      if (i === 0) {
        for (const [path, html] of Object.entries(spec.pages ?? {})) next[path] = add(path, page(spec.title, html));
      } else {
        for (const [path, id] of Object.entries(tree)) if (!next[path]) next[path] = id;
      }
      for (const [path, html] of Object.entries(step.adds ?? {})) next[path] = add(path, page(spec.title, html));
      if (entries.length && (i === 0 || !tree['guestbook.html'])) {
        next['guestbook.html'] = add('guestbook.html', guestbookPage(spec.name, entries.filter((e) => e.at <= iso(step.min))));
      }
      const sorted = Object.fromEntries(Object.keys(next).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a < b ? -1 : 1)).map((k) => [k, next[k]!]));
      const d = diffTrees(tree, sorted);
      versions.push({
        number: i + 1, commitId: `${commitTx}i0`, height: at(step.min), message: step.note,
        rings: listed.map((h) => rings.get(h)!.id), tree: sorted, parent: versions.at(-1)?.commitId ?? null, at: iso(step.min),
        changes: { added: d.added.length, changed: d.changed.length, removed: d.removed.length },
      });
      tree = sorted;
    });
    s.others.get(spec.name)!.site = root;
    const site: MockWebSite = { name: spec.name, title: spec.title, root, owner, versions, createdAt: iso(spec.born) };
    s.web.push(site);
  }

  for (const b of BARE) {
    if (skip.has(b.name)) continue;
    s.others.set(b.name, { owner: address(b.who), site: null, registrationId: `${ids.txid()}i0`, height: at(b.min) });
  }
}
