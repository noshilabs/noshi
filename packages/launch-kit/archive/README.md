# The first websites: whose they are

This folder holds backups of the web's first sites, 1989 to 1994, kept byte for byte so they can be preserved on
Litecoin. **None of it is noshi's work, and none of it is under noshi's MIT license.** Each site belongs to the people
and institutions named below, under the rights its source states. noshi's part is the list, the front page that
introduces the sites (`first-websites/files/index.html`) and the tools that fetched them (`../tools/archive/`).

- `sources/<site>/`: what was downloaded, as it came, with `fetched.json` giving every file's original address.
- `first-websites/`: the one site made from them by `../tools/archive/build.py`. Each backup is in a folder of its own,
  unchanged. [`ARCHIVE.json`](first-websites/ARCHIVE.json) gives the credit and rights of each (Dublin Core), with
  every file's original address and SHA-256, and the front page shows the same credit beside each site.

What could not be had is left out rather than filled in. Files the sources no longer serve are marked in
`fetched.json` with the error, and links to them in the old pages lead nowhere, as they would have on the old server.
Five pages under `cern-1992/hypertext/WWW/Administration/` are access-controlled at W3C, which serves its login page
in their place, so they are not kept either.

| Folder | What it is | Made by | Source | Rights, as the source states them |
|---|---|---|---|---|
| `proposal-1989/` | "Information Management: A Proposal" (March 1989; this copy May 1990) | Tim Berners-Lee, CERN | <https://www.w3.org/History/1989/proposal.html> (W3C's copy) | Tim Berners-Lee / CERN |
| `cern-1992/` | info.cern.ch, the first website, as of 3 November 1992 | Tim Berners-Lee and the WWW project at CERN, with Robert Cailliau, Nicola Pellow, Bernd Pollermann and Jean-François Groff | <http://info.cern.ch/hypertext/WWW/TheProject.html>; copy: <https://www.w3.org/History/19921103-hypertext/> (W3C) | Copyright CERN 1990-1992 (<http://info.cern.ch/hypertext/Copyright.html>) |
| `slac-1991/` | SLACVM Information Service, December 1991 to March 1992: the first web server outside Europe | Paul Kunz, Terry Hung and Louise Addis, SLAC | <http://slacvm.slac.stanford.edu/FIND/default.html>; copy: Stanford Web Archive Portal (swap.stanford.edu) | No notice on the pages. SLAC is run by Stanford University for the US Department of Energy. |
| `nikhef-1992/` | World Wide Web at NIKHEF, 1992: Nikhef's picture of the page, with a transcription (the 1992 files are not known to survive) | Willem van Leeuwen, webmaster, Nikhef | <https://www.nikhef.nl/en/about-nikhef/history/nikhef-and-the-www/> | Picture: Nikhef |
| `kek-1992/` | KEK Information, 30 September 1992: the first web page in Japan | Yohei Morita (森田洋平), KEK | `ftp://kekux.kek.jp/kek/html/kek.html`; copy kept since June 1999 at <https://ibarakiken.gr.jp/www/first/kek.html> (Tsukuba Multimedia) | No notice on the page |
| `cern-1993-statement/` | CERN's statement of 30 April 1993 putting the WWW software in the public domain, scanned | CERN; signed by Walter Hoogland and Helmut Weber | <https://cds.cern.ch/record/1164399> (CERN-IT-9304003) | Scans: CERN |

Some pages inside the 1992 CERN site carry notices of their own authors (for example Charles W. Bailey, Jr.'s list of
electronic journals, and Bob Weiner's page on Hyperbole). They are kept unchanged, notices included.

If you hold rights in any of this and want it credited differently or taken out, open an issue in this repository, or
write to the contact address in [SECURITY.md](../../../SECURITY.md).
