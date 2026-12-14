import { describe, expect, it } from 'vitest';
import {
  findBlocks, fragmentProblems, innerOf, joinBlocks, markBlocks, replaceInner, retag, ruleAfter, splitBlock, toggleCenter,
  toggleList, tokenize,
} from './htmlsource';

const PAGE = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 3.2 Final//EN">
<html>
<head>
<title>Maya's Corner</title>
<script>var x = "<p>not a block</p>";</script>
</head>
<body>
<!-- my page -->
<center>
<h1>~*~ Welcome! ~*~</h1>
<p>Hi! I'm <b>Maya</b> &amp; this is my page.
<p ALIGN=left class='intro'>I teach fourth grade in Ohio.</p>
<ul>
<li>Books
<li><a href="about.html">About me</a></li>
</ul>
<table border="1"><tr><td>One cell<td><p>Two</p></td></tr></table>
</center>
</body>
</html>
`;

describe('a page as its source', () => {
  it('tokenizes with places, raw text kept whole', () => {
    const tags = tokenize(PAGE).filter((t) => t.kind === 'start').map((t) => (t.kind === 'start' ? t.name : ''));
    expect(tags).toContain('script');
    expect(tags.filter((t) => t === 'p')).toHaveLength(3);
    const p = tokenize(PAGE).find((t) => t.kind === 'start' && t.attrs.some((a) => a.name === 'class'));
    expect(p?.kind === 'start' && p.attrs.map((a) => [a.name, a.value])).toEqual([['align', 'left'], ['class', 'intro']]);
  });

  it('finds the blocks text is typed in, with implied ends where the parser has them', () => {
    const blocks = findBlocks(PAGE);
    expect(blocks.map((b) => b.tag)).toEqual(['h1', 'p', 'p', 'li', 'li', 'td', 'p']);
    expect(innerOf(PAGE, blocks[1]!)).toBe("Hi! I'm <b>Maya</b> &amp; this is my page.\n");
    expect(innerOf(PAGE, blocks[3]!)).toBe('Books\n');
    expect(innerOf(PAGE, blocks[5]!)).toBe('One cell');
    // the script's "<p>" is text, and the cell holding a paragraph isn't a block itself
    expect(blocks.some((b) => b.start > PAGE.indexOf('<script>') && b.start < PAGE.indexOf('</script>'))).toBe(false);
  });

  it('marks the blocks for the edit frame, in a copy', () => {
    const blocks = findBlocks(PAGE);
    const marked = markBlocks(PAGE, blocks);
    expect(marked).toContain('<h1 data-ni-b="0">');
    expect(marked).toContain(`<p data-ni-b="2" ALIGN=left class='intro'>`);
    expect(marked.replace(/ data-ni-b="\d+"/g, '')).toBe(PAGE);
  });

  it('splices an edit into its block, every other byte as it was', () => {
    const blocks = findBlocks(PAGE);
    const next = replaceInner(PAGE, blocks[2]!, 'I teach <i>fifth</i> grade in Ohio.');
    expect(next).toBe(PAGE.replace('I teach fourth grade in Ohio.', 'I teach <i>fifth</i> grade in Ohio.'));
  });

  it('changes a paragraph style, centers, lists and splits, keeping start tags as written', () => {
    const blocks = findBlocks(PAGE);
    expect(retag(PAGE, blocks[2]!, 'h2')).toContain(`<h2 ALIGN=left class='intro'>I teach fourth grade in Ohio.</h2>`);
    // an implied end gets an end tag of its own
    expect(retag(PAGE, blocks[1]!, 'h3')).toContain("<h3>Hi! I'm <b>Maya</b> &amp; this is my page.\n</h3><p ALIGN");
    expect(toggleCenter(PAGE, blocks[2]!)).toContain(`<p ALIGN="center" class='intro'>`);
    const centered = toggleCenter(PAGE, blocks[1]!);
    expect(centered).toContain('<p align="center">Hi!');
    expect(toggleCenter(centered, findBlocks(centered)[1]!)).toBe(PAGE);
    expect(toggleList(PAGE, blocks[0]!)).toContain('<ul>\n<li>~*~ Welcome! ~*~</li>\n</ul>');
    const split = splitBlock(PAGE, blocks[2]!, 'I teach', ' fourth grade in Ohio.');
    expect(split).toContain(`<p ALIGN=left class='intro'>I teach</p>\n<p> fourth grade in Ohio.</p>`);
    expect(splitBlock(PAGE, blocks[0]!, '~*~', ' Welcome!')).toContain('<h1>~*~</h1>\n<p> Welcome!</p>');
    expect(splitBlock(PAGE, blocks[5]!, 'One', ' cell')).toBeNull();
    expect(ruleAfter(PAGE, blocks[0]!)).toContain('</h1>\n<hr>\n<p>');
  });

  it('turns a list item back into a paragraph, the list split around it', () => {
    const blocks = findBlocks(PAGE);
    const out = toggleList(PAGE, blocks[3]!);
    expect(out).toContain('<p>Books\n</p>\n<ul><li><a href="about.html">About me</a></li>\n</ul>');
  });

  it('joins a block to the one before it, when only spacing is between', () => {
    const two = '<p>Hello</p>\n<p class="x">there</p>';
    const [a, b] = findBlocks(two);
    expect(joinBlocks(two, a!, b!)).toBe('<p>Hellothere</p>');
    const nested = '<p>a</p><div><p>b</p></div>';
    const [x, , y] = findBlocks(nested);
    expect(y).toBeUndefined();
    expect(joinBlocks(nested, x!, findBlocks(nested)[1]!)).toBeNull();
  });
});

describe("the edit frame's fragments, checked", () => {
  it('take balanced markup that adds nothing active', () => {
    expect(fragmentProblems('Hi <b>there</b>, <a href="/ni/bob.ltc/">Bob</a><br><img src="img/me.gif" alt="">', 'Hi')).toEqual([]);
    expect(fragmentProblems('<font color="#ff0000">red</font>', '')).toEqual([]);
  });

  it('refuse scripts, handlers, frames and script links the block did not have', () => {
    expect(fragmentProblems('<script>steal()</script>', 'x')).not.toEqual([]);
    expect(fragmentProblems('<img src=x onerror=alert(1)>', 'x')).not.toEqual([]);
    expect(fragmentProblems('<a href=" javascript:alert(1)">x</a>', 'x')).not.toEqual([]);
    expect(fragmentProblems('<iframe src="x"></iframe>', 'x')).not.toEqual([]);
    expect(fragmentProblems('a</p><p>b', 'a')).not.toEqual([]);
    expect(fragmentProblems('<b>open', 'a')).not.toEqual([]);
  });

  it('keep what the block already had', () => {
    const before = 'Visitors: <span id="hits">0</span><script>count()</script>';
    expect(fragmentProblems('Visitors so far: <span id="hits">0</span><script>count()</script>', before)).toEqual([]);
    expect(fragmentProblems('Visitors: <script>count()</script><script>more()</script>', before)).not.toEqual([]);
  });
});
