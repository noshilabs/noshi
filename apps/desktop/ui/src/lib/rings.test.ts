import { describe, expect, it } from 'vitest';
import { listsSite, RING_MEMBERS_MAX, RING_TITLE_MAX, keepList, ringChangeOnItsWay, ringMember, ringMemberProblem, ringTitleProblem, sameTitle } from './rings';

const op = (kind: string, state: string) => ({ kind, state });

describe('a webring (PROTOCOL.md, ring)', () => {
  it('has a title of 1 to 128 code points', () => {
    expect(ringTitleProblem('Retro Web')).toBeNull();
    expect(ringTitleProblem('')).not.toBeNull();
    expect(ringTitleProblem('   ')).not.toBeNull();
    expect(ringTitleProblem('x'.repeat(RING_TITLE_MAX))).toBeNull();
    expect(ringTitleProblem('🙂'.repeat(RING_TITLE_MAX))).toBeNull();
    expect(ringTitleProblem('x'.repeat(RING_TITLE_MAX + 1))).toContain('129');
  });

  it('may share its title with another: the older one stays the one people find first', () => {
    const rings = [{ title: 'Area 51' }, { title: 'Arcade' }];
    expect(sameTitle(rings, ' area 51 ')).toEqual({ title: 'Area 51' });
    expect(sameTitle(rings, 'Area 52')).toBeNull();
  });

  it('lists sites by a name or a site\'s id, each once', () => {
    const id = `${'ab'.repeat(32)}i0`;
    expect(ringMember(' Maya.LTC ')).toBe('maya.ltc');
    expect(ringMember(id)).toBe(id);
    expect(ringMember('maya')).toBeNull();
    expect(ringMember('not a name')).toBeNull();
    const listed = ['maya.ltc', id];
    expect(ringMemberProblem('', listed)).not.toBeNull();
    expect(ringMemberProblem('maya', listed)).toContain('name');
    expect(ringMemberProblem('Maya.ltc', listed)).toContain('already');
    expect(ringMemberProblem(id, listed)).toContain('already');
    expect(ringMemberProblem('bob.ltc', listed)).toBeNull();
  });

  it('takes one change at a time: the next would be written from the list before it, and undo it', () => {
    expect(ringChangeOnItsWay([])).toBe(false);
    for (const state of ['planned', 'signed', 'committed', 'revealed']) {
      expect(ringChangeOnItsWay([op('ring.update', state)]), state).toBe(true);
      expect(ringChangeOnItsWay([op('ring.create', state)]), state).toBe(true);
    }
    // in a block: the mirror has it, and the list the next change starts from is the new one
    for (const state of ['confirmed', 'final', 'failed', 'stuck']) {
      expect(ringChangeOnItsWay([op('ring.update', state)]), state).toBe(false);
    }
    expect(ringChangeOnItsWay([op('site.publish', 'signed'), op('name.claim', 'committed')])).toBe(false);
  });

  it('keeps a ring as `noshi ring keep` does: the sites asking after its list, up to 1,000', () => {
    expect(keepList(['maya.ltc'], ['bob.ltc', 'maya.ltc', 'carol.ltc'])).toEqual({
      members: ['maya.ltc', 'bob.ltc', 'carol.ltc'], adds: ['bob.ltc', 'carol.ltc'], leftOut: [],
    });
    const full = Array.from({ length: RING_MEMBERS_MAX - 1 }, (_, i) => `s${i}.ltc`);
    const kept = keepList(full, ['a.ltc', 'b.ltc', 'c.ltc']);
    expect(kept.members).toHaveLength(RING_MEMBERS_MAX);
    expect(kept.adds).toEqual(['a.ltc']);
    expect(kept.leftOut).toEqual(['b.ltc', 'c.ltc']);
  });
});

it('matches unnamed roots and rejects a name that now points elsewhere', () => {
  const rows = [{ name: 'demo.ltc', site: 'a' }];
  expect(listsSite(rows, { name: null, root: 'a' })).toBe(true);
  expect(listsSite(rows, { name: 'demo.ltc', root: 'b' })).toBe(false);
  expect(listsSite([{ name: 'a' }], { name: null, root: 'a' })).toBe(true);
});
