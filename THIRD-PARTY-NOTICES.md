# Third-party notices

noshi's own code and writing are under the MIT license in [LICENSE](LICENSE). Some parts of this repository were made
by other people and keep their own terms. They are listed here by folder, with where each came from and what its
license asks. Where a license must travel with the files, a copy is beside them or in [`licenses/`](licenses).

Dependencies that npm, pnpm or Cargo download (listed in the lockfiles) are not copied into this repository and are
not listed here; each carries its own license.

## Code

### The wallet extension: `extension/`

noshi wallet started from UniSat's wallet (`unisat-wallet/wallet` at upstream `58b11dd4`, extension v1.8.4), under
the MIT license. Its notices are kept:

- [`extension/LICENSE`](extension/LICENSE): Copyright (c) 2024 UniSat.
- [`extension/apps/extension/LICENSE`](extension/apps/extension/LICENSE): Copyright (c) 2022-present UniSat and
  Copyright (c) 2021 Rabby. That file also says UniSat's brand name and logo are reserved; noshi does not use them
  ([`extension/LITECOIN.md`](extension/LITECOIN.md) says how they were taken out).
- [`extension/patches/`](extension/patches) holds changes to `bitcoinjs-lib` 6.1.10 and `bitcore-lib` 10.0.0, which
  are under the MIT license.

### The ord fork: `packages/ord/ord` (a repository of its own)

The Rust crates here use the `ni-protocol` and `ordinals` crates of noshi's fork of ord, which is checked out at
`packages/ord/ord` and is not part of this repository's files. The fork is built on:

