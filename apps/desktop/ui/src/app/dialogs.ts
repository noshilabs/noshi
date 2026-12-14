// ni-desktop-ui — the app's own dialogs, opened from anywhere (the toolbars, the menus, the browser's pages): claim a
// name, publish a site (joining or leaving webrings), share one, remix one, sign a guestbook, start a webring, rename one or add a site to it, an agent's request, add
// coins, a Cool Links page from the bookmarks, back up the wallet, the keyboard shortcuts, About, and Find. App.tsx
// holds which one is open and draws it.

import { createContext, useContext } from 'react';

export type AppDialog =
  | { kind: 'claim'; name?: string }
  /** join and leave: webrings this version starts or stops listing (a ring's Join… and Leave…). */
  | { kind: 'publish'; siteId: string; join?: string[]; leave?: string[] }
  /** A new site from a version of this one (Page Info, View Source): its location and title. */
  | { kind: 'remix'; location: string; title: string }
  /** Bookmarks > Make a Cool Links Page… */
  | { kind: 'links' }
  | { kind: 'share'; name: string }
  /** Sign the Guestbook… of a site, by a name pointing at it or its root id. */
  | { kind: 'sign'; site: string }
  /** A webring of your own (Webrings > New Webring…). */
  | { kind: 'ring' }
  /** A ring you keep, from its page: another title, or a site that hasn't asked to join. */
  | { kind: 'ring-rename'; ring: string }
  | { kind: 'ring-add'; ring: string }
  | { kind: 'request'; id: string }
  | { kind: 'coins' }
  /** The recovery words, checked, and a password: what the name-first setup left for later. */
  | { kind: 'backup' }
  | { kind: 'shortcuts' }
  | { kind: 'about' }
  | { kind: 'find'; query?: string };

export interface Dialogs {
  open: (d: AppDialog) => void;
  close: () => void;
  current: AppDialog | null;
}

export const DialogsContext = createContext<Dialogs>({ open: () => {}, close: () => {}, current: null });

export const useDialogs = (): Dialogs => useContext(DialogsContext);
