// ni-desktop-ui — which Backend the app talks to. In the browser it is the mock (backend/mock.ts); in the desktop app
// main.tsx passes createInvokeBackend({ invoke, listen }) (backend/invoke.ts) to <App backend={…}> instead.

import { createContext, type ReactNode, useContext } from 'react';
import type { Backend } from '../backend/types';

const BackendContext = createContext<Backend | null>(null);

export function BackendProvider({ backend, children }: { backend: Backend; children: ReactNode }) {
  return <BackendContext.Provider value={backend}>{children}</BackendContext.Provider>;
}

export function useBackend(): Backend {
  const b = useContext(BackendContext);
  if (!b) throw new Error('useBackend outside BackendProvider');
  return b;
}

export function useOptionalBackend(): Backend | null {
  return useContext(BackendContext);
}