- [ordinals/ord](https://github.com/ordinals/ord), CC0-1.0;
- [ynohtna92/ord-litecoin](https://github.com/ynohtna92/ord-litecoin), CC0-1.0, where the Litecoin changes come from;
- [rust-bitcoin](https://github.com/rust-bitcoin/rust-bitcoin) and
  [ynohtna92/rust-litecoin](https://github.com/ynohtna92/rust-litecoin), CC0-1.0, copied into the fork as
  `vendor/rust-litecoin`.

CC0 asks for nothing, but the credit is theirs. [`packages/ord/README.md`](packages/ord/README.md) lists what was taken
from each.

### three.js: `apps/crash/ui/src/demoscene/three/three.min.js`

three.js r187 (npm `three@0.187.0`), bundled into one script and otherwise unchanged. MIT license, Copyright (c)
2010-2026 three.js authors, <https://threejs.org>. The license is in
[`three/LICENSE`](apps/crash/ui/src/demoscene/three/LICENSE). The other files in that folder (`crash-three.js`,
`sponge.js`, `teapot.js`) are noshi's; the teapot's control points are Martin Newell's data (University of Utah, 1975),
as they have been passed round since.

### The Arcade: `apps/crash/ui/src/demoscene/arcade/`

- `2048/`: [2048](https://github.com/gabrielecirulli/2048) by Gabriele Cirulli, at commit `478b6ec`. MIT license,
  Copyright (c) 2014 Gabriele Cirulli, in [`2048/LICENSE.txt`](apps/crash/ui/src/demoscene/arcade/2048/LICENSE.txt).
  The page says what was changed. Its fonts are Clear Sans (below).
- `zork1/`, `zork2/`, `zork3/`: the original Infocom story files of Zork I, II and III, as Microsoft published them
  under the MIT license on 20 November 2025 ([historicalsource](https://github.com/historicalsource/zork1)). Copyright
  (c) 2025 Microsoft; the license is in each folder's `LICENSE`. The names and marks are not part of that license.
- `adventure/advent.z3`: Adventure, the 350-point version (release 1, serial 151001), ported to ZIL by Tara McGrew in
  2015, "based on earlier work by Graham Nelson and Dave Baggett", from the
  [IF Archive](https://ifarchive.org/if-archive/games/zcode/advent.z3). Its source, `sample/advent/advent.zil` and
  `hints.zil`, ships in [`zilf-0.7.zip`](https://ifarchive.org/if-archive/infocom/compilers/zilf/old/zilf-0.7.zip),
  the ZILF 0.7 distribution the IF Archive's entry points to. The game's source states no license of its own; ZILF is
  distributed under the GNU General Public License, version 3, so this one file is treated as GPL-3.0
  ([`licenses/GPL-3.0.txt`](licenses/GPL-3.0.txt)) and **is not under the MIT license**. It also holds ZILF's library,
  under its own BSD-style license; the notice it asks for is in `adventure/LICENSE`, and the game shows the library's
  version in its opening credits, as that license allows.
- `shared/jszm.js`: JSZM, a Z-machine in JavaScript by zzo38, in the public domain.

## Fonts

All of these are under the SIL Open Font License 1.1 ([`licenses/OFL-1.1.txt`](licenses/OFL-1.1.txt)), except Clear
Sans.

| Files | Font | Copyright | License text |
|---|---|---|---|
| `web/fonts/inter-*.woff2` | Inter | Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter) | [`web/fonts/OFL.txt`](web/fonts/OFL.txt) |
| `web/fonts/eb-garamond-*.woff2` | EB Garamond | Copyright 2017 The EB Garamond Project Authors (https://github.com/octaviopardo/EBGaramond12) | [`web/fonts/OFL.txt`](web/fonts/OFL.txt) |
| `packages/builder/static/inter.woff2` | Inter | Copyright 2016 The Inter Project Authors | [`inter-OFL.txt`](packages/builder/static/inter-OFL.txt) |
| `apps/crash/ui/src/demoscene/type/geist-mono.woff2` | Geist Mono | Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font) | [`type/LICENSE`](apps/crash/ui/src/demoscene/type/LICENSE) |
| `extension/apps/extension/src/ui/styles/fonts/Inter-*.woff2` | Inter | The Inter Project Authors | [`licenses/OFL-1.1.txt`](licenses/OFL-1.1.txt) |
| `apps/crash/ui/src/demoscene/arcade/2048/style/fonts/ClearSans-*.woff` | Clear Sans | Copyright 2012 Intel Corporation | Apache License 2.0, in `LICENSE` beside the fonts and [`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt) |

## Pictures, books and pages kept by others

The demo network's sites (`apps/crash/ui/src/demoscene/`) show other people's pictures and texts. Each site names its
sources on the page itself, at the foot, and says why the material may be shown. In short:

- **`heritage/`**: scans of books, prints and reports from the Internet Archive, the Library of Congress, NASA, the
  United States Air Force and United States patents, all in the public domain where they are used, each with its
  source and the reason. The exceptions are quoted, not copied: `area51/` quotes GeoCities pages of 1996 ("© 1995,1996
  GeoCities. All rights reserved"), with links to the Wayback Machine's copies; `lore/` quotes RFC 1 and RFC 1855 (the
  IETF Trust allows whole RFCs to be reproduced), Scott Fahlman's smiley post and the Jargon File, with credit;
  `urania/` uses Adam Cuerden's restorations of the Library of Congress scans, which he released into the public
  domain; `firstpage/` tells the story of CERN's first page, with links to CERN's and W3C's copies.
- **`library.data.ts`** (the Reading Room): leaves of *The Magus* (1801) and *The Key of Solomon the King* (1889), in
  the public domain, from the Wellcome Library's scans at the Internet Archive.
- **`litecoin/pictures.ts`**: the drawing of United States Patent 4,309,569 (Ralph C. Merkle, 1982). The drawings of a
  United States patent are free to reproduce.
- **`business/pictures.ts`**: graphics from GeoCities-era pages as [Internet Archaeology](https://internetarchaeology.org)
  keeps them, each with the address and year it was found at; their makers are mostly unknown. The rockets, the
  diagram, the graphics board, the chip and the inkwell were drawn for the demo and are noshi's own. And one
  photograph from Wikimedia Commons, cropped and made smaller here:
  - `contente.jpg`: "Les Ancêtres - voiture électrique Jenatzy (la "jamais contente) 1899 - btv1b9037831m.jpg",
    Agence Meurisse, 1920, from the Bibliothèque nationale de France (Gallica, btv1b9037831m), public domain.

### The first websites: `packages/launch-kit/archive/`

Backups, byte for byte, of the web's first sites (1989 to 1994), kept so they can be preserved on Litecoin. They are
the work of the people and institutions named for each one, not noshi's, and are not under noshi's license. The
credit and rights for each are in
[`archive/first-websites/ARCHIVE.json`](packages/launch-kit/archive/first-websites/ARCHIVE.json) and on the archive's
front page ([`files/index.html`](packages/launch-kit/archive/first-websites/files/index.html)), and
[`archive/README.md`](packages/launch-kit/archive/README.md) lists them:

| Folder | What it is | Rights, as the source states them |
|---|---|---|
| `proposal-1989/` | Tim Berners-Lee's "Information Management: A Proposal", W3C's copy | Tim Berners-Lee / CERN |
| `cern-1992/` | info.cern.ch, the first website, as W3C kept it on 3 November 1992 | Copyright CERN 1990-1992 |
| `slac-1991/` | SLACVM Information Service, the first web server outside Europe, from the Stanford Web Archive Portal | No notice on the pages (SLAC, Stanford University, for the US Department of Energy) |
| `nikhef-1992/` | Nikhef's picture of its 1992 page, with a transcription | Picture: Nikhef |
| `kek-1992/` | KEK Information, the first page in Japan, by Yohei Morita | No notice on the page |
| `cern-1993-statement/` | CERN's statement of 30 April 1993 putting the WWW software in the public domain, scanned | Scans: CERN |

Some pages inside the 1992 CERN site carry their own authors' notices (for example Charles W. Bailey, Jr.'s list of
electronic journals); they are kept unchanged in the files.

## Names and marks

Litecoin, ord and the other projects named here belong to their owners. The companies of the demo network's Business
webring (`apps/crash/ui/src/demoscene/business/`) are made up, and so are their products, people and figures.
