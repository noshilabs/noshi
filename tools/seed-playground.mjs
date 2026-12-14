#!/usr/bin/env node
// Seeds a network with demo sites for the browser to show: 24
// homepages in the spirit of 1997 in four neighborhoods, each a webring (Area 51, Arcade, Athens, Newcomers), some
// with a second or third version, the other 40 neighborhoods as empty webrings, all 44 children of one directory
// inscription the first wallet holds (the browser features a network's directory's children: docs/APP.md), each with a description and keywords that search finds, and guestbook entries
// between them, signed with names and without, two of them under their owner's rules. Everything is made with `ni`,
// from five wallets: accounts 75 to 79 of a phrase, so each site has an owner and its neighbors sign.
//
//   node tools/seed-playground.mjs --network regtest --tld seed7 --mine --out seed.json
//   node tools/seed-playground.mjs --network playground --tld ltc --out seed.json      (play coins only; then
//                                                                                     infra/playground/up.sh seed
//                                                                                     seed.json, so the playground's
//                                                                                     API says the directory's id)
//   node tools/seed-playground.mjs --dry-run                                           what it would make, nothing spent
//
// Options: --network (regtest, playground, testnet; ni's built-in servers unless NI_ORD/NI_INDEXER/NI_RPC say
// otherwise), --tld (the names' ending: `ltc` on the playground; a fresh one per regtest run keeps runs apart),
// --accounts 75-79, --ni <binary> (default: ni on the PATH), --home <dir> (the wallets' NI_HOMEs; default a new
// folder in the system's temp dir), --mine (regtest: mines what it spends, and a block every --block-ms while it
// works), --out <file> (what was made, as JSON: names, roots, versions, rings, signs, rules; nothing secret).
//
// Env: NI_ORD, NI_INDEXER, NI_RPC, NI_RPC_USER, NI_RPC_PASS (passed on to ni, never printed), NI_FEE_RATE (default 1),
// NI_SEED_PHRASE (the wallets' recovery phrase; on regtest the public test phrase when unset), NI_SEED_PASSPHRASE.
// Funds: on regtest with --mine, coinbases mined to each wallet (then 100 more blocks, so they mature); on the
// playground, the faucet. Names already held by these wallets are kept, so a run that stopped can run again.

import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const TEST_PHRASE = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const USAGE = 'usage: seed-playground.mjs --network <regtest|playground|testnet> [--tld ltc] [--accounts 75-79] ' +
  '[--ni <binary>] [--home <dir>] [--mine] [--block-ms 2000] [--out <file>] [--dry-run]';

// ---------------------------------------------------------------- what to make

/** The four neighborhoods: each a webring, owned by the first wallet. */
const RINGS = {
  area51: { title: 'Area 51', about: 'sci-fi, space and the unexplained' },
  arcade: { title: 'Arcade', about: 'games, pixels and MIDI' },
  athens: { title: 'Athens', about: 'writing, teaching and big ideas' },
  newcomers: { title: 'Newcomers', about: 'first homepages on The New Internet' },
};

/** The other neighborhoods (crates/ni-core/src/browse.rs, NEIGHBORHOODS): webrings with no sites yet. */
const MORE_HOODS = ['Heartland', 'Hollywood', 'SoHo', 'Tokyo', 'Paris', 'Lounge', 'Augusta', 'Baja', 'Bourbon Street',
  'Broadway', 'Cape Canaveral', 'Capitol Hill', 'College Park', 'Colosseum', 'Enchanted Forest', 'Eureka',
  'Fashion Avenue', 'Hot Springs', 'Madison Avenue', 'Motor City', 'Napa Valley', 'Nashville', 'Pentagon', 'Petsburgh',
  'Picket Fence', 'Pipeline', 'Rain Forest', 'Research Triangle', 'Rodeo Drive', 'Silicon Valley', 'South Beach',
  'Sunset Strip', 'Television City', 'The Tropics', 'Times Square', 'Vienna', 'Wall Street', 'Wellesley',
  'West Hollywood', 'Yosemite'];
/** What the directory inscription says: it is only ever read by people. */
const DIRECTORY_TEXT = 'The New Internet: the neighborhoods. The webrings that are children of this inscription are ' +
  'the ones the browser features.\n';

