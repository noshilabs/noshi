// ni-desktop-ui — the display preferences components read: the amount unit and Advanced mode (Settings).

import { createContext, useContext } from 'react';
import type { Unit } from '../lib/format';

export interface Prefs {
  unit: Unit;
  /** Details open everywhere, litoshis shown next to LTC. */
  advanced: boolean;
}

export const PrefsContext = createContext<Prefs>({ unit: 'ltc', advanced: false });
export const usePrefs = (): Prefs => useContext(PrefsContext);
