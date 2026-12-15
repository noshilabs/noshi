// ni-desktop-ui — what differs between the web and the desktop app besides the Backend: where the site preview's shell
// comes from, the system's folder dialog, and whose title bar the window has. The web has the defaults; the desktop
// shell (main.tsx) passes its own.

import { createContext, type ReactNode, useContext } from 'react';

/** A folder the person picked for a new site (desktop): its files as a site has them, before it is one. */
export interface PickedFolder {
  path: string;
  name: string;
  files: { path: string; bytes: number }[];
  /** Files a site can't have: symlinks, names that can't be paths. */
  skipped: number;
}

export interface Platform {
  /**
   * The preview shell (preview.html). The web serves it beside the app; the desktop app from an origin of its own
   * (src-tauri/src/preview.rs), so a draft's scripts never share the app's.
   */
  previewUrl: string;
  /** The system's folder dialog (desktop): a folder for a new site, watched for changes. null when cancelled. */
  pickFolder?: () => Promise<PickedFolder | null>;
  /**
   * The window has the system's own title bar (desktop): it shows the same title (document.title), so the interface
   * doesn't draw one of its own.
   */
  systemTitleBar?: boolean;
  /**
   * The system's own menu bar (desktop, where the system has one for the app: macOS). `set` gives it the menus and
   * answers whether the system took them; `listen` hears the id of an item chosen there. A shell that has menus
   * (noshi) uses it; without it, or when `set` answers false, the shell draws its own.
   */
  /**
   * The window has no frame from the system (desktop, noshi): the shell draws the window's own buttons and these are
   * what they do.
   */
  windowControls?: { minimize: () => void; toggleMaximize: () => void; close: () => void };
  /**
   * The shell is slim (noshi): no toolbar, status bar or personal toolbar, one look, and Home is the start page. Words
   * and preferences that name those parts are left out.
   */
  slim?: boolean;
  /** Browser drafts need the desktop app or CLI to publish a version. */
  webLive?: boolean;
  /**
   * The shell has a Tokens screen (noshi, at /tokens): sends and mints of runes, and LTC-20's deploys, mints and
   * transfers. The Wallet's Tokens tab links to it.
   */
  tokens?: boolean;
  /** Opens one of the app's own screens ("/inscribe") in a window of its own (desktop, noshi). */
  openWindow?: (path: string) => Promise<void>;
  nativeMenu?: {
    set: (menus: unknown[]) => Promise<boolean>;
    listen: (chosen: (id: string) => void) => Promise<() => void>;
  };
}

export const WEB: Platform = { previewUrl: './preview.html' };

const PlatformContext = createContext<Platform>(WEB);

export function PlatformProvider({ platform, children }: { platform: Platform; children: ReactNode }) {
  return <PlatformContext.Provider value={platform}>{children}</PlatformContext.Provider>;
}

export const usePlatform = (): Platform => useContext(PlatformContext);