// Each site: its name's label, owner (0 to 4: the wallet), rings, its description and keywords (search finds them),
// colors, and its pages' words. `updates` are later versions: a message and what changes (a new paragraph, a new list
// item).
const SITES = [
  { label: 'stardust', owner: 0, rings: ['area51'], title: 'Stardust Observatory',
    description: 'A backyard astronomy log: what I saw through my telescope, night by night.', keywords: 'astronomy, telescope, stars, planets, meteors', colors: ['#000022', '#e0e0ff', '#ffcc00'],
    hello: 'Clear skies! Welcome to my backyard observatory', intro: ['I have an 8-inch Dobsonian, a lawn chair and a thermos of cocoa. Every clear night I write down what I saw.', 'Saturn\'s rings were tilted just right last week. The Cassini division was sharp as a pencil line.'],
    list: ['Messier objects seen: 61 of 110', 'Best night: the Leonids, 212 meteors in an hour', 'Next goal: the Horsehead Nebula (wish me luck)'],
    updates: [{ message: 'Logged M51, the Whirlpool', add: 'New: the Whirlpool Galaxy, M51, from a dark site two hours north. Two smudges, holding hands.' }] },
  { label: 'ufohunter', owner: 1, rings: ['area51'], title: 'The Truth Is Out There',
    description: 'UFO sightings sent in by visitors, with the reports and the theories.', keywords: 'ufo, aliens, sightings, mysteries', colors: ['#000000', '#33ff33', '#ffffff'],
    hello: 'Sightings, reports and things nobody can explain', intro: ['This page collects UFO sightings sent in by visitors. I don\'t say they\'re aliens. I don\'t say they aren\'t.', 'Report #14: three lights in a triangle over the grain elevator, no sound, gone in four seconds.'],
    list: ['Reports on file: 23', 'Most common shape: cigar', 'Least likely explanation: weather balloon'],
    updates: [{ message: 'Report #24 from Nevada', add: 'Report #24: a hum, a green glow and a dog that wouldn\'t stop barking. Rachel, Nevada.' }] },
  { label: 'rocketeer', owner: 2, rings: ['area51'], title: 'Model Rocketry Launch Pad',
    description: 'Model rockets we build and launch, and the ones the oak tree ate.', keywords: 'model rockets, launches, hobby, kids', colors: ['#ffffff', '#000000', '#cc0000'],
    hello: '5... 4... 3... 2... 1... LIFTOFF!', intro: ['I build and fly Estes rockets with my two kids. We have lost four rockets to the same oak tree.', 'Our record is 1,450 feet with a C6-7 engine, tracked with a borrowed altimeter.'],
    list: ['Rockets built: 17', 'Rockets recovered: 13', 'Rockets eaten by the oak tree: 4'] },
  { label: 'trekkie', owner: 3, rings: ['area51'], title: 'Starbase 47',
    description: 'An episode guide to The Next Generation, every episode rated.', keywords: 'star trek, episodes, reviews, sci-fi, tv', colors: ['#000033', '#ffcc99', '#99ccff'],
    hello: 'Live long and prosper', intro: ['An episode guide for The Next Generation, with my rating of every episode out of five photon torpedoes.', 'The Inner Light gets five. Code of Honor gets one, and I am being generous.'],
    list: ['Best episode: The Inner Light', 'Best captain: still arguing with my brother', 'Best ship: the Defiant, fight me'],
    updates: [{ message: 'Rated season three', add: 'Season three is rated! The Best of Both Worlds gets six torpedoes, the only one ever.' }] },
  { label: 'martian', owner: 4, rings: ['area51'], title: 'Red Planet Report',
    description: 'News and pictures from Mars Pathfinder and the Sojourner rover.', keywords: 'mars, pathfinder, rover, space', colors: ['#330000', '#ffddcc', '#ff9966'],
    hello: 'News from the fourth rock from the sun', intro: ['Pathfinder landed on July 4th and the little rover Sojourner is poking at rocks named Barnacle Bill and Yogi.', 'I print every new picture and tape it to my bedroom wall.'],
    list: ['Days on Mars: 83', 'Rocks with silly names: 14', 'Pictures on my wall: 41'] },
  { label: 'mulderfan', owner: 0, rings: ['area51'], title: 'Mulder\'s Basement',
    description: 'Episode notes and theories for The X-Files.', keywords: 'x-files, tv, conspiracy, episodes', colors: ['#111111', '#cccccc', '#66ff66'],
    hello: 'I want to believe', intro: ['Episode notes for every X-Files episode, with a list of clues I think the show forgot about.', 'Theory of the week: the cigarette smoking man is three different people.'],
    list: ['Episodes noted: 96', 'Clues forgotten: 12', 'Times Scully said "Mulder, it\'s me": 88'] },

  { label: 'pixelpete', owner: 1, rings: ['arcade'], title: 'Pete\'s Pixel Palace',
    description: 'Hand-drawn pixel art sprites and tiles, free to use with a link back.', keywords: 'pixel art, sprites, tiles, games, drawing', colors: ['#000080', '#ffffff', '#ffff00'],
    hello: 'Hand-made pixels, one at a time', intro: ['I draw sprites in a paint program at 300% zoom. Feel free to use them on your page, just link back here.', 'This week: a knight, a slime and a very small dragon.'],
    list: ['Sprites drawn: 140', 'Colors used: 16, always', 'Favorite: the very small dragon'],
    updates: [{ message: 'Added the castle tileset', add: 'New: a castle tileset, 32 tiles, walls and towers and a drawbridge that opens.' },
      { message: 'The dragon learned to fly', add: 'The very small dragon now has a four-frame flying animation.' }] },
  { label: 'cheatcodes', owner: 2, rings: ['arcade'], title: 'Cheat Code Central',
    description: 'Cheat codes for the SNES and the N64, tested on real consoles.', keywords: 'cheats, codes, nintendo, video games', colors: ['#000000', '#ffffff', '#ff00ff'],
    hello: 'Up, up, down, down, left, right, left, right, B, A, Start', intro: ['Every code I know for the SNES and the N64. Tested on my own consoles unless it says otherwise.', 'Send me codes and I\'ll put your name next to them.'],
    list: ['Codes listed: 312', 'Codes that are actually rumors: we don\'t talk about those', 'Most asked for: how to get Mew'] },
  { label: 'doomguy', owner: 3, rings: ['arcade'], title: 'E1M1 Fan Shrine',
    description: 'Reviews of fan-made Doom WADs, rated in chair jumps.', keywords: 'doom, wads, levels, video games, reviews', colors: ['#330000', '#ffcc00', '#ff3300'],
    hello: 'Rip and tear, but politely', intro: ['Reviews of fan-made WADs, rated by how many times I jumped out of my chair.', 'Current favorite: a level shaped like my high school.'],
    list: ['WADs reviewed: 58', 'Chair jumps, all-time: 219', 'Secret levels found: 31'] },
  { label: 'tamagotchi', owner: 4, rings: ['arcade'], title: 'My Tamagotchi Diary',
    description: 'The diary of Mochi, my virtual pet.', keywords: 'tamagotchi, virtual pet, diary', colors: ['#ffccff', '#330033', '#9900cc'],
    hello: 'Day 12: Mochi is still alive!', intro: ['This is the diary of Mochi, my Tamagotchi. She likes snacks and hates being ignored during math class.', 'She got sick twice this week. I gave her medicine. She is fine now.'],
    list: ['Age: 12 days', 'Weight: 25 g', 'Happiness: 4 of 4 hearts'],
    updates: [{ message: 'Day 19', add: 'Day 19: Mochi grew up into the one with the beak. I love her anyway.' }] },
  { label: 'midimaestro', owner: 0, rings: ['arcade'], title: 'MIDI Maestro',
    description: 'Game music and old songs, sequenced as MIDI files by hand.', keywords: 'midi, music, game music, songs', colors: ['#003300', '#ccffcc', '#66ff99'],
    hello: 'Turn your speakers up!', intro: ['I sequence MIDI versions of game music and old songs. Every file here was typed in by hand, note by note.', 'New this month: the overworld theme, with a better bass line.'],
    list: ['MIDI files: 37', 'Longest: 6 minutes 12 seconds', 'Requests waiting: too many'] },
  { label: 'rookandroll', owner: 1, rings: ['arcade'], title: 'Rook & Roll Chess Club',
    description: 'A small chess club that meets on Tuesday nights at the library.', keywords: 'chess, club, puzzles, library', colors: ['#f5f5dc', '#000000', '#8b4513'],
    hello: 'Tuesday nights at the library, all ages', intro: ['We are a small chess club that meets every Tuesday. Beginners welcome, we have spare boards.', 'Puzzle of the week: white to move and mate in three.'],
    list: ['Members: 14', 'Tournament this spring: yes', 'Snacks: bring your own'] },

  { label: 'poetrycorner', owner: 2, rings: ['athens'], title: 'The Poetry Corner',
    description: 'Haiku and short poems, one a week.', keywords: 'poetry, haiku, poems, writing', colors: ['#fffff0', '#333333', '#6633cc'],
    hello: 'Small poems, one a week', intro: ['Haiku and short poems, written on the bus and typed in at night.', 'old modem singing / a door opens to the world / my mom needs the phone'],
    list: ['Poems: 52', 'Haiku: 30', 'Limericks I\'m not proud of: 3'],
    updates: [{ message: 'A poem about rain', add: 'rain on the window / the page is still loading / I will wait for it' }] },
  { label: 'mathtutor', owner: 3, rings: ['athens'], title: 'Mr. Lee\'s Math Help',
    description: 'Math help for grades 6 to 12: lessons, practice problems and answers.', keywords: 'math, homework, fractions, lessons, school', colors: ['#ffffff', '#000066', '#0000cc'],
    hello: 'Homework help for grades 6 to 12', intro: ['I teach math at a middle school. These pages explain the things students ask me about most.', 'This week: fractions, and why you can\'t add the bottoms.'],
    list: ['Lessons: 24', 'Practice problems: 300', 'Answers: at the bottom, no peeking'] },
  { label: 'bookworm', owner: 4, rings: ['athens'], title: 'Bookworm\'s Reading List',
    description: 'Every book I read this year, with a sentence and a rating.', keywords: 'books, reading, reviews', colors: ['#faf0e6', '#2f1b0c', '#8b0000'],
    hello: 'Currently reading: The Hobbit, again', intro: ['Every book I read, with a sentence about it. I give each one a number of bookmarks out of five.', 'This year\'s goal is 50 books. I am at 31 and it is October.'],
    list: ['Books this year: 31', 'Favorite: The Hobbit (5 bookmarks)', 'Did not finish: 2 (I won\'t say which)'] },
  { label: 'latinclub', owner: 0, rings: ['athens'], title: 'Carpe Diem: Latin Club',
    description: 'A Latin club: translations, grammar and a phrase of the week.', keywords: 'latin, language, translation, classics', colors: ['#ffffff', '#4b0082', '#800000'],
    hello: 'Salvete, amici!', intro: ['We are the Latin club. We translate, we argue about grammar, and once a year we wear togas.', 'Phrase of the week: festina lente, make haste slowly.'],
    list: ['Members: 9', 'Togas owned: 11', 'Declensions memorized: all five, mostly'] },
  { label: 'stoa', owner: 1, rings: ['athens'], title: 'The Stoa: Philosophy Notes',
    description: 'Notes from a philosophy reading group, one book a month.', keywords: 'philosophy, stoics, reading group, books', colors: ['#eeeeee', '#222222', '#336699'],
    hello: 'Notes from a reading group', intro: ['A reading group that works through one book a month. This month: Marcus Aurelius, Meditations.', 'Quote we keep coming back to: you have power over your mind, not outside events.'],
    list: ['Books read: 14', 'Arguments settled: 0', 'Pots of tea: uncountable'] },
  { label: 'inkwell', owner: 2, rings: ['athens'], title: 'Inkwell Short Stories',
    description: 'Short stories under a thousand words, a new one each month.', keywords: 'short stories, fiction, writing', colors: ['#fdf5e6', '#000000', '#00008b'],
    hello: 'Stories under a thousand words', intro: ['Short stories, a new one each month. This month: the lighthouse keeper who collected lost letters.', 'Comments in the guestbook make my day.'],
    list: ['Stories: 11', 'Longest: 998 words', 'Shortest: six words, about a pair of shoes'],
    updates: [{ message: 'New story: The Night Train', add: 'New story: The Night Train, about a conductor who never punches the last ticket.' }] },

  { label: 'maya', owner: 3, rings: ['newcomers', 'athens'], title: 'Maya\'s Corner',
    description: 'My first homepage: drawing, the ocean and my cat Biscuit.', keywords: 'first homepage, cats, drawing, ocean', colors: ['#fff0f5', '#333333', '#cc3366'],
    hello: 'Hi! This is my first homepage!', intro: ['I\'m Maya. I like drawing, the ocean and my cat Biscuit. I made this page in one evening.', 'Please sign my guestbook so I know someone visited!'],
    list: ['Favorite color: teal', 'Favorite food: dumplings', 'Favorite site: Stardust Observatory'],
    updates: [{ message: 'Added a picture of Biscuit', add: 'Biscuit says hi. He is asleep on the keyboard as I type this.' }] },
  { label: 'bob', owner: 4, rings: ['newcomers'], title: 'Bob\'s Bait Shop',
    description: 'Bob\'s Bait Shop by the lake: bait, tackle and fishing reports since 1979.', keywords: 'fishing, bait, tackle, lake', colors: ['#e0ffff', '#003333', '#006666'],
    hello: 'Fresh worms, every day', intro: ['Bob\'s Bait Shop, on the road to the lake since 1979. Now on The New Internet!', 'Walleye are biting near the north dock. Bring a jacket.'],
    list: ['Nightcrawlers: $2 a dozen', 'Minnows: $3 a scoop', 'Advice: free'],
    updates: [{ message: 'Fishing report for the weekend', add: 'Weekend report: perch off the point, bass in the weeds, nothing at all near the boat ramp.' },
      { message: 'Winter hours', add: 'Winter hours: open Saturdays only, ice fishing gear in the back.' }] },
  { label: 'grandmaruth', owner: 0, rings: ['newcomers'], title: 'Grandma Ruth\'s Recipes',
    description: 'Grandma Ruth\'s home cooking: pies, dumplings and the cookies everyone asks about.', keywords: 'recipes, cooking, baking, family', colors: ['#fffaf0', '#4a2c0a', '#b22222'],
    hello: 'Recipes from my kitchen to yours', intro: ['My grandson set up this page for me. I will put my recipes here so the family stops calling at dinnertime.', 'First up: the apple pie, with the secret (it is the butter).'],
    list: ['Apple pie', 'Chicken and dumplings', 'The cookies everyone asks about'] },
  { label: 'skaterdude', owner: 1, rings: ['newcomers'], title: 'Skater Dude\'s Halfpipe',
    description: 'Tricks, scars and a backyard halfpipe.', keywords: 'skateboarding, tricks, halfpipe', colors: ['#000000', '#ff6600', '#ffff00'],
    hello: 'Ollie, kickflip, ow', intro: ['Me and my friends built a halfpipe in Jake\'s backyard. This page has our tricks and our scars.', 'New trick this week: the 50-50 grind, landed three times out of forty.'],
    list: ['Boards broken: 3', 'Tricks landed: 9', 'Band-aids used: lost count'] },
  { label: 'whiskers', owner: 2, rings: ['newcomers'], title: 'Whiskers & Mittens',
    description: 'Two cats, one homepage: Whiskers and Mittens.', keywords: 'cats, pets', colors: ['#fff8dc', '#4b3621', '#d2691e'],
    hello: 'Two cats, one homepage', intro: ['Whiskers is orange and Mittens is grey. They do not get along, except at 6 a.m. when they want breakfast.', 'Cat fact: they sleep about 15 hours a day. Mine do 20.'],
    list: ['Naps per day: many', 'Vases broken: 2', 'Times they came when called: 0'] },
  { label: 'gardengnome', owner: 3, rings: ['newcomers'], title: 'The Garden Gnome',
    description: 'A garden journal: what I planted, what came up and what the rabbits ate.', keywords: 'gardening, tomatoes, roses, vegetables', colors: ['#f0fff0', '#013220', '#228b22'],
    hello: 'Tomatoes, roses and one very patient gnome', intro: ['My garden journal: what I planted, what came up, and what the rabbits ate.', 'This year\'s tomatoes: 41 pounds from 6 plants.'],
    list: ['Tomato plants: 6', 'Rabbits: 2, named Flopsy and Trouble', 'Gnomes: 1, named Gerald'] },
];

