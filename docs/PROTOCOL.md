# NI protocol v0 (draft)

Everything is an inscription on Litecoin. Data is JSON; pages are HTML/JS/CSS; history is parent → child. There are no
signatures and no server state: **only whoever holds an inscription can create its children** (ord's parent/child rule),
so "child of X" means "authorized by X's owner". Every rule is deterministic, so any indexer on the same chain reaches the
same state.

Draft for discussion: nothing is final until the first registration is inscribed.

One test decides where a thing goes: **a page on any ord gateway must be able to read it.** An inscribed page sees an
inscription's body (`/content/<id>`) and what ord's recursive endpoints say (`/r/…`), and nothing else: not its
metaprotocol, not its properties. So what makes an op valid is in its body, and what a root says of its site is in its
metadata (`/r/metadata`). Ops are JSON for the same reason: a page reads one with `JSON.parse`, where metadata comes
to it as hex-encoded CBOR that takes a decoder.

## Envelope

An op is an inscription with content type `application/json` (or `text/plain`) whose body is a JSON object with
`"p": "ni"` and an `"op"`; a name is the one exception, a `text/plain` inscription that is the name alone (`name`,
below). Unknown ops and unknown fields are ignored. Order is ord's inscription order (block height, then position in
the block). Unbound inscriptions have no owner and are ignored.

Wallets also set ord's metaprotocol field (tag 7) to `ni` on every op they inscribe, so ord lists them as `ni`
inscriptions and an indexer can skip everything else without parsing JSON. A name carries no tag: it is a plain-text
inscription like `.sats` and `.lits` names. The tag is a courtesy, not a rule: an op without it counts the same. It
can't be a rule, because no recursive endpoint says an inscription's metaprotocol: a site's router page on a plain
gateway couldn't tell an op that counts from one that doesn't, and would disagree with the index.

An op is the inscription's own body, as ord serves it: decoded if it is brotli or gzip encoded (any other encoding
means it is not an op), and at most 1 MiB once decoded. An inscription with a delegate is not an op. Every inscription
counts, from Litecoin's first on: there is no activation height, because a name's first inscription holds it however
old it is (`name`). So an indexer reads the whole chain, as ord does.

