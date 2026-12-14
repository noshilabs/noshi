---
title: Make a site
nav: Make a site
description: Start a site in three questions, then make it yours in the page editor, as HTML, or from a folder on your computer. Nothing goes on Litecoin until you publish.
---

## Start one

Click **New site** on the start page, choose **File › New Site…**, or **New site…** in the Sites panel. noshi asks three questions:

![New Site's three questions](img/new-site.webp "New Site: a title, a neighborhood, and what to start from.")

{{steps}}
1. **What's it called?** The site's title, like *Maya's Corner*.
2. **Pick a neighborhood.** A webring to start in, like Area 51 or Arcade, or **None for now**. **And Newcomers** also lists it in the ring for new sites. You're in a ring once its keeper adds you; see [Webrings](webrings).
3. **Start from** a template (a GeoCities-style home page, a fan club, cool links, or a recipe box), a blank page, or **A folder** on your computer, which the app watches for changes.
{{/steps}}

**Create Site** makes it on your computer. Nothing is on Litecoin yet, and nothing has cost anything.

## Your sites

**noshi › Sites** lists your sites, the version each is at, and whether anything has changed since you last published.

![The Sites panel](img/sites.webp "Sites: each one's name, version, files and status.")

## Edit a page

Open a site to edit it. **Edit** shows its files on the left and the page on the right, in the page editor.

![The page editor](img/site-edit.webp "The page editor: files on the left, the page as it looks on the right.")

- **Normal** edits the page as it looks: type, and use the toolbar for headings, bold, italic, color, links, lists, centering, pictures and lines. A link can go to a name, a page or an address.
- **HTML Source** edits its HTML.
- **Preview** shows it as visitors will see it.

<kbd>⌘Z</kbd> and <kbd>⇧⌘Z</kbd> undo and redo. Stylesheets and scripts open in a code editor.

## Files

The **Files** tab lists every file of the site and whether it has changed. **Add files** brings in pictures and other files; **New file** makes one, by its path.

![The site's Files tab](img/site-files.webp "Files: each file, its type and size, and whether it is published.")

The meter at the top compares the site with a 3.5-inch floppy disk, 1.44 MB. It is a guide, not a limit: the early web's sites fitted on one, and small sites cost less to publish.

## Ready?

The site says *1 change ready to publish* when it has changes. See [Publish and versions](publish).

## In the terminal

```terminal
$ noshi site init mysite
```

`init` writes a starter home page into the folder `mysite`. Edit it with anything you like, then publish it.