// [site, signer (a site's label, whose name signs; null: anonymous), message]; an anonymous sign comes from the
// wallet of `by`, or the first one.
const SIGNS = [
  ['stardust', 'maya', 'Your Saturn drawing is so good! I saw it through a telescope once at camp.'],
  ['stardust', 'martian', 'Fellow sky watcher! Come see the Mars pictures on my page.'],
  ['stardust', null, 'Clear skies to you too.'],
  ['ufohunter', 'mulderfan', 'Report #14 sounds like what I saw in 1994. The triangle!'],
  ['ufohunter', null, 'it was a weather balloon. sorry'],
  ['rocketeer', 'skaterdude', 'Dude, 1,450 feet is awesome. The oak tree has good taste.'],
  ['trekkie', 'stardust', 'Five torpedoes for The Inner Light is correct.'],
  ['trekkie', 'midimaestro', 'I made a MIDI of the theme, it\'s on my page!'],
  ['martian', 'stardust', 'Sojourner is the bravest little rover. Great page!'],
  ['mulderfan', 'ufohunter', 'The smoking man theory checks out. Linking you from my page.'],
  ['pixelpete', 'tamagotchi', 'The very small dragon is so cute!! Can I use it on my page?'],
  ['pixelpete', 'doomguy', 'Nice sprites. Ever tried making a WAD texture?'],
  ['pixelpete', null, 'love the castle tiles'],
  ['cheatcodes', 'rookandroll', 'Is there a cheat code for chess? Asking for a friend.'],
  ['cheatcodes', null, 'how do u get mew'],
  ['doomguy', 'cheatcodes', 'IDDQD forever. Great reviews.'],
  ['tamagotchi', 'maya', 'Mochi is adorable!! My cat would eat her.'],
  ['tamagotchi', 'whiskers', 'Whiskers and Mittens say hello to Mochi.'],
  ['midimaestro', 'trekkie', 'The overworld theme sounds great on my Sound Blaster.'],
  ['rookandroll', 'stoa', 'Chess is philosophy with horses. See you Tuesday.'],
  ['poetrycorner', 'inkwell', 'The modem haiku made me laugh. Beautiful.'],
  ['poetrycorner', 'bookworm', 'Five bookmarks for this page.'],
  ['poetrycorner', null, 'rain on the window, yes'],
  ['mathtutor', 'latinclub', 'Thank you Mr. Lee! Fractions finally make sense.'],
  ['bookworm', 'poetrycorner', 'Read The Hobbit a third time, it gets better.'],
  ['latinclub', 'stoa', 'Festina lente is our motto too.'],
  ['stoa', 'latinclub', 'Marcus Aurelius in the original Greek next?'],
  ['inkwell', 'maya', 'The lighthouse keeper story made me cry a little.'],
  ['inkwell', 'poetrycorner', 'Six words about shoes. Genius.'],
  ['maya', 'bob', 'Welcome to the neighborhood, Maya! Worms half off for newcomers.'],
  ['maya', 'stardust', 'Thanks for the link! Biscuit is very handsome.'],
  ['maya', 'gardengnome', 'Hello from the garden next door!'],
  ['maya', null, 'cute page :)'],
  ['bob', 'grandmaruth', 'Bob, your father sold me my first fishing pole. Good to see the shop online.'],
  ['bob', 'skaterdude', 'Is there a skateboard discount?'],
  ['grandmaruth', 'maya', 'The apple pie recipe worked! My family loved it.'],
  ['grandmaruth', 'whiskers', 'Can cats have dumplings? Mine want to know.'],
  ['skaterdude', 'rocketeer', 'Wear a helmet! (Says the guy who lost four rockets to a tree.)'],
  ['whiskers', 'tamagotchi', 'Mittens looks just like my neighbor\'s cat.'],
  ['gardengnome', 'grandmaruth', 'Gerald is a handsome gnome. Try marigolds against the rabbits.'],
  ['gardengnome', null, 'Flopsy and Trouble are the best names'],
];