The body has to parse the same way in every language, so a few things JSON parsers disagree on are ruled out
(ni-protocol's `test/vectors.json` has a case for each):

- **Encoding**: exactly `br` or `gzip`. A br body is one stream (RFC 7932, no large window) and a gzip body one member
  (RFC 1952, with valid CRCs), each ending where the body ends: no second member, no trailing bytes.
- **Text**: UTF-8, without a byte order mark.
- **JSON**: at most 32 levels deep (the op object is level 1), no escaped lone surrogate (`"\ud800"`) and no number
  too big for a double (`1e400`, or anything that rounds past the largest one, as JavaScript's `Number` rounds),
  anywhere in the op, unknown fields included. Of duplicate keys, the last one counts.
- **Whitespace**: names and content types are trimmed of what JavaScript's `trim()` removes, and nothing else.

The protocol charges nothing: an op is an ordinary inscription, and inscribing one costs what any inscription
costs, the network fee and the postage that stays with it.

### What ord does for us

Checked in ord 0.29.1's indexer (`src/index/updater/inscription_updater.rs`); ord-litecoin, which ordinalslite.com runs,
has the same rules.

- **Children**: an inscription's parent tag (tag 3, repeatable) only counts when that parent is spent in the same
  reveal transaction. So a child proves its parent's holder made it, and nobody else can add one.
- **Collections**: ord calls any inscription with children a collection. Its `/collections` page sorts them by newest
  child, which makes it a "recently updated sites" list. ord leaves out hidden parents.
- **Hidden**: ord hides JSON, JavaScript, CSS, plain text, CBOR and inscriptions with a metaprotocol from its lists. Ops
  are JSON, so they stay out of the way. A site root should be HTML so that it shows up.
- **Galleries** (ord 0.23+): a list of inscriptions with titles, in tag 17 (CBOR). The tag is odd, so older indexers
  ignore it and the inscription stays valid. ordinalslite.com has no galleries, and no recursive endpoint returns them, so
  nothing in the protocol depends on them.
- **Litecoin is past ord's jubilee** (block 2,608,704). A child's envelope sits after its parent's input, and batches put
  several envelopes in one input. Before the jubilee both were cursed; now they get ordinary numbers and the `vindicated`
  charm.
- **Recursion that every Litecoin gateway serves**, ordinalslite.com included: `/content/<id>`, `/r/children/<id>` and
  `/r/children/<id>/inscriptions` (with heights), `/r/parents/<id>`, `/r/inscription/<id>`, `/r/metadata/<id>` and
  `/r/blockheight`. ordinalslite.com has no sat index, so `/r/sat` returns 404 there.

## Ops

### `name`: register a name

A `text/plain` inscription whose body is the name alone:

```
alice.ltc
```

- A name is `label.tld`. A label is any text without a dot or a barred character, as ordinals' other names are
  (`.sats`, `.lits`): letters of any script, digits, emoji, punctuation (`maya.ltc`, `münchen.ltc`, `😀.ltc`). Barred:
  whitespace, control characters (Cc), U+180E, U+200B, U+2060, the direction controls U+202A–202E and U+2066–2069, and
  `/ \ @ ? # : % " < >` and the backtick, which mean something in an address or markup. The zero-width joiner is
  allowed: emoji are made of it. The body is trimmed (Whitespace, above) and lowercased one character at a time
  (each character's own Unicode lowercase, so no implementation depends on context such as Greek's final sigma); anything more,
  a second word or line included, and it is not a name. At most 255 bytes of UTF-8. Look-alikes in other scripts are
  names of their own, and punycode (`xn--…`) is text like any other, not decoded. (Changed 2026-11-13 from ASCII
  only, by the maintainers' decision; mainnet has no names of ours yet.) Content type parameters (`text/plain;charset=utf-8`) and encodings are as for any op.
- **Any TLD ICANN hasn't delegated**: `.ltc`, `.litecoin`, `.anything`, but not `.com`, `.app` or `.xn--p1ai`, so a
  name never stands for a real domain. The list is IANA's `tlds-alpha-by-domain.txt`, pinned in ni-protocol
  (`ICANN_TLDS`, version 2026110900), so every indexer agrees. A TLD ICANN delegates later takes no name away: only a
  new protocol version takes a new list.
- **First is first**: a name's first valid inscription in ord's order (its sequence number: block, then position in
  the block, then the envelope) registers it for good, however old it is; later ones don't count. Litecoin's `.lits`
  names and Bitcoin's `.sats` names work the same way.
- The owner is whoever holds the registration inscription. To transfer, send it (any wallet or marketplace).
- No reserved names, no protocol fee. Everything else that takes a name (a ring's members, a sign's name, a
  guestbook's `hide`) takes it by the same rule.

**Copying from the mempool**: a reveal shows its name before it is in a block, so someone watching could inscribe
the same name with a higher fee and be mined first. noshi's wallet sends the reveal once its commit is in a block
(apps/desktop/src-tauri/src/follow.rs), which hides nothing from that watcher: the window is the reveal's own wait for
a block, about 2.5 minutes on Litecoin. `.lits` and `.sats` names live with the same risk. Earlier drafts hid the name
behind a commit mined a block before its reveal; that was dropped, as a second rule beside the name inscriptions
already on Litecoin.

### `set`: point a name

A **child** of the name's registration:

```json
{"p":"ni","op":"set","site":"<inscription id>","records":{"ltc":"ltc1p…","btc":"bc1p…","avatar":"<id>"}}
```

- The newest valid `set` wins and replaces all earlier records (no merging).
- `site` is a site root (the name then follows every upgrade) or any inscription (pinned). Bitcoin inscription ids are
  allowed; they resolve through the mirror's `--proxy`.
- Records survive a transfer until the new owner inscribes a new `set`.

### `commit`: a version of a site (on-chain git)

A site is a root inscription plus `commit` **children** of it. The root is normally the router page, so opening the root
id on any ord gateway shows the newest version; any inscription can be a root.

```json
{"p":"ni","op":"commit",
 "tree":{"index.html":"<id>","about.html":"<id>","css/site.css":"<id>","img/me.gif":"<id>"},
 "parent":"<previous commit id>",
 "message":"add guestbook link",
 "rings":["<ring id>"]}
```

- `tree` maps paths to inscription ids (git's blobs). Files are ordinary inscriptions: new ones are inscribed alongside
  the commit, and anything already on-chain (yours, anyone's, Litecoin or Bitcoin) can be reused.
- **Same-transaction ids**: a tree value may be `i<n>`, meaning inscription `n` of the commit's own transaction
  (`<commit txid>i<n>`). A commit can't name the full ids of files inscribed next to it, because a transaction's id
  depends on the envelope that holds the commit. With `i<n>`, files and commit go into one reveal, so a version appears
  whole or not at all.
- The tree is the whole site every time, not a diff; unchanged files keep their old ids. Paths are relative, without a
  leading `/`, `.` or `..` segments, `\`, `?`, `#` or `%`, and at most 255 bytes long. A tree has 1 to 1,000 entries.
- `index.html` is the entry page. Paths are relative, so `<a href="about.html">` just works.
- HEAD is the newest valid `commit` child of the root. `parent` is a note for readers: no rule reads it, and ord's
  order already says which version came before (Open questions, 8).
- **Pins**: `@n` or `?v=n` is version n, where 1 is the first valid commit. `@h<height>` or `?h=<height>` is the newest
  commit at or below that block height: the site as it looked then.
- Only commits should be children of a root, and the owner's rarer `guestbook` ops. Files have no parent, so HEAD is
  the root's newest child or close to it, and `/r/children` stays short.
- Only the root's holder can commit. Selling the root sells the site and its history.

**Why children and not reinscriptions**: a reinscription (a new inscription on the root's sat) also works as "the newest
version", but finding it needs a sat index, which ordinalslite.com doesn't have. Each update would also mean sending the
root to yourself. Children work on every gateway, and ord checks who made them. A **delegate** won't do either: it is
fixed when inscribed, so it can't move to a newer version.

### `ring`: a webring

```json
{"p":"ni","op":"ring","title":"Area 51","members":["alice.ltc","bob.com","<site root id>"]}
```

- The ring is its first inscription. Its owner edits membership with `ring` children (the newest wins; full list every
  time). A `ring` op that is a child of a ring is always an update, never a new ring.
- A site shows the ring bar for the rings listed in its HEAD commit. It's in the ring when both sides list each other.
  A site whose HEAD lists a ring that doesn't list it is asking to join: mirrors show the ring's owner these requests.

### `sign`: sign a site's guestbook

```json
{"p":"ni","op":"sign","site":"<site root id>","name":"bob.ltc","message":"Love the stars! Come see my aquarium."}
```

- Anyone can sign any site's guestbook. A `sign` is the signer's own inscription, not a child of the site, so it needs
  nothing from the site's owner. (Signing as in a guestbook: no cryptographic signature, as everywhere here.)
- `site` is the site's root id. The guestbook belongs to the site, not to a name: it stays when a name points
  elsewhere, and goes with the root when the site is sold.
- `message` is plain text: 1 to 280 characters (code points). Line feeds are allowed; other control characters
  (U+0000–U+001F but U+000A, U+007F–U+009F) and the bidirectional controls (U+202A–U+202E, U+2066–U+2069) are not, so
  an entry shows the same in a terminal, a list and a page. Clients show it as text, never as HTML.
- `name` (optional) says who signed. It counts only when the sign is a child of that name's registration: only
  the name's holder can make one, as with `set`, so that is the proof. A sign whose name isn't proved counts as
  anonymous.
- **Time**: the block's. Entries are in ord's order, and each has its block's height and timestamp
  (`/r/inscription/<id>` on any gateway). A sign carries no clock of its own: a time the signer writes proves nothing.
- **What counts**: a site's guestbook is every valid `sign` whose `site` is its root (Envelope: bound, no delegate,
  any height), minus what the owner's rules leave out. There is no limit per signer and no protocol fee.

#### `guestbook`: the owner's rules

A **child** of the site root, so only the root's holder can make one:

```json
{"p":"ni","op":"guestbook","hide":["<sign id>","spam.ltc"],"signers":"names"}
```

- The newest valid `guestbook` child of the root wins and states every rule, like a ring's update.
  `{"p":"ni","op":"guestbook"}` puts the defaults back.
- `hide`: at most 1,000 entries, each a sign's id (that entry) or a name (every sign that proves it).
- `signers`: `anyone` (the default), `names` (only signs that prove a name) or `nobody` (closed: no sign counts, and
  clients offer no Sign Guestbook).
- The rules apply to every sign, earlier ones included, so a guestbook is always as its owner says now. Hidden signs
  stay on-chain like everything else; mirrors leave them out.

#### Spam

Every sign costs its signer about 400 litoshis in fees at 1 lit/vB, plus the postage it keeps (at least the dust
limit, 3,300 litoshis; 10,000 by default). A flood costs the flooder per entry, and the owner answers with one small
inscription:

- one `guestbook` op hides up to 1,000 entries, and a name in `hide` hides every entry of that name;
- `names` turns away every anonymous sign, old and new. Each entry then needs a name, which takes a claim in two
  steps, and one line of `hide` hides it for good;
- `nobody` closes the guestbook.

Indexers apply exactly these rules, so every mirror shows the same guestbook. Wallets check them before spending, and
refuse a sign that wouldn't count.

## Publishing (what the wallet does)

One version is one commit transaction and one reveal transaction:

```
reveal inputs    0: the root's UTXO (the parent)         1: the commit output (all envelopes, one per inscription)
reveal outputs   0: the root, back to its holder,        1: one output for every new inscription: the commit (i0),
                    same value, so it stays at offset 0     then the files (i1, i2, …), one sat apart
```

- Inscription 0 is the `commit` op, with the root as parent. The new files follow as 1, 2, …, in tree order, without
  parents. Each envelope after the first has a pointer to its sat.
- One output holds the whole version: one postage (10,000 litoshis by default) however many files there are.
  Litecoin's dust limit is ten times Bitcoin's (measured: 3,300 litoshis for a taproot output), so an output can't
  hold less.
- The first version also needs the root: one reveal inscribes it, and the next reveal spends it as the parent. Both can
  go out together, and if the first fails, the second fails with it.
- A `set` works the same way, with the name's registration as the parent, and so does a `sign` with a name. A
  `guestbook` op has the site root as its parent. An anonymous `sign` has none: its reveal spends only the commit
  output, into the one output the signer keeps.
- The wallet never spends a UTXO that holds inscriptions or runes, except a parent, and then in this layout only.

At Litecoin's usual 1 litoshi per vbyte, a 20 KB version costs about 5,000 litoshis in fees plus the postage.

### Dublin Core: what a root says of its site

A site's root may say what the site is in ord's own metadata field (tag 5, CBOR), which every gateway serves at
`/r/metadata/<root>`. It is a map with text keys, and the keys are Dublin Core's: `title`, `creator`, `description`,
`subject`, `type` (`site` or `app`), `relation`, `license` and `language`, each a text. Other keys are left alone.

- A root never changes, so neither does what it says: it is the site's name for good, as a book's title page is.
  What changes with each version is the front page's own `<title>` and `<meta>`.
- The wallet writes `title` (the first version's front page's `<title>`, unless one is given), `description` (when
  one is given) and `type` (`site` unless `app` is given), in the order `description`, `title`, `type`, so both
  wallets write the same bytes. It refuses to add any of it to a root that is inscribed already.
- Our index keeps `title`, `description`, `subject` and `type` with a site's first version (the first of a key
  counts; cleaned as a page's text is, but as written, with no entities; a `type` that is neither `site` nor `app`
  is none). The other keys are read where they are, at `/r/metadata/<root>`.
- **Why not ord's own title**: ord has a title with a meaning of its own, in an inscription's properties (tag 17), and
  shows it on the inscription's page. No recursive endpoint returns properties, and ordinalslite.com's ord is from
  before them, so a page couldn't read a title kept there. The metadata is what every gateway serves (Open
  questions, 7).
- **`type`'s values are this protocol's**, `site` and `app`. Dublin Core asks for a controlled vocabulary there and
  offers DCMI's as one; DCMI's has no word for a website (its nearest are `Text`, `InteractiveResource` and
  `Software`).
- A root without metadata, or with metadata that isn't a map, says nothing, and the site is read from its front
  page, as before.

## Collections and galleries

- **Sites are ord collections**: a root with its commits. Up-to-date ord explorers list recently updated sites first,
  with no extra work.
- **Galleries** suit lists of things that already exist: directories, neighborhoods, webrings, "What's Cool!". A gallery
  is an HTML page whose tag-17 list names the site roots, titled by name, so it shows up in ord's `/galleries`. It is
  optional for explorers. The protocol data stays in the JSON ops.

## Resolution

```
alice.ltc/about.html
  name     first inscription of "alice.ltc"        → registration R
  records  newest `set` child of R                → site root S
  version  newest `commit` child of S (@n, @h<height>) → commit C
  file     C.tree["about.html"], with i<n> read as C's txid + i<n> → inscription F → /content/F
```

On a mirror (our ord fork, or ni-indexer next to any ord), `GET /ni/alice.ltc/about.html` serves F's content, so
relative links work. Pins go after the name (`/ni/alice.ltc@2/`, `/ni/alice.ltc@h3201515/`), and a site root's id
works in place of a name. `/ni/api/name/alice.ltc` and `/ni/api/site/<S>` return the JSON; our ord fork also serves it
to inscribed pages at `/r/ni/name/alice.ltc` and `/r/ni/site/<S>`. The `/r/ni/…` paths are this mirror's own, not ord's:
ord promises to keep its recursive endpoints and says nothing of these, and a gateway without the index answers 404
for them. A page may use them and may never need them (On a gateway without the index).

A site's guestbook is `/ni/api/guestbook/<name or S>` (and `/r/ni/guestbook/…` for inscribed pages): newest first,
100 entries a page (`?limit=` up to 1,000, `?before=<sign id>` for the page after it).

```
{ "site": "<S>", "name": "alice.ltc" | null,
  "rules": { "id": "<newest guestbook op>" | null, "signers": "anyone", "hide": [] },
  "entries": [{ "id": "<sign id>", "height": 24512, "time": 1793472600, "name": "bob.ltc" | null, "message": "…" }],
  "count": 12, "hidden": 2, "more": false }
```

An entry's `name` is the proved one (null: anonymous) and `time` its block's (Unix seconds). `count` is how many
entries the rules let through, `hidden` how many they leave out, and `more` says there are older ones. A name that
doesn't point at a site, or an id that isn't an inscription, is a 404.

On a plain ord gateway, open `/content/<S>`: its router finds the newest commit through `/r/children/S` and shows
`index.html`. `?p=about.html` shows another file, and `?v=n` or `?h=<height>` pin a version (gateways ignore query
strings; the router reads them).

Mirrors also answer what a browser asks, all from the chain (packages/indexer/README.md, API): what's new (sites,
versions, webrings), every webring with its sites, a site's neighbors in each and links to them, the sites asking to
join a ring, a random site, and search (below). A ring is asked for by its id or its inscription number. A page with
nothing to serve is a 404 that says why: the name is free, has no site, or the site has no such version
or page.

### Search

`/ni/api/search?q=<words>` finds names, sites and webrings. Every mirror reads a page and matches words the same way:

- **What a site says** is what its root's metadata says (Dublin Core, above): its `title`, its `description`, and
  its `subject` as the keywords. Each one the root doesn't give is read from its HEAD's `index.html` (a delegate's content for its own, as `/content/` serves
  it), once, when that version is indexed: if it is HTML (`text/html`, any parameters), the first 64 KiB of the body,
  decoded as UTF-8 with invalid bytes replaced, give
  - its **title**: the text of the first `<title>` (`<title` followed by whitespace, `/` or `>`) up to `</title`;
  - its **description** and **keywords**: the `content` of the first `<meta>` whose `name` is `description` (or
    `keywords`), in any case. Attributes are read as HTML writes them: in any order, quoted with `"` or `'` or not at
    all, and the first of an attribute in a tag counts. The first such tag counts even when its content is empty.

  Each is then cleaned: `&amp; &lt; &gt; &quot; &apos; &nbsp;` and numeric references decoded, control and
  bidirectional characters (U+0000–U+001F, U+007F–U+009F, U+202A–U+202E, U+2066–U+2069) treated as spaces, spaces
  collapsed and trimmed, and at most 128 characters for a title, 256 for the others; nothing left means none.
- **The words** `q` are trimmed and ASCII-lowercased, 1 to 64 characters. A text's words are its ASCII-lowercased
  pieces between ASCII spaces and punctuation (`Ruth's home-cooking` is `ruth`, `s`, `home`, `cooking`).
- **Names** match when they start with `q`, then when they hold it elsewhere, each alphabetically.
- **Sites** match by their title when it holds `q` (ASCII case aside), else by their description, else by their
  keywords, when each word of `q` begins one of its words (`cook pie` finds "Home cooking and pies"). Title matches
  come first, then description, then keywords, each newest HEAD first; each says which one matched (`match`), and
  its `type` when its root gives one.
- **Webrings** match when their newest title holds `q`, newest ring first.

### On a gateway without the index

A site's files are ordinary inscriptions, so any ord gateway serves them, and the router page finds a site's newest
version with ord's own `/r/children`. What a plain gateway doesn't have is this protocol's index: `/r/ni/*` and
`/ni/api/*` answer 404 there. Pages must degrade quietly: a guestbook box, a webring bar or a "last updated" line
that asks the index stays hidden when both paths fail, with no error shown. The wallet's templates do
(packages/sites `test/template.test.js` runs them against a gateway without the index).

## Site hosts

A name's site can have an origin of its own, so that its storage and cookies are nobody else's. The host label is the
name with its dot as a hyphen, `maya.ltc` → `maya-ltc`: with exactly one hyphen, it reads back one way only. A name
with a hyphen of its own (punycode included), or whose label would pass 63 characters, is `h--` and the base32
(RFC 4648, lowercase, no padding) of the name's SHA-256, which a mirror looks up among its names. ni-protocol has both
ways (`siteHost` and `hostName`; `site_host` and `host_name`), and its vectors the cases.

A mirror with a domain for sites (`--sites-domain`, off by default) serves `https://<label>.<domain>/` as that name's
newest version: its files from `/`, ord's `/content/` and `/r/` (recursive pages work as on one origin), the mirror's
`/ni/api/` and ring links, and `/.ni/frame`, a page that holds the site in a frame for a browser's chrome and tells it
the site's path. Nothing else of the mirror is there, and no cookie. Whatever `/content/` and `/r/` serve there is sent
with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-modals`: any inscription can be
opened at a site's `/content/<id>`, so it runs in an empty origin of its own and can't read or write the site's
storage. Instead of ord's policies, whose `'self'` and `*:*/r/` mean nothing in an empty origin, it gets one that names
the host: `default-src https://<label>.<domain>/content/ https://<label>.<domain>/r/ 'unsafe-eval' 'unsafe-inline'
data: blob:`. So its scripts, images and fetches of the host's `/content/` and `/r/` still work, as from no origin.
`/ni/<name>/` on the mirror redirects to it; pins and root ids stay on the mirror. The domain must be a registrable
domain of its own, apart from the explorer's and any wallet's, with a wildcard certificate, and on the Public Suffix
List (as `github.io` is) before sites go there: until then a site's script can set a cookie for the whole domain, which
every other site's host then receives.

## Names are not DNS

No NI name ends in a TLD ICANN has delegated (`name`), so `google.com` can't be one, and an NI name never stands for a
website. Clients still show NI names in their own namespace (for example `ni://alice.ltc`, or with a chain badge), so a
name can't pass for a domain in a browser's address bar.

## Open questions

1. Unicode and emoji names (popular on `.sats`), or ASCII plus punycode only (no look-alikes)? **The maintainers want
   Unicode and emoji (2026-11-13); a rule is drafted and waits for review.**
2. Squatting: only the inscription fee, or a burn that depends on name length? **Decided 2026-11-13: the fee only.**
3. Subnames (`blog.alice.ltc`) issued by the owner as children?
4. Ops inside inscription metadata (CBOR) as well as JSON bodies, so a site root can be a page and an op at once?
5. Capacity: a 1.44 MB "floppy" per site, enforced by clients only (the wallet refuses more) or as a validity rule
   (the indexer would then have to sum file sizes)? **Decided 2026-11-13: neither; no limit but Litecoin's own.**
6. Galleries on commits, so explorers list a version's files. That needs a second transaction per version, because a
   gallery can't use `i<n>`.
7. Should the wallet also write a root's title as ord's own (properties, tag 17), so ord's pages show it? The
   protocol would still read the metadata: it costs the title's bytes a second time.
8. Drop a commit's `parent`? No rule reads it.

Answered: earlier plain-text name inscriptions count as first registrations, and there is no activation height
(`name`, 2026-11-09).
