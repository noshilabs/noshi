// ni-desktop-ui — the preview shell's script, inlined into preview.html by the build (vite.config.ts). The app frames
// preview.html sandboxed without allow-same-origin, so this runs in an opaque origin, apart from the wallet; opened any
// other way it does nothing. It gets the draft's files and the page to show, makes the page self-contained
// (lib/preview.ts) and shows it in a srcdoc frame, which takes this page's policy: the draft's own scripts and styles
// run, nothing loads from the network. Parsing happens here, never in the app's own document.

import { type EditRender, message, type PreviewFiles, renderEditable, renderPreview } from '../lib/preview';
import type { SiteApi } from '../lib/siteapi';

interface Show {
  files: PreviewFiles;
  page: string | null;
  /** A fragment to scroll to once the page loads ("#links"). */
  hash?: string;
  /** What the page's own mirror would answer it (lib/siteapi.ts). */
  api?: SiteApi | null;
  /** The page to edit in place instead (Composer's Normal view: preview/edit.ts). */
  edit?: EditRender;
  /** A command for the page being edited: bold, a color, a link… */
  cmd?: { name: string; value?: unknown };
}

if (self.origin !== 'null' || parent === self) {
  document.body.textContent = 'This page only works inside The New Internet app.';
} else {
  const frame = document.createElement('iframe');
  frame.title = 'Site preview';
  frame.setAttribute('sandbox', 'allow-scripts allow-modals allow-pointer-lock');
  // The page gets what the app's frame allows this one (ui/preview.tsx, `whole`), and asks for nothing more
  const policy = (document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
  const allowed = ['fullscreen', 'gamepad', 'xr-spatial-tracking']
    .filter((f) => (policy ? policy.allowsFeature(f) : f === 'fullscreen' && document.fullscreenEnabled));
  if (allowed.length) frame.setAttribute('allow', allowed.join('; '));
  document.body.append(frame);
  addEventListener('message', (e: MessageEvent) => {
    if (e.source === parent) {
      const m = e.data as Partial<Show> | null;
      if (!m || typeof m !== 'object') return;
      if (m.cmd && typeof m.cmd.name === 'string') {
        frame.contentWindow?.postMessage({ niEditCmd: m.cmd.name, value: m.cmd.value }, '*');
        return;
      }
      if (!m.files) return;
      try {
        frame.srcdoc = !m.page ? message('Add an HTML page to see a preview.')
          : m.edit && typeof m.edit.marked === 'string' ? renderEditable(m.files, m.page, m.edit)
            : renderPreview(m.files, m.page, typeof m.hash === 'string' ? m.hash : '', m.api && typeof m.api === 'object' ? m.api : null);
      } catch (err) {
        frame.srcdoc = message(`The page could not be shown: ${(err as Error).message}`);
      }
    } else if (e.source === frame.contentWindow && (e.data as { niPreview?: string })?.niPreview) {
      parent.postMessage(e.data, '*');
    }
  });
  parent.postMessage({ niPreview: 'ready' }, '*');
}