// Owners' guestbook rules, made after the signs (PROTOCOL.md, `guestbook`): one hides an anonymous entry (by the
// message it has here), one takes signs with names only.
const RULES = [
  ['cheatcodes', { hide: 'how do u get mew' }],
  ['maya', { signers: 'names' }],
];

// ---------------------------------------------------------------- pages

const escape = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/** A site's pages for its `n`-th version (0 is the first). */
function pages(site, name, rings, n) {
  const [bg, text, link] = site.colors;
  const added = (site.updates ?? []).slice(0, n).map((u) => u.add);
  const ringBars = site.rings.map((key) => {
    const ring = rings[key];
    const at = (what) => `/ni/ring/${ring}/${what}?from=${name}`;
    return `<table class="webring" border="2" cellpadding="4" cellspacing="0" align="center"><tr><td align="center">
<small>This site is a member of the <b>${escape(RINGS[key].title)}</b> WebRing: ${escape(RINGS[key].about)}</small><br>
[ <a href="${at('prev')}">&lt;&lt; Prev</a> | <a href="${at('random')}">Random</a> | <a href="/ni/ring/${ring}/list">List Sites</a> | <a href="${at('next')}">Next &gt;&gt;</a> ]
</td></tr></table>`;
  }).join('\n<br>\n');
  // the guestbook comes from the mirror, as text: /ni/api where the page is served by name, the
  // recursive /r/ni where it is opened as an inscription
  const script = `<script>
(function () {
  var name = '${name}';
  var q = encodeURIComponent(name);
  function get(paths) {
    if (!paths.length) return Promise.reject(new Error('no mirror'));
    return fetch(paths[0]).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .catch(function () { return get(paths.slice(1)); });
  }
  get(['/ni/api/guestbook/' + q + '?limit=5', '/r/ni/guestbook/' + q + '?limit=5']).then(function (g) {
    var list = document.getElementById('guestbook');
    list.textContent = '';
    if (!g.entries.length) { var none = document.createElement('li'); none.textContent = 'Nobody yet. Be the first!'; list.appendChild(none); }
    g.entries.forEach(function (e) {
      var li = document.createElement('li');
      var who = document.createElement('b');
      who.textContent = e.name || 'A visitor';
      li.appendChild(who);
      li.appendChild(document.createTextNode(': ' + e.message));
      list.appendChild(li);
    });
  }).catch(function () {});
})();
</script>`;
  const index = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">
<html>
<head>
<meta charset="utf-8">
<title>${escape(site.title)}</title>
<meta name="description" content="${escape(site.description)}">
<meta name="keywords" content="${escape(site.keywords)}">
<style>
body { background: ${bg}; color: ${text}; font-family: "Times New Roman", serif; margin: 24px; }
a { color: ${link}; }
h1 { font-family: Georgia, serif; }
.box { border: 3px ridge ${link}; padding: 12px; max-width: 560px; margin: 0 auto; text-align: left; }
.webring { margin-top: 12px; }
</style>
</head>
<body>
<center>
<h1>~*~ ${escape(site.title)} ~*~</h1>
<marquee width="70%" scrollamount="4">${escape(site.hello)}</marquee>
<div class="box">
${site.intro.map((p) => `<p>${escape(p)}</p>`).join('\n')}
${added.map((p) => `<p><b>NEW!</b> ${escape(p)}</p>`).join('\n')}
<ul>
${site.list.map((i) => `<li>${escape(i)}</li>`).join('\n')}
</ul>
<p><a href="about.html">About this page</a></p>
<h3>Guestbook</h3>
<ul id="guestbook"><li>Reading the guestbook...</li></ul>
<p><small>Sign it with The New Internet app, or <tt>ni guestbook sign ${name} "your message"</tt>.</small></p>
</div>
${ringBars}
<p><small>Best viewed with any browser at 800x600. Inscribed on Litecoin, version ${n + 1}.</small></p>
</center>
${script}
</body>
</html>
`;
  const about = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">
<html><head><meta charset="utf-8"><title>About ${escape(site.title)}</title></head>
<body bgcolor="${bg}" text="${text}" link="${link}" vlink="${link}">
<h2>About ${escape(site.title)}</h2>
<p>This is ${escape(name)}, a homepage on The New Internet. Every page of it is an inscription on Litecoin: it stays
up as long as the chain does, and nobody can take it down.</p>
<p>Neighborhood: ${site.rings.map((k) => escape(RINGS[k].title)).join(', ')}.</p>
<p><a href="index.html">Back to the front page</a></p>
</body></html>
`;
  return { 'index.html': index, 'about.html': about };
}

