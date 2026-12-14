// crash-ui — what the address says about this window, read once. The Rust side puts these there (its app_page_path:
// NI_DEMO, NI_COLD, NI_OPEN, and a tool's own window); in a plain browser they can be typed.

const asked = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const tool = asked.get('window');
const open = asked.get('open');

/** The demo network, where the app would otherwise use its real backend. */
export const DEMO = asked.has('demo');
/**
 * Measuring as it really is: nothing is loaded ahead, and nothing fetched is kept once the page that asked for it is
 * gone, so every change of place costs what it costs (tools/flash-bench.mjs --cold). Not for use.
 */
export const COLD = asked.has('cold');
/**
 * A real network (mainnet, testnet, the playground), where the sites are strangers' own inscriptions: anyone's page
 * of any size, doing anything a page can. The app there, and not its demo.
 */
export const REAL = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window && !DEMO;
/** The place this window starts at ("bob.ltc": a name or an inscription id), when it was asked for one; else null. */
export const OPEN = open && /^[a-z0-9.-]{1,100}$/.test(open) ? open : null;
/** The one screen this window was opened for ("/wallet"), when it is a tool's own window; else null. */
export const TOOL = tool && /^\/[a-z0-9/-]+$/.test(tool) ? tool : null;
