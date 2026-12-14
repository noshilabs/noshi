// The desktop app's policy is the build's (csp.mjs): src-tauri/tauri.conf.json carries the header's as it is, and
// tauri.windows.conf.json Windows' own, so the app's header and the page's meta tag never disagree.

import { describe, expect, it } from 'vitest';
import tauri from '../../src-tauri/tauri.conf.json';
import windows from '../../src-tauri/tauri.windows.conf.json';
// @ts-expect-error: plain JavaScript, no types
import { cspPolicy, DESKTOP_IPC, DESKTOP_PREVIEW, DESKTOP_SITES, OLD_WEB } from '../csp.mjs';

const directive = (policy: string, name: string): string[] =>
  policy.split(';').map((d) => d.trim().split(/\s+/)).find(([n]) => n === name)?.slice(1) ?? [];

describe('the content security policy', () => {
  it('is the same in the desktop app, as a header', () => {
    expect(tauri.app.security.csp).toBe(cspPolicy({ header: true }));
    expect(windows.app.security.csp).toBe(cspPolicy({ os: 'windows', header: true }));
  });

  it("names the desktop's IPC, its preview origin and the sites' own origins, nothing else beyond the app", () => {
    const policy = cspPolicy() as string;
    expect(policy).toContain(`connect-src 'self' ${DESKTOP_IPC.join(' ')};`);
    expect(directive(policy, 'frame-src')).toEqual(["'self'", ...DESKTOP_PREVIEW, ...DESKTOP_SITES, ...OLD_WEB]);
    expect(policy).toMatch(/^default-src 'none'; script-src 'self';/);
  });

  it('lets a site frame try the old web only where the navigation hook sees frames: not on Windows', () => {
    expect(directive(tauri.app.security.csp, 'frame-src')).toEqual(expect.arrayContaining(['nisite:', 'ni:', 'http:', 'https:']));
    const win = directive(windows.app.security.csp, 'frame-src');
    expect(win).toEqual(expect.arrayContaining(['nisite:', 'ni:']));
    expect(win).not.toContain('http:');
    expect(win).not.toContain('https:');
  });

  it("keeps the app's page out of any frame, in the headers only: a meta tag can't carry frame-ancestors", () => {
    expect(directive(tauri.app.security.csp, 'frame-ancestors')).toEqual(["'none'"]);
    expect(directive(windows.app.security.csp, 'frame-ancestors')).toEqual(["'none'"]);
    expect(cspPolicy()).not.toContain('frame-ancestors');
  });
});