// ---------------------------------------------------------------- running ni

function fail(message) {
  console.error(`seed-playground: ${message}\n${USAGE}`);
  process.exit(2);
}

let args;
try {
  ({ values: args } = parseArgs({ options: {
    network: { type: 'string', default: 'regtest' }, tld: { type: 'string', default: 'ltc' },
    accounts: { type: 'string', default: '75-79' }, ni: { type: 'string', default: 'ni' }, home: { type: 'string' },
    mine: { type: 'boolean', default: false }, 'block-ms': { type: 'string', default: '2000' },
    out: { type: 'string' }, 'dry-run': { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
  } }));
} catch (err) {
  fail(err.message);
}
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}
if (!/^[a-z0-9]{1,20}$/.test(args.tld)) fail('--tld is 1 to 20 of a-z and 0-9');
const range = /^([0-9]+)-([0-9]+)$/.exec(args.accounts);
if (!range || Number(range[2]) - Number(range[1]) !== 4) fail('--accounts is five in a row, like 75-79');
const ACCOUNTS = [0, 1, 2, 3, 4].map((i) => Number(range[1]) + i);
if (args.mine && args.network !== 'regtest') fail('--mine is for regtest only');
const blockMs = Number(args['block-ms']);
const nameOf = (label) => `${label}.${args.tld}`;

