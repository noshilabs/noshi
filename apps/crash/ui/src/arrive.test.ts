import { describe, expect, it } from 'vitest';
import { isArrival } from './arrive';

describe('a framed page has drawn', () => {
  const win = {};
  const frame = { contentWindow: win };

  it('when the page in that frame says its color', () => {
    expect(isArrival({ source: win as never, data: { niPreview: 'color', color: 'rgb(0, 0, 0)' } }, frame)).toBe(true);
  });

  it('not for another frame\'s page, another message, or no frame', () => {
    expect(isArrival({ source: {} as never, data: { niPreview: 'color' } }, frame)).toBe(false);
    expect(isArrival({ source: win as never, data: { niPreview: 'size' } }, frame)).toBe(false);
    expect(isArrival({ source: win as never, data: null }, frame)).toBe(false);
    expect(isArrival({ source: win as never, data: { niPreview: 'color' } }, null)).toBe(false);
  });
});
