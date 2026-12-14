---
title: How sites work
description: A site is a few inscriptions under a name. Each time you publish, a new version is added and the old ones stay, so a site keeps its whole history, like a project kept in git.
---

## A root and its versions

A site starts with one inscription, its **root**. Each time you publish, your wallet adds a **version**: a small inscription, made a child of the root, that lists every file of the site and where each one is on Litecoin.

- The newest version is the one people see when they open the site.
- Old versions stay. Anyone can open version 1, or the site as it was at any block.
- Only whoever holds the root can publish a new version.
- Files that didn't change aren't written again: a new version points at the ones already there. Publishing a small change costs little.

People who use git will know the idea: the root is the project, and each version is a commit.

![The Sites panel, with a site at version 3 and one change waiting to publish](img/sites.webp "noshi › Sites lists your sites, the version each is at, and whether anything has changed since you last published.")

## Files and pages

A site is ordinary web pages: an `index.html` that opens first, and any other pages, styles, pictures and scripts beside it. Links between them work as they do anywhere, so `<a href="about.html">` opens your About page.

A site can also use any file already on Litecoin, yours or anyone's, without writing it again.

## Under a name

A site doesn't need a name: it can be opened by its root's id. Pointing a name at it gives it an address like `maya.ltc`, and the name follows each new version. See [How names work](names).

## What a site says about itself

When a site is first published, its root records the site's title. Like everything on Litecoin, the root never changes, so that title is fixed for good, as a book's title page is. Your pages' own `<title>` can change with every version.

Publishing from the terminal can also give a new site a short description and say whether it is a site or an app (`noshi site publish --description … --type app`), and its credits: who made it and when, where it comes from, and who holds its rights. These too are kept in the root for good, so they can only be given at the first publish. Anyone can read them from a mirror at `/r/metadata/` and the root's id. The app doesn't ask for them yet. See [Publish and versions](publish#in-the-terminal).

## Webrings

A **webring** is a loop of sites that link to each other, the way the early web's did. Under a site that is in a ring, noshi shows the ring's dock, with **Previous**, **Random** and **Next** to go round it.

A ring belongs to whoever made it, and they say which sites are in it. A site joins by listing the ring in a version; it is in the ring once the ring lists it back. See [Webrings](webrings).

## Selling or giving away a site

The root is an inscription like any other. Sending or selling it passes on the site, with its whole history and its guestbook. A name pointing at it is a separate inscription, so it can go with the site or stay with you.
