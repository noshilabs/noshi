// ni-desktop-ui — the entry point. In the desktop app (Tauri) the Backend is the Rust side, one command per method
// (backend/invoke.ts), and the desktop adds its own (app/platform.tsx): the preview's own origin, the system's folder
// dialog and title bar, and the person's activity for the lock after idle time. In a plain browser it is the mock.

import './ui/fonts.css';
import './ui/tokens.css';
import './ui/base.css';
import './ui/components.css';
import './app/app.css';
import './screens/screens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createInvokeBackend } from './backend/invoke';
import { mockFromLocation } from './backend/mock';
import type { Backend } from './backend/types';
import { App } from './app/App';
import { type PickedFolder, type Platform, WEB } from './app/platform';

/** How often, at most, the window tells the Rust side that the person is active. */
const ACTIVE_EVERY_MS = 60_000;

async function desktop(): Promise<{ backend: Backend; platform: Platform }> {
  const [{ invoke, convertFileSrc }, { listen }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
  ]);
  const backend = createInvokeBackend({ invoke, listen: (channel, handler) => listen(channel, (e) => handler(e.payload)) });
  let told = 0;
  const active = () => {
    const now = Date.now();
    if (now - told < ACTIVE_EVERY_MS) return;
    told = now;
    void invoke('touch');
  };
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) addEventListener(type, active, { capture: true, passive: true });
  return {
    backend,
    platform: {
      previewUrl: convertFileSrc('preview.html', 'nipreview'),
      pickFolder: () => invoke<PickedFolder | null>('pick_folder'),
      systemTitleBar: true,
    },
  };
}

function browser(): { backend: Backend; platform: Platform } {
  const backend = mockFromLocation();
  // The console and the screenshot script drive the mock: __niMock.mine(), __niMock.setAutoMine(ms)
  (window as unknown as { __niMock: typeof backend }).__niMock = backend;
  return { backend, platform: WEB };
}

const { backend, platform } = '__TAURI_INTERNALS__' in window ? await desktop() : browser();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App backend={backend} platform={platform} />
  </StrictMode>,
);
