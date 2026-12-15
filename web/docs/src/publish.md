---
title: Publish and versions
nav: Publish and versions
description: Publishing puts your site on Litecoin as a new version. Only what changed is written, and every version stays, so you can always go back.
---

> [!WARNING]
> **Anyone can see what you publish, and every version stays forever.** You can publish new versions, but not erase old ones. Don't publish anything you wouldn't want kept.

## One folder per listing

Each site has one root, one version history and one place in a ring. Put separate demos or companies in separate folders, each with its own index.html. Keep related subpages together. Keep the .ni.json receipt in its original folder for updates.

In the web app, **Publish** exports your draft as a ZIP. Extract it, then choose **New site** and **A folder** in the [desktop app](install). Pick the rings again, or use the terminal command shown at export. A standalone HTML inscription does not register a versioned site.

## After sending

1. **Confirm.** Check Activity for the transaction. A site can take more than one block. Resume an interrupted operation instead of paying for another root.
2. **Check the index.** Open the site root and verify the newest version. If it is missing, compare the index height with the confirmation height.
3. **Check the ring.** A pending request means the site has asked to join. Its keeper must list it back. A request can wait after the site is live in New pages.

## Publish

Open your site and click **Publish…**, or choose **File › Publish…** while you are on it.

![Publish Home page?](img/publish.webp "The publish dialog: what changed, the name to point at it, the webrings to list it in, and the cost.")

{{steps}}
1. **What changed?** A short note kept with the version, like *New photos, fixed a typo*. The first time it says *First version*.
2. **Point a name at it.** Pick one of your names, and typing it opens this site. The name follows every new version. **Not now** leaves it without one.
3. **List this site in.** Tick the webrings this version lists. The keeper must also list the site, even when you own both.
4. **Check the cost.** The dialog says how many files changed and how many are reused, and what it costs: the network fee for the new files, and one postage for the whole version.
5. **Publish.** noshi signs and sends it. Watch Activity for confirmation, then allow time for indexing.
{{/steps}}

A site needs an `index.html`, the page that opens first. noshi won't publish one without it.

## Only what changed

Each version lists every file of the site, but files that didn't change aren't written again: the new version points at the ones already on Litecoin. Fixing a typo in one page costs that page, not the whole site.

## Versions

The site's **History** tab lists every version, with its message, the files it changed, its block and when.

![The History tab, comparing two versions](img/history.webp "History: every version, and Compare, which shows what changed between two.")

- **View** opens a version as it was.
- **Compare** shows what changed between two versions, file by file and line by line.
- **Restore** makes an old version the newest again. Nothing is deleted: a new version is added with the old files, which are on Litecoin already.

Anyone can open your old versions too, with `yourname.ltc@1` or Page Info. See [Page info and versions](page-info).

## The first publish

The first publish also writes the site's **root**, the inscription that holds the site for good. It records the site's title, which never changes, even when your pages' titles do. See [How sites work](sites#what-a-site-says-about-itself).

## In the terminal

```terminal
$ noshi site publish mysite -m "second version"
Publish mysite as the next version of 1ff97fe2f26e…ff8bbfb1i0
  new       index.html
  reused    about.html, css/style.css, favicon.ico, guestbook.html,
            img/bg.gif (already on-chain)
  inscribe  2 inscriptions (4.0 KB), the commit included
  cost      0.00011424 LTC (network fee 0.00001424, postage 0.00010000
            kept with your inscriptions)
  takes     1 block (about 2.5 minutes)
Go ahead? [y/N] y
Wallet passphrase:
Published. Site root: 1ff97fe2f26e…ff8bbfb1i0
  version   6b6ff280825b…7f865fi0
  Check the link after confirmation and indexing. Do not republish while waiting.
```

The first publish of a folder makes a new site; each one after adds a version. `--name maya.ltc` points a name at it in the same step, and `--ring` lists a webring. In the terminal you can also give a new site a `--description` and a `--type` (`site` or `app`), which its root keeps for good.

```terminal
$ noshi site log mysite
v1    c89c3585d189…ada89b8ai0  block 105057  6 files
v2    6b6ff280825b…0b7f865fi0  block 105059  6 files  "second version"
v3    a39cbf3fb208…ca866fe29i0  block 105061  6 files  "Restored version 1"
$ noshi site restore mysite 1
```

A new site can carry its credits too, under the usual library names (Dublin Core's): `--title`, `--creator`, `--created`, `--date`, `--source`, `--rights` and `--publisher`, or `--metadata` with a JSON file of them. Its root keeps them for good, and the plan names them before you go ahead. `--alias` gives a file of the site a second path, with nothing more inscribed: `--alias index.htm=index.html` makes `index.htm` open the same file as `index.html`.

```terminal
$ noshi site publish newsite --creator "Maya" --created 2026-12 --rights "CC BY 4.0" --alias index.htm=index.html
```
