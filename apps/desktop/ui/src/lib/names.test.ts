import { describe, expect, it } from 'vitest';
import { cleanName, etchSteps, mixedScripts, nameProblem, operationSteps, scriptOf } from './names';

describe('names as typed', () => {
  it('adds .ltc to a bare word and lowercases', () => {
    expect(cleanName('alice')).toBe('alice.ltc');
    expect(cleanName(' Alice.LITECOIN ')).toBe('alice.litecoin');
    expect(cleanName('alice.com')).toBe(null);
    expect(cleanName('')).toBe(null);
    expect(cleanName('al!ce')).toBe('al!ce.ltc');
    expect(cleanName('Café')).toBe('café.ltc');
    expect(cleanName('😀')).toBe('😀.ltc');
    expect(cleanName('al/ice')).toBe(null);
  });

  it('says why a name is not one', () => {
    expect(nameProblem('alice')).toBe(null);
    expect(nameProblem('blog.alice.ltc')).toMatch(/two parts/);
    expect(nameProblem('-alice')).toBe(null);
    expect(nameProblem('café')).toBe(null);
    expect(nameProblem('al ice')).toMatch(/no spaces/);
    expect(nameProblem('al/ice')).toMatch(/can’t hold/);
    expect(nameProblem('Alice.COM')).toMatch(/^\.com belongs to the web’s own names/);
  });
});

const detail = (s: ReturnType<typeof etchSteps>, key: string) => s.find((x) => x.key === key)!.detail;

describe('operation steps', () => {
  it('steps an operation through sign, send, block and final', () => {
    const s = operationSteps({ state: 'confirmed', finalHeight: 4817 }, 4812, 30);
    expect(s.map((x) => x.status)).toEqual(['done', 'done', 'done', 'current']);
    expect(s[3]!.detail).toBe('~3 min');
  });

  it("waits out an etching's commit, 5 blocks deep, before its reveal, as ord counts it", () => {
    // sent, not in a block yet
    let s = etchSteps({ state: 'committed', finalHeight: undefined }, { commitHeight: null, revealAt: null }, 4812, 30);
    expect(s.map((x) => x.status)).toEqual(['done', 'current', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(detail(s, 'deep')).toBe('After its block');
    // in block 4,813: 5 deep at 4,817, when the reveal goes out by itself
    s = etchSteps({ state: 'committed', finalHeight: undefined }, { commitHeight: 4813, revealAt: 4817 }, 4814, 30);
    expect(s.map((x) => x.status)).toEqual(['done', 'done', 'current', 'upcoming', 'upcoming', 'upcoming']);
    expect(detail(s, 'commit')).toBe('Block 4,813');
    expect(detail(s, 'deep')).toBe('Block 4,817, ~2 min');
    expect(detail(s, 'reveal')).toBe('By itself');
    // the reveal out, then in a block, then final
    s = etchSteps({ state: 'revealed', finalHeight: undefined }, null, 4817, 30);
    expect(s.map((x) => x.status)).toEqual(['done', 'done', 'done', 'done', 'current', 'upcoming']);
    s = etchSteps({ state: 'final', finalHeight: 4822 }, null, 4830, 30);
    expect(s.every((x) => x.status === 'done')).toBe(true);
    // stuck: its rune etched by someone else first
    expect(etchSteps({ state: 'stuck', finalHeight: undefined }, null, 4830, 30)[2]!.status).toBe('failed');
  });
});

describe('names that mix scripts', () => {
  it('tells a letter\'s script, and nothing for digits, emoji and marks', () => {
    expect(scriptOf('a')).toBe('Latin');
    expect(scriptOf('\u0430')).toBe('Cyrillic');
    expect(scriptOf('名')).toBe('Han');
    expect([scriptOf('7'), scriptOf('😀'), scriptOf('-'), scriptOf('\u0301'), scriptOf('ー')]).toEqual([null, null, null, null, null]);
  });
  it('marks a look-alike, and spells out the odd letter', () => {
    const m = mixedScripts('\u0430pple.ltc');
    expect(m?.scripts).toEqual(['Latin', 'Cyrillic']);
    expect(m?.odd).toEqual([{ char: '\u0430', script: 'Cyrillic', code: 'U+0430' }]);
    expect(mixedScripts('p\u0430yp\u0430l.ltc')?.odd.map((l) => l.code)).toEqual(['U+0430', 'U+0430']);
    expect(mixedScripts('g\u03bfod.ltc')?.scripts).toEqual(['Latin', 'Greek']);
    // the ending is a part of its own: a Cyrillic а in it mixes too
    expect(mixedScripts('apple.lt\u0441')?.odd[0]?.script).toBe('Cyrillic');
  });
  it('leaves names in one script, and scripts written together, alone', () => {
    for (const n of ['apple.ltc', 'кошка.ltc', 'кошка.кот', '名前.ltc', 'ひらがなカタカナ漢字.ltc', '한국어漢字.ltc', 'abc名前.ltc', '😀🎉.ltc', 'café.ltc', '7-eleven.ltc', 'σίσυφοσ.ltc']) {
      expect(mixedScripts(n), n).toBe(null);
    }
  });
});