const log = (msg) => console.error(`${new Date().toISOString().slice(11, 19)} ${msg}`);

if (args['dry-run']) {
  for (const site of SITES) {
    log(`${nameOf(site.label)} (wallet ${ACCOUNTS[site.owner]}): ${site.title}, in ${site.rings.join(' and ')}, ` +
      `${1 + (site.updates?.length ?? 0)} version(s), ${SIGNS.filter(([s]) => s === site.label).length} sign(s)`);
  }
  for (const [label, rule] of RULES) log(`${nameOf(label)}'s guestbook rules: ${JSON.stringify(rule)}`);
  log(`1 directory with ${MORE_HOODS.length} more neighborhoods as its children: ${MORE_HOODS.join(', ')}`);
  log(`${SITES.length} sites, ${Object.keys(RINGS).length + MORE_HOODS.length} webrings, ${SIGNS.length} guestbook entries, ` +
    `${RULES.length} guestbook rules; nothing spent`);
  process.exit(0);
}

const phrase = process.env.NI_SEED_PHRASE ?? (args.network === 'regtest' ? TEST_PHRASE : null);
if (!phrase) fail('NI_SEED_PHRASE is needed off regtest (a phrase for the five wallets, never printed)');
const passphrase = process.env.NI_SEED_PASSPHRASE ?? 'seed-playground';
const home = args.home ?? mkdtempSync(join(tmpdir(), 'ni-seed-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs ni for one wallet (by index 0 to 4) with --json; its answer, or an error with ni's own words.
 * @param {number} who
 * @param {string[]} argv
 * @param {{ input?: string, json?: boolean }} [opts]
 */
function ni(who, argv, { input = '', json = true } = {}) {
  const env = { ...process.env, NI_HOME: join(home, `account-${ACCOUNTS[who]}`), NI_NETWORK: args.network,
    NI_PASSPHRASE: passphrase, NI_FEE_RATE: process.env.NI_FEE_RATE ?? '1', NO_COLOR: '1' };
  delete env.NI_SEED_PHRASE;
  delete env.NI_SEED_PASSPHRASE;
  return new Promise((resolve, reject) => {
    const child = spawn(args.ni, json ? [...argv, '--json'] : argv, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      let answer = null;
      try {
        answer = json && out.trim() ? JSON.parse(out) : out;
      } catch {
        answer = null;
      }
      if (code === 0) return resolve(answer);
      const message = answer?.error ?? err.trim().replace(/^ni: /, '') ?? `exit ${code}`;
      reject(Object.assign(new Error(`ni ${argv.slice(0, 2).join(' ')}: ${message}`), { code: answer?.code ?? null }));
    });
    child.stdin.end(input);
  });
}

// regtest's node, for mining: the login stays in the environment and in the request's header
async function rpc(method, ...params) {
  const auth = Buffer.from(`${process.env.NI_RPC_USER ?? ''}:${process.env.NI_RPC_PASS ?? ''}`).toString('base64');
  const res = await fetch(process.env.NI_RPC, { method: 'POST', headers: { 'Content-Type': 'application/json',
    Authorization: `Basic ${auth}` }, body: JSON.stringify({ jsonrpc: '1.0', id: 1, method, params }) });
  const reply = await res.json().catch(() => null);
  if (!reply || reply.error) throw new Error(`${method}: ${reply?.error?.message ?? `HTTP ${res.status}`}`);
  return reply.result;
}

async function waitFor(url, height) {
  for (let i = 0; i < 600; i++) {
    const text = await fetch(url).then((r) => (r.ok ? r.text() : ''), () => '');
    const at = Number(text.trim().startsWith('{') ? JSON.parse(text).height : text);
    if (at >= height) return;
    await sleep(250);
  }
  throw new Error(`${url} did not reach block ${height}`);
}

let opTrue = null;
/** Mines blocks (to `address`, or to nobody: OP_TRUE), then waits for ord and the indexer to read them. */
async function mine(n = 1, address = null) {
  if (address) {
    await rpc('generatetoaddress', n, address);
  } else {
    opTrue ??= (await rpc('getdescriptorinfo', 'raw(51)')).descriptor;
    await rpc('generatetodescriptor', n, opTrue);
  }
  const height = await rpc('getblockcount');
  if (process.env.NI_ORD) await waitFor(`${process.env.NI_ORD}/blockheight`, height);
  if (process.env.NI_INDEXER) await waitFor(`${process.env.NI_INDEXER}/ni/api/status`, height);
  return height;
}

// a block every few seconds while the seeding runs, as the playground makes one every 30
let mining = null;
function keepMining() {
  if (!args.mine || mining) return;
  let stop = false;
  const loop = (async () => {
    while (!stop) {
      await mine(1).catch((err) => log(`mining: ${err.message}`));
      await sleep(blockMs);
    }
  })();
  mining = { stop: async () => { stop = true; await loop; } };
}

const block = () => sleep(args.mine ? blockMs * 1.5 : 30_000);

/** Runs an ni command again after a block while it waits for one (coins or a version not in a block yet). */
async function retrying(what, fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const waiting = /insufficient|not in a block|stale|wait|next block|isn't in a block|no coins|spendable|mempool|conflict/i
        .test(err.message) || ['insufficient-funds', 'stale', 'network', 'node', 'rejected'].includes(err.code);
      if (!waiting || attempt >= 12) throw err;
      log(`${what}: ${err.message}; again after a block`);
      await block();
    }
  }
}

