// ni-desktop-ui — Graphite's icons: the same actions as svg/ (one icon per action, the same everywhere), drawn as
// lines on a 24 grid in the text's color. Each entry is the inside of an <svg>; lineSvg wraps it. Plain SVG with
// presentation attributes only, like the files in svg/.

import type { ActionName } from './actions';

const c = (cx: number, cy: number, r: number) => `<circle cx="${cx}" cy="${cy}" r="${r}"/>`;
const r = (x: number, y: number, w: number, h: number, rx = 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
const p = (d: string) => `<path d="${d}"/>`;

const TAG = 'M3 5h8l6 5-6 5H3z';
const TURN = 'M4 12a8 8 0 1 0 2.5-5.8M4 5v4h4';

export const LINE: Record<ActionName, string> = {
  browser: c(12, 12, 9) + p('M15.5 8.5l-2 5-5 2 2-5z'),
  back: p('M19 12H5M11 6l-6 6 6 6'),
  forward: p('M5 12h14M13 6l6 6-6 6'),
  reload: p('M20 12a8 8 0 1 1-2.6-5.9M20 4v5h-5'),
  stop: c(12, 12, 9) + p('M9 9l6 6M15 9l-6 6'),
  home: p('M4 11l8-7 8 7M6 10v9h12v-9M10 19v-5h4v5'),
  guide: p('M12 3v18M12 5h6l2 2.5-2 2.5h-6zM12 12H6l-2 2.5L6 17h6z'),
  info: c(12, 12, 9) + p('M12 11v6M12 7.5v.5'),
  source: p('M9 8l-5 4 5 4M15 8l5 4-5 4M13.5 5l-3 14'),
  remix: p('M4 7h3c5 0 5 10 10 10h3M4 17h3c1.6 0 2.7-1 3.6-2.4M13.4 9.4C14.3 8 15.4 7 17 7h3M17.5 4.5L20 7l-2.5 2.5M17.5 14.5L20 17l-2.5 2.5'),
  guestbook: p('M12 6c-2-1.5-5-2-8-1.5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5v-13c-3-.5-6 0-8 1.5zM12 6v13'),
  hide: p('M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6zM4 4l16 16') + c(12, 12, 2.5),
  bookmark: p('M7 4h10v16l-5-4-5 4z'),
  follow: p('M6 16v-5a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0'),
  network: c(12, 12, 9) + p('M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18'),
  names: p('M3 6h10l8 6-8 6H3z') + c(7.5, 12, 1.3),
  claim: p(TAG) + p('M18 15v6M15 18h6'),
  point: p(TAG) + p('M12 19h9M18 16l3 3-3 3'),
  transfer: p('M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4'),
  sites: r(3, 4, 18, 16) + p('M3 9h18M6.5 6.5h.01M9.5 6.5h.01'),
  'new-site': r(3, 4, 14, 13) + p('M3 8.5h14M19 15v6M16 18h6'),
  template: r(3, 4, 18, 16) + p('M3 10h18M10 10v10'),
  folder: p('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'),
  edit: p('M4 20l1-4L16 5l3 3L8 19zM14 7l3 3'),
  publish: p('M12 16V4M7 9l5-5 5 5M4 20h16'),
  history: p(TURN) + p('M12 8v4l3 2'),
  restore: p(TURN) + c(12, 12, 1.5),
  webring: c(12, 7, 3.5) + c(7, 16, 3.5) + c(17, 16, 3.5),
  inscribe: p('M20 4c-7 0-12 4-13 11l-3 5M7 15h6c4-2 6-6 7-11'),
  wallet: p('M4 7a2 2 0 0 1 2-2h11v3M4 7v10a2 2 0 0 0 2 2h14V8H6a2 2 0 0 1-2-1zM16 13.5h.01'),
  send: p('M7 17L17 7M9 7h8v8'),
  receive: p('M17 7L7 17M15 17H7V9'),
  recover: c(12, 12, 9) + c(12, 12, 3.5) + p('M5.6 5.6l3.9 3.9M14.5 14.5l3.9 3.9M18.4 5.6l-3.9 3.9M9.5 14.5l-3.9 3.9'),
  freeze: p('M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9'),
  key: c(8, 15, 4) + p('M11 12l8-8M16 7l2 2M14 9l2 2'),
  agents: r(5, 8, 14, 10) + p('M12 4v4M9 13h.01M15 13h.01M3 12v3M21 12v3'),
  approve: p('M5 12.5l4.5 4.5L19 7.5'),
  decline: p('M6 6l12 12M18 6L6 18'),
  revoke: c(12, 12, 9) + p('M5.6 5.6l12.8 12.8'),
  activity: p('M3 12h4l3-7 4 14 3-7h4'),
  find: c(11, 11, 6.5) + p('M16 16l4.5 4.5'),
  share: p('M12 15V4M8 8l4-4 4 4M5 12v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6'),
  surf: p('M3 17c2.5 0 2.5-2 5-2s2.5 2 5 2 2.5-2 5-2 2.5 2 3 2M4 12c1-4 4-7 8-7 0 3 1.5 5 4 6'),
  new: p('M12 5v14M5 12h14'),
  undo: p('M8 6L3 11l5 5M3 11h11a5 5 0 0 1 0 10h-3'),
  redo: p('M16 6l5 5-5 5M21 11H10a5 5 0 0 0 0 10h3'),
  cut: c(6, 17, 2.5) + c(18, 17, 2.5) + p('M8 15.5L18 4M16 15.5L6 4'),
  copy: r(8, 8, 12, 12) + p('M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2'),
  paste: r(5, 5, 14, 16) + r(9, 3, 6, 4, 1),
  delete: p('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6'),
  bold: p('M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z'),
  italic: p('M10 5h8M6 19h8M14 5l-4 14'),
  underline: p('M7 4v7a5 5 0 0 0 10 0V4M5 20h14'),
  color: p('M7 17l5-13 5 13M9 12h6M5 21h14'),
  link: p('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'),
  list: p('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'),
  center: p('M4 6h16M7 10h10M4 14h16M7 18h10'),
  image: r(3, 5, 18, 14) + c(8.5, 10, 1.5) + p('M21 16l-5-5-8 8'),
  rule: p('M3 12h18M8 7h8M8 17h8'),
  open: p('M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'),
  settings: p('M4 7h10M18 7h2M4 17h2M10 17h10') + c(16, 7, 2) + c(8, 17, 2),
  lock: r(5, 11, 14, 9) + p('M8 11V8a4 4 0 0 1 8 0v3'),
  unlock: r(5, 11, 14, 9) + p('M8 11V8a4 4 0 0 1 7.5-2'),
  help: c(12, 12, 9) + p('M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7M12 17h.01'),
  keyboard: r(2, 6, 20, 12) + p('M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10'),
};

/** The line drawing of an action, as an <svg>. */
export const lineSvg = (name: ActionName): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${LINE[name]}</svg>`;
