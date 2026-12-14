// crash-ui — noshi has no dark or light look: its menus take the page's own color, and everything drawn on that color
// is picked to read on it, by WCAG 2.2's contrast ratio (text at least 4.5:1, AA; lines and focus at least 3:1).
// The page tells its color (lib/preview.ts in the desktop interface: its theme-color, or what its background shows).

export type Rgb = [number, number, number];

/** rgb()/rgba() (as getComputedStyle gives them), #rgb or #rrggbb; null for anything else. */
export function parseColor(text: string): Rgb | null {
  const s = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(s);
  if (!fn) return null;
  const parts = fn[1]!.split(/[\s,/]+/).filter(Boolean).map(Number);
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isFinite(n))) return null;
  // see-through counts as no color: the browser shows white behind it
  if (parts.length > 3 && parts[3]! < 0.5) return null;
  return [parts[0]!, parts[1]!, parts[2]!].map((n) => Math.round(Math.min(255, Math.max(0, n)))) as Rgb;
}

const channel = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Relative luminance, WCAG 2.2. */
export const luminance = ([r, g, b]: Rgb): number => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** The contrast ratio of two colors, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

/** `a` with `t` of `b` mixed in (0: a, 1: b). */
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => Math.round(v + (b[i]! - v) * t)) as Rgb;

const css = ([r, g, b]: Rgb) => `rgb(${r} ${g} ${b})`;

const INK: Rgb = [17, 17, 20];
const PAPER: Rgb = [255, 255, 255];

/** How far secondary text stands from its ground: small type needs more than AA's 4.5. */
const DIM_RATIO = 6;

/** The softest mix of `fg` into `bg` that still reads at `ratio` on `bg`. */
function softest(bg: Rgb, fg: Rgb, ratio: number, from: number): Rgb {
  for (let t = from; t < 1; t += 0.04) {
    const c = mix(bg, fg, t);
    if (contrast(c, bg) >= ratio) return c;
  }
  return fg;
}

export interface Palette {
  bg: string;
  fg: string;
  /** Secondary text: soft, but well past AA (6:1), since it is small: the study's readers lost 4.5:1 grey at 11px. */
  dim: string;
  /** Hairlines and outlines of controls: 3:1, as WCAG asks of what you need to see to use them. */
  line: string;
  /** A hovered or pressed control's fill: decoration, the text on it still reads. */
  hover: string;
  /** A menu, a little apart from the bar, with its own text checked again. */
  menu: string;
  menuFg: string;
  menuDim: string;
  /** What lifts a menu off the page: a shadow under it, deeper on a dark page than on a light one. */
  shadow: string;
  /** What is pointed at, or held by the keys, in a menu: it goes darker, never lighter. Decoration over the menu's
   *  own color: the text on it still reads. */
  press: string;
  /** "light" or "dark": for the browser's own controls (scrollbars, form fields) inside the chrome. */
  scheme: 'light' | 'dark';
}

/**
 * A color and the text for it. Some middle tones (a bright blue) reach 4.5:1 with neither ink nor paper; those move
 * a little away from the text, the least that does it, so the bar stays as near the page's color as reading allows.
 */
function settle(c: Rgb): [Rgb, Rgb] {
  const fg = contrast(c, INK) >= contrast(c, PAPER) ? INK : PAPER;
  const away: Rgb = fg === INK ? [255, 255, 255] : [0, 0, 0];
  for (let t = 0; t <= 1; t += 0.02) {
    const moved = mix(c, away, t);
    if (contrast(moved, fg) >= 4.5) return [moved, fg];
  }
  return [away, fg];
}

/** Everything the chrome draws, for a page of color `page`. */
export function palette(page: Rgb): Palette {
  const [bg, fg] = settle(page);
  const dark = fg === PAPER;
  const [menu, menuFg] = settle(mix(bg, fg, 0.06));
  return {
    bg: css(bg),
    fg: css(fg),
    dim: css(softest(bg, fg, DIM_RATIO, 0.5)),
    line: css(softest(bg, fg, 3, 0.25)),
    hover: css(mix(bg, fg, 0.12)),
    menu: css(menu),
    menuFg: css(menuFg),
    menuDim: css(softest(menu, menuFg, DIM_RATIO, 0.5)),
    shadow: dark ? 'rgb(0 0 0 / 0.5)' : 'rgb(0 0 0 / 0.2)',
    press: dark ? 'rgb(0 0 0 / 0.36)' : 'rgb(0 0 0 / 0.07)',
    scheme: dark ? 'dark' : 'light',
  };
}

/** The palette as the custom properties crash.css reads. */
export function paletteStyle(p: Palette): Record<string, string> {
  return {
    '--c-bg': p.bg, '--c-fg': p.fg, '--c-dim': p.dim, '--c-line': p.line, '--c-hover': p.hover,
    '--c-menu': p.menu, '--c-menu-fg': p.menuFg, '--c-menu-dim': p.menuDim, '--c-shadow': p.shadow, '--c-press': p.press,
    colorScheme: p.scheme,
  };
}