// ---------------------------------------------------------------- seeding

const made = { network: args.network, tld: args.tld, accounts: {}, names: {}, directory: null, rings: {}, hoods: {},
  sites: {}, signs: [], rules: {} };
const save = () => args.out && writeFileSync(args.out, `${JSON.stringify(made, null, 1)}\n`);

async function wallets() {
  for (const [who, account] of ACCOUNTS.entries()) {
    mkdirSync(join(home, `account-${account}`), { recursive: true });
    let address = await ni(who, ['wallet', 'address']).then((r) => r.address, () => null);
    if (!address) {
      await ni(who, ['wallet', 'import', '--account', String(account)], { input: phrase, json: false });
      address = (await ni(who, ['wallet', 'address'])).address;
    }
    made.accounts[account] = address;
  }
  log(`wallets: accounts ${ACCOUNTS.join(', ')} in ${home}`);
}

async function fund() {
  const balances = await Promise.all(ACCOUNTS.map((_, who) => ni(who, ['wallet', 'balance'])));
  const low = balances.map((b, who) => (b.spendable < 2_000_000 ? who : null)).filter((who) => who !== null);
  if (!low.length) return log('funds: every wallet has enough');
  if (args.mine) {
    // four coinbases each, so a wallet can spend again before its change is in a block; then 100 blocks to mature
    for (const who of low) await mine(4, made.accounts[ACCOUNTS[who]]);
    await mine(100);
    return log(`funds: mined 4 coinbases each to accounts ${low.map((who) => ACCOUNTS[who]).join(', ')}`);
  }
  for (const who of low) await ni(who, ['faucet']);
  await block();
  log(`funds: play coins for accounts ${low.map((who) => ACCOUNTS[who]).join(', ')}`);
}

/** Each wallet's names, in turn; the wallets at once. */
async function names() {
  await Promise.all(ACCOUNTS.map(async (_, who) => {
    for (const site of SITES.filter((s) => s.owner === who)) {
      const name = nameOf(site.label);
      const shown = await ni(who, ['name', 'show', name]).catch(() => null);
      if (shown?.registration?.id) {
        // names sit at the wallet's inscription address, not its receive address: ask what the wallet holds
        const held = JSON.stringify((await ni(who, ['wallet', 'balance'])).inscriptions ?? []);
        if (!held.includes(shown.registration.id)) {
          throw new Error(`${name} belongs to someone else: pick another --tld`);
        }
        made.names[name] = { registration: shown.registration.id, account: ACCOUNTS[who] };
        continue;
      }
      const r = await retrying(name, () => ni(who, ['name', 'register', name, '--yes']));
      made.names[name] = { registration: r.registration, account: ACCOUNTS[who] };
      log(`${name}: claimed (${r.registration})`);
      save();
    }
  }));
}

/** The directory: a plain text inscription of the first wallet. Its id is what a release pins for this network. */
async function directory() {
  if (made.directory) return;
  const file = join(home, 'directory.txt');
  writeFileSync(file, DIRECTORY_TEXT);
  const r = await retrying('the directory', () => ni(0, ['inscribe', file, '--yes']));
  made.directory = r.inscriptions[0].id;
  log(`directory: ${made.directory}`);
  save();
  await block();
}

