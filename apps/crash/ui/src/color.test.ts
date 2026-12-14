// crash-ui — the palette reads on every color a page can be: text at AA (4.5:1) on the bar and in menus, lines at 3:1,
// over the whole RGB cube in steps, and the page colors pages actually report.

import { describe, expect, it } from 'vitest';
import { contrast, palette, parseColor, type Rgb } from './color';

const rgb = (s: string) => parseColor(s)!;

describe('parseColor', () => {
  it('reads what getComputedStyle and theme-color give', () => {
    expect(parseColor('rgb(255, 0, 10)')).toEqual([255, 0, 10]);
    expect(parseColor('rgba(1, 2, 3, 0.9)')).toEqual([1, 2, 3]);
    expect(parseColor('rgb(10 20 30 / 0.8)')).toEqual([10, 20, 30]);
    expect(parseColor('#fc0')).toEqual([255, 204, 0]);
    expect(parseColor('#0B1020')).toEqual([11, 16, 32]);
  });

  it('takes see-through and unknown as no color', () => {
    expect(parseColor('rgba(0, 0, 0, 0)')).toBeNull();
    expect(parseColor('transparent')).toBeNull();
    expect(parseColor('papayawhip')).toBeNull();
  });
});

describe('palette', () => {
  const colors: Rgb[] = [];
  for (let r = 0; r <= 255; r += 17) for (let g = 0; g <= 255; g += 17) for (let b = 0; b <= 255; b += 17) colors.push([r, g, b]);

  it('meets WCAG AA on every color', () => {
    for (const c of colors) {
      const p = palette(c);
      const bg = rgb(p.bg);
      const menu = rgb(p.menu);
      expect(contrast(rgb(p.fg), bg), `fg on ${p.bg}`).toBeGreaterThanOrEqual(4.5);
      // secondary text stands 6:1 from its ground, or as far as the text itself can where a color allows no more
      expect(contrast(rgb(p.dim), bg), `dim on ${p.bg}`).toBeGreaterThanOrEqual(Math.min(6, contrast(rgb(p.fg), bg)));
      expect(contrast(rgb(p.line), bg), `line on ${p.bg}`).toBeGreaterThanOrEqual(3);
      expect(contrast(rgb(p.menuFg), menu), `menu text on ${p.menu}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(rgb(p.menuDim), menu), `menu dim on ${p.menu}`).toBeGreaterThanOrEqual(Math.min(6, contrast(rgb(p.menuFg), menu)));
    }
  });

  it('dresses for the page: dark text on light pages, light on dark', () => {
    expect(palette([255, 255, 255]).scheme).toBe('light');
    expect(palette([10, 10, 60]).scheme).toBe('dark');
    // Bob's gingham, averaged
    expect(palette([244, 214, 218]).fg).toBe('rgb(17 17 20)');
  });
});
