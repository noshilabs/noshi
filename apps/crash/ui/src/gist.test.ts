import { describe, expect, it } from 'vitest';
import { gistOf, laidOut, messageGist } from './gist';

describe('what a small file says', () => {
  it('reads a protocol message as what it does', () => {
    expect(gistOf('{"p":"ltc-20","op":"transfer","tick":"iltc","amt":"5300000000"}', 'text/plain'))
      .toEqual({ line: 'Transfer 5,300,000,000 ILTC', protocol: 'ltc-20' });
    expect(messageGist({ p: 'ltc-20', op: 'deploy', tick: 'lite', max: '21000000', lim: '1000' })?.line)
      .toBe('Deploy LITE, supply 21,000,000, 1,000 a mint');
    expect(messageGist({ p: 'usdl', op: 'genesis', display_name: 'USDL — Silver Dollar' })?.line).toBe('Genesis USDL — Silver Dollar');
    expect(messageGist({ p: 'usdb', op: 'mint', currency: 'USDB', denomination: 10 })?.line).toBe('Mint 10 USDB');
    expect(messageGist({ p: 'x', op: 'mint', tick: 'a', amt: '1.50' })?.line).toBe('Mint 1.50 A');
  });

  it('says a text by its first line, and JSON by its keys', () => {
    expect(gistOf('\n  alice.ltc  \nmore', 'text/plain')).toEqual({ line: 'alice.ltc', protocol: null });
    expect(gistOf('{"name":"x","traits":[]}', 'application/json')).toEqual({ line: 'JSON: name, traits', protocol: null });
    expect(gistOf('{not json', 'text/plain')?.line).toBe('{not json');
    expect(gistOf('   ', 'text/plain')).toBeNull();
    expect(gistOf('x'.repeat(300), 'text/plain')!.line.length).toBe(140);
  });

  it('lays JSON out to be read', () => {
    expect(laidOut('{"p":"ltc-20","op":"mint"}')).toBe('{\n  "p": "ltc-20",\n  "op": "mint"\n}');
    expect(laidOut('plain')).toBe('plain');
  });
});