/**
 * Every neighborhood, a child of the directory. Each child spends the directory, so each waits for the one before it
 * to be in a block.
 */
async function rings() {
  const create = async (title, members) => {
    const r = await retrying(title, () => ni(0, ['ring', 'create', title, ...members.flatMap((m) => ['--member', m]),
      '--parent', made.directory, '--yes']));
    log(`webring ${title}: ${r.ring}, ${members.length} members`);
    await block();
    return r.ring;
  };
  for (const [key, ring] of Object.entries(RINGS)) {
    if (made.rings[key]) continue;
    made.rings[key] = await create(ring.title, SITES.filter((s) => s.rings.includes(key)).map((s) => nameOf(s.label)));
    save();
  }
  for (const title of MORE_HOODS) {
    if (made.hoods[title]) continue;
    made.hoods[title] = await create(title, []);
    save();
  }
}

/** Each site's first version, pointed at by its name in the same plan, then its later versions. */
async function sites() {
  await Promise.all(ACCOUNTS.map(async (_, who) => {
    for (const site of SITES.filter((s) => s.owner === who)) {
      const name = nameOf(site.label);
      const dir = join(home, 'sites', site.label);
      mkdirSync(dir, { recursive: true });
      const versions = [{ message: 'My new homepage!' }, ...(site.updates ?? [])];
      const record = (made.sites[name] ??= { owner: ACCOUNTS[who], root: null, versions: [], rings: [] });
      for (let n = record.versions.length; n < versions.length; n++) {
        for (const [path, body] of Object.entries(pages(site, name, made.rings, n))) writeFileSync(join(dir, path), body);
        const ringArgs = site.rings.flatMap((key) => ['--ring', made.rings[key]]);
        const nameArgs = n === 0 ? ['--name', name] : [];
        // what the site says of itself, in its root's metadata: written once, with the root
        const aboutArgs = n === 0 ? ['--description', site.description] : [];
        const r = await retrying(`${name} v${n + 1}`, () => ni(who, ['site', 'publish', dir, '-m', versions[n].message,
          ...ringArgs, ...nameArgs, ...aboutArgs, '--yes']));
        record.root = r.root;
        record.versions.push(r.commit);
        record.rings = site.rings.map((key) => made.rings[key]);
        log(`${name}: version ${n + 1} (${r.commit})`);
        save();
        if (n + 1 < versions.length) await block();
      }
    }
  }));
  await block();
}

async function signs() {
  // the signers' wallets at once, each signing in turn
  const bySigner = new Map();
  SIGNS.forEach(([siteLabel, signer, message], i) => {
    const who = signer === null ? i % ACCOUNTS.length : SITES.find((s) => s.label === signer).owner;
    if (!bySigner.has(who)) bySigner.set(who, []);
    bySigner.get(who).push({ siteLabel, signer, message, i });
  });
  const done = new Set(made.signs.map((s) => s.i));
  await Promise.all([...bySigner].map(async ([who, list]) => {
    for (const { siteLabel, signer, message, i } of list) {
      if (done.has(i)) continue;
      const site = nameOf(siteLabel);
      const from = signer === null ? [] : ['--from', nameOf(signer)];
      const r = await retrying(`sign ${site}`, () => ni(who, ['guestbook', 'sign', site, message, ...from, '--yes']));
      made.signs.push({ i, id: r.sign, site, from: signer === null ? null : nameOf(signer), account: ACCOUNTS[who],
        message });
      log(`${site}'s guestbook: signed by ${signer === null ? 'someone' : nameOf(signer)}`);
      save();
    }
  }));
}

/** The owners' rules (RULES): a `guestbook` op, a child of the site's root, inscribed by the site's owner. */
async function rules() {
  for (const [label, rule] of RULES) {
    const name = nameOf(label);
    if (made.rules[name]) continue;
    const op = { p: 'ni', op: 'guestbook' };
    if (rule.hide) {
      op.hide = made.signs.filter((s) => s.site === name && s.from === null && s.message === rule.hide).map((s) => s.id);
    }
    if (rule.signers) op.signers = rule.signers;
    const file = join(home, `rules-${label}.json`);
    writeFileSync(file, JSON.stringify(op));
    const owner = SITES.find((s) => s.label === label).owner;
    const r = await retrying(`${name}'s rules`, () => ni(owner, ['inscribe', file, '--parent', made.sites[name].root,
      '--content-type', 'application/json', '--yes']));
    // as a mirror's guestbook answer has its rules
    made.rules[name] = { id: r.inscriptions[0].id, signers: op.signers ?? 'anyone', hide: op.hide ?? [] };
    log(`${name}'s guestbook rules: ${r.inscriptions[0].id}`);
    save();
  }
}

try {
  if (args.out && existsSync(args.out)) {
    const was = JSON.parse(readFileSync(args.out, 'utf8'));
    // a run goes on only from its own list: another network's or ending's would skip what this one hasn't made
    if (was.network !== args.network || was.tld !== args.tld) {
      throw new Error(`${args.out} is a run on ${was.network} with .${was.tld}: pick another --out`);
    }
    Object.assign(made, was);
  }
  await wallets();
  await fund();
  keepMining();
  await names();
  await block();
  await directory();
  await rings();
  await sites();
  await signs();
  await block();
  await rules();
  await block();
  save();
  log(`done: ${Object.keys(made.sites).length} sites, ${Object.keys(made.rings).length} webrings, ` +
    `${made.signs.length} guestbook entries, ${Object.keys(made.rules).length} guestbook rules` +
    `${args.out ? `, in ${args.out}` : ''}`);
} catch (err) {
  log(`stopped: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mining?.stop();
}
