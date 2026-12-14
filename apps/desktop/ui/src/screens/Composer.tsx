// ni-desktop-ui — a page edited the way Netscape Composer did it (usability-2026-10-31.md, M6): the page as it looks,
// with tabs at the bottom, Normal | HTML Source | Preview, Normal first. In Normal you click text on the page and type;
// a toolbar gives the paragraph style, Bold, Italic, Underline, a text color, a link (to a name, a page of the site,
// or the old web), a list, centering, a picture (one of the site's or a new one) and a horizontal line.
//
// The page is edited inside the sandboxed preview, in its own origin (preview/edit.ts); what comes back is a block's
// new markup, which is checked (lib/htmlsource.ts, fragmentProblems) and spliced into the source at that block's
// place, so the rest of the file stays as it was, byte for byte. Splitting and joining blocks, styles, lists, centering
// and lines are made in the source here, and the page is shown again. One history covers Normal and the source: Undo
// and Redo (⌘Z, ⇧⌘Z, the Edit menu, the toolbar) step through both.

import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackendError, type SiteFile } from '../backend/types';
import {
  findBlocks, fragmentProblems, innerOf, joinBlocks, markBlocks, replaceInner, retag, ruleAfter, splitBlock,
  toggleCenter, toggleList,
} from '../lib/htmlsource';
import { cleanName } from '../lib/names';
import { isImageType, normalizePath } from '../lib/paths';
import { base64, dataUrl, type EditRender, type PreviewFiles } from '../lib/preview';
import { useBackend } from '../app/backend';
import { useEditTarget } from '../app/editing';
import { hintProps } from '../app/status';
import { cn } from '../ui/cn';
import { Dialog } from '../ui/dialog';
import { CodeEditor } from '../ui/editor';
import { useHotkey } from '../ui/hooks';
import { ActionIcon, type ActionName } from '../ui/icons/actions';
import { comboText, isTyping } from '../ui/keys';
import { Button, Callout, DropdownMenu, Field, MenuItem, OptionList, Select, TextInput } from '../ui/primitives';
import { EditFrame, type EditFrameHandle, type EditMessage, SitePreview } from '../ui/preview';
import { useToast } from '../ui/toast';

export type ComposerView = 'normal' | 'source' | 'preview';

// ---------------------------------------------------------------- one history for both views

interface Snap {
  text: string;
  at: number;
  /** What made it: typing in Normal or the source runs together for a moment; a command is a step of its own. */
  by: 'normal' | 'source' | 'command';
}

/** Typing within this long of the last change is one step of the history. */
const TOGETHER_MS = 900;

export function useEditHistory(initial: string) {
  const [state, setState] = useState<{ now: Snap; past: Snap[]; future: Snap[] }>(() => ({ now: { text: initial, at: 0, by: 'command' }, past: [], future: [] }));
  const record = useCallback((text: string, by: Snap['by']) => {
    setState((s) => {
      if (text === s.now.text) return s;
      const at = Date.now();
      const together = by !== 'command' && s.now.by === by && at - s.now.at < TOGETHER_MS && s.past.length > 0;
      return { now: { text, at, by }, past: together ? s.past : [...s.past.slice(-199), s.now], future: [] };
    });
  }, []);
  const undo = useCallback(() => setState((s) => (s.past.length
    ? { now: { ...s.past.at(-1)!, at: 0 }, past: s.past.slice(0, -1), future: [s.now, ...s.future] } : s)), []);
  const redo = useCallback(() => setState((s) => (s.future.length
    ? { now: { ...s.future[0]!, at: 0 }, past: [...s.past, s.now], future: s.future.slice(1) } : s)), []);
  return { text: state.now.text, record, undo, redo, canUndo: state.past.length > 0, canRedo: state.future.length > 0 };
}

// ---------------------------------------------------------------- Composer

/** The paragraph styles, as Composer's list had them. */
const STYLES = [
  { value: 'p', label: 'Normal' },
  { value: 'h1', label: 'Heading 1' },
  { value: 'h2', label: 'Heading 2' },
  { value: 'h3', label: 'Heading 3' },
] as const;
/** Blocks of other kinds, named in the style list but not changed from it. */
const KINDS: Record<string, string> = {
  li: 'List item', td: 'Table cell', th: 'Table cell', dt: 'Term', dd: 'Definition', caption: 'Caption', blockquote: 'Quotation',
  address: 'Address', figcaption: 'Caption', center: 'Centered', div: 'Normal', marquee: 'Marquee', h4: 'Heading 4', h5: 'Heading 5',
  h6: 'Heading 6',
};
const RESTYLE = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'div']);

/** The colors of the time: the sixteen every browser knew by name. */
const COLORS = [
  ['black', '#000000'], ['gray', '#808080'], ['silver', '#c0c0c0'], ['white', '#ffffff'], ['maroon', '#800000'], ['red', '#ff0000'],
  ['olive', '#808000'], ['yellow', '#ffff00'], ['green', '#008000'], ['lime', '#00ff00'], ['teal', '#008080'], ['aqua', '#00ffff'],
  ['navy', '#000080'], ['blue', '#0000ff'], ['purple', '#800080'], ['fuchsia', '#ff00ff'],
] as const;

type Caret = Extract<EditMessage, { niPreview: 'caret' }>;

/** The caret at the end of a block. */
const atEnd = (block: number) => ({ block, offset: 'end' as const });

/** A block's text, about as the page shows it: its markup and entities read as characters (for the caret's place). */
const textLength = (html: string): number =>
  html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, 'x').length;

export function Composer({
  siteId, path, initial, files, previewFiles, view, onView, onText, onOpenPath, onGo, saving,
}: {
  siteId: string;
  /** The page edited, an HTML file of the site. */
  path: string;
  initial: string;
  /** The site's files: pages to link to and pictures to insert. */
  files: SiteFile[];
  /** Every file of the draft, for the page's pictures and styles. */
  previewFiles: PreviewFiles | null;
  view: ComposerView;
  onView: (v: ComposerView) => void;
  /** Each change of the page's source, to be saved. */
  onText: (text: string) => void;
  onOpenPath: (path: string) => void;
  onGo: (href: string) => void;
  saving: ReactNode;
}) {
  const toast = useToast();
  const history = useEditHistory(initial);
  const text = history.text;
  const frame = useRef<EditFrameHandle>(null);
  const [caret, setCaret] = useState<Caret | null>(null);
  const [refused, setRefused] = useState(0);
  const [dialog, setDialog] = useState<'link' | 'image' | null>(null);
  // what the edit frame shows: a render (its number, the source it was made from, where the caret goes)
  const [render, setRender] = useState<{ gen: number; text: string; focus: EditRender['focus'] }>(() => ({ gen: 1, text: initial, focus: null }));
  // the source as the frame has it, edits typed there included
  const known = useRef(initial);
  const blocks = useMemo(() => findBlocks(text), [text]);

  // every change of the source is saved; a change the frame didn't make shows there afresh
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    onText(text);
    if (text !== known.current) {
      known.current = text;
      setRender((r) => ({ gen: r.gen + 1, text, focus: caret ? { block: Math.min(caret.block, Math.max(0, findBlocks(text).length - 1)), offset: 'end' } : null }));
    }
    // oxlint-disable-next-line react/exhaustive-deps
  }, [text]);

  const edit = useMemo<EditRender>(() => {
    const b = findBlocks(render.text);
    return { marked: markBlocks(render.text, b), sources: b.map((x) => innerOf(render.text, x)), gen: render.gen, focus: render.focus };
  }, [render]);

  /** The page shown afresh from `source`, the caret where asked. */
  const reshow = (source: string, focus: EditRender['focus']) => {
    known.current = source;
    setRender((r) => ({ gen: r.gen + 1, text: source, focus }));
  };

  /** A change made here, in the source: it goes into the history, and the page shows again with the caret where asked. */
  const command = (next: string | null, focus: EditRender['focus'] = null) => {
    if (next === null || next === text) return;
    history.record(next, 'command');
    reshow(next, focus);
  };

  const onMessage = (m: EditMessage) => {
    if (m.gen !== render.gen) return;
    if (m.niPreview === 'undo' || m.niPreview === 'redo' || m.niPreview === 'no-block') {
      if (m.niPreview === 'no-block') toast({ title: 'Click into the page first', body: 'Put the cursor in the text you want to change.', icon: 'edit' });
      else if (m.niPreview === 'undo') history.undo();
      else history.redo();
      return;
    }
    if (m.niPreview === 'edit-ready') return setRefused(m.refused);
    if (m.niPreview === 'caret') return setCaret(m);
    const b = blocks[m.block];
    if (!b) return;
    const was = innerOf(text, b);
    const refuse = (problems: string[]) => {
      toast({ title: "That change can't go in", body: `${problems[0]}. The page shows as it was.`, tone: 'danger' });
      reshow(text, { block: b.id, offset: 'end' });
    };
    if (m.niPreview === 'edit') {
      const problems = fragmentProblems(m.html, was);
      if (problems.length) return refuse(problems);
      const next = replaceInner(text, b, m.html);
      if (next === text) return;
      known.current = next;
      history.record(next, 'normal');
    } else if (m.niPreview === 'split' || m.niPreview === 'join') {
      // the frame made the change already: the same goes into the source, or the page shows afresh
      let next: string | null;
      let focus: EditRender['focus'] = { block: b.id, offset: 'end' };
      if (m.niPreview === 'split') {
        const problems = [...fragmentProblems(m.before, was), ...fragmentProblems(m.after, was)];
        if (problems.length) return refuse(problems);
        next = splitBlock(text, b, m.before, m.after);
      } else {
        const [first, second] = m.edge === 'start' ? [blocks[b.id - 1], b] : [b, blocks[b.id + 1]];
        next = first && second ? joinBlocks(text, first, second) : null;
        if (first) focus = { block: first.id, offset: textLength(innerOf(text, first)) };
      }
      if (next === null) return reshow(text, focus);
      known.current = next;
      history.record(next, 'command');
    }
  };

  const here = caret ? blocks[caret.block] ?? null : null;
  const style = (tag: string) => here && RESTYLE.has(here.tag) && command(retag(text, here, tag), atEnd(here.id));
  const run = (name: string, value?: unknown) => frame.current?.command(name, value);
  const normal = view === 'normal';

  useEditTarget({
    run: async (c) => {
      if (c === 'undo') history.undo();
      else if (c === 'redo') history.redo();
      else if (!normal) return false;
      else if (c === 'selectAll') run('selectAll');
      else if (c === 'paste') {
        try {
          run('insertText', await navigator.clipboard.readText());
        } catch {
          toast({ title: 'Press ⌘V to paste', body: 'The clipboard is only handed over that way here.', icon: 'paste' });
        }
      } else {
        // the page's selection, as the frame last said it
        const words = caret?.selected ? caret.text : '';
        if (words) await navigator.clipboard.writeText(words).catch(() => {});
        if (c === 'cut' && words) run('delete');
      }
      return true;
    },
    can: (c) => (c === 'undo' ? history.canUndo : history.canRedo),
  });
  useHotkey('mod+z', (e) => {
    if (isTyping(e.target)) return;
    e.preventDefault();
    history.undo();
  });
  useHotkey('mod+shift+z', (e) => {
    if (isTyping(e.target)) return;
    e.preventDefault();
    history.redo();
  });

  const pages = files.filter((f) => f.state !== 'removed' && /\.html?$/i.test(f.path)).map((f) => f.path);
  const tag = here?.tag ?? 'p';
  return (
    <div className="composer">
      <div className="composer__tools" role="toolbar" aria-label="Formatting">
        <Tool action="undo" label="Undo" keys={comboText('mod+z')} disabled={!history.canUndo} onClick={history.undo} />
        <Tool action="redo" label="Redo" keys={comboText('mod+shift+z')} disabled={!history.canRedo} onClick={history.redo} />
        <span className="composer__sep" aria-hidden="true" />
        <Select
          size="sm"
          aria-label="Paragraph style"
          className="composer__style"
          disabled={!normal || !here || !RESTYLE.has(tag)}
          value={RESTYLE.has(tag) && STYLES.some((s) => s.value === tag) ? tag : tag === 'div' ? 'p' : ''}
          onChange={(e) => style(e.target.value)}
          options={[...STYLES, ...(!RESTYLE.has(tag) || !STYLES.some((s) => s.value === tag) && tag !== 'div' ? [{ value: '', label: KINDS[tag] ?? 'Text' }] : [])]}
          {...hintProps('The kind of paragraph the cursor is in: a heading, or normal text')}
        />
        <span className="composer__sep" aria-hidden="true" />
        <Tool action="bold" label="Bold" keys={comboText('mod+b')} on={caret?.bold} disabled={!normal || !here} onClick={() => run('bold')} />
        <Tool action="italic" label="Italic" keys={comboText('mod+i')} on={caret?.italic} disabled={!normal || !here} onClick={() => run('italic')} />
        <Tool action="underline" label="Underline" keys={comboText('mod+u')} on={caret?.underline} disabled={!normal || !here} onClick={() => run('underline')} />
        <DropdownMenu
          label="Text color"
          trigger={<Tool action="color" label="Text Color" disabled={!normal || !here} />}
        >
          {COLORS.map(([name, hex]) => (
            <MenuItem key={hex} icon={<span className="swatch" style={{ background: hex }} aria-hidden="true" />} onSelect={() => run('color', hex)}>
              {name[0]!.toUpperCase() + name.slice(1)}
            </MenuItem>
          ))}
          <MenuItem onSelect={() => run('color', '')}>The Page's Own</MenuItem>
        </DropdownMenu>
        <span className="composer__sep" aria-hidden="true" />
        <Tool action="link" label={caret?.link ? 'Change Link…' : 'Link…'} on={!!caret?.link} disabled={!normal || !here} onClick={() => setDialog('link')} />
        <Tool action="list" label="List" on={caret?.list} disabled={!normal || !here} onClick={() => here && command(toggleList(text, here), atEnd(here.id))} />
        <Tool action="center" label="Center" on={caret?.center} disabled={!normal || !here} onClick={() => here && command(toggleCenter(text, here), atEnd(here.id))} />
        <span className="composer__sep" aria-hidden="true" />
        <Tool action="image" label="Insert Image…" disabled={!normal || !here} onClick={() => setDialog('image')} />
        <Tool action="rule" label="Horizontal Line" disabled={!normal || !here} onClick={() => here && command(ruleAfter(text, here), atEnd(here.id))} />
      </div>
      <div className="composer__page">
        {normal && (
          <>
            {refused > 0 && (
              <p className="composer__note">
                <ActionIcon name="source" />
                {refused === 1
                  ? 'One part of this page changes in HTML Source only: a browser reads it differently from how it is written.'
                  : `${refused} parts of this page change in HTML Source only: a browser reads them differently from how they are written.`}
              </p>
            )}
            <EditFrame ref={frame} files={previewFiles} page={path} edit={edit} label={`Editing ${path}: click text and type`} onMessage={onMessage} className="composer__frame" />
          </>
        )}
        {view === 'source' && (
          <CodeEditor
            value={text}
            onChange={(v) => history.record(v, 'source')}
            onUndo={history.undo}
            onRedo={history.redo}
            language="html"
            label={`The HTML source of ${path}`}
          />
        )}
        {view === 'preview' && <SitePreview files={previewFiles} page={path} onOpenPath={onOpenPath} onGo={onGo} label={`Preview of ${path}`} />}
      </div>
      <div className="composer__foot">
        <div className="composer__tabs" role="tablist" aria-label="View">
          {([['normal', 'Normal', 'edit'], ['source', 'HTML Source', 'source'], ['preview', 'Preview', 'browser']] as const).map(([v, label, icon]) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} className={cn('composer__tab', view === v && 'is-on')} onClick={() => onView(v)}>
              <ActionIcon name={icon} />{label}
            </button>
          ))}
        </div>
        <span className="composer__save" aria-live="polite">{saving}</span>
      </div>
      {dialog === 'link' && (
        <LinkDialog
          pages={pages}
          from={path}
          current={caret?.link ?? null}
          selected={!!caret?.selected}
          onClose={() => setDialog(null)}
          onLink={(href, words) => run('link', { href, text: words })}
          onUnlink={() => run('unlink')}
        />
      )}
      {dialog === 'image' && (
        <ImageDialog
          siteId={siteId}
          files={files}
          from={path}
          previewFiles={previewFiles}
          onClose={() => setDialog(null)}
          onImage={(src, rel, alt) => run('image', { src, path: rel, alt })}
        />
      )}
    </div>
  );
}

/** A button of the formatting toolbar: its icon, its name as a tooltip and in the status bar. */
function Tool({ action, label, keys, on, disabled, onClick, ...rest }: {
  action: ActionName; label: string; keys?: string; on?: boolean | undefined; disabled?: boolean; onClick?: () => void;
}) {
  const hint = hintProps(keys ? `${label} (${keys})` : label);
  return (
    <button
      type="button"
      className={cn('fmt', on && 'is-on')}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      title={keys ? `${label} (${keys})` : label}
      disabled={disabled}
      // the page keeps its selection: the button doesn't take the focus from it
      onMouseDown={(e) => e.preventDefault()}
      {...hint}
      // a dialog it opens takes the pointer: the status bar's hint goes now
      onClick={() => {
        hint.onPointerLeave();
        onClick?.();
      }}
      {...rest}
    >
      <ActionIcon name={action} />
    </button>
  );
}

// ---------------------------------------------------------------- Link…

type LinkKind = 'name' | 'page' | 'web';

/** A path relative to the folder of `from`: how a page links to another file of its site. */
export function relativePath(from: string, to: string): string {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return `${'../'.repeat(a.length - i)}${b.slice(i).join('/')}`;
}

function LinkDialog({ pages, from, current, selected, onClose, onLink, onUnlink }: {
  pages: string[]; from: string; current: string | null; selected: boolean; onClose: () => void;
  onLink: (href: string, words: string) => void; onUnlink: () => void;
}) {
  const known = current ? /^\/ni\/([^/@]+)\/?$/.exec(current)?.[1] ?? null : null;
  const [kind, setKind] = useState<LinkKind>(known ? 'name' : current && /^[a-z]+:/i.test(current) ? 'web' : current ? 'page' : 'name');
  const [name, setName] = useState(known ?? '');
  const others = pages.filter((p) => p !== from);
  const [page, setPage] = useState(current && !known && !/^[a-z]+:/i.test(current) ? current : others[0] ? relativePath(from, others[0]) : '');
  const [web, setWeb] = useState(current && /^[a-z]+:/i.test(current) ? current : 'https://');
  const [words, setWords] = useState('');
  const clean = cleanName(name.trim().replace(/^ni:\/\//i, '').replace(/\/$/, ''));
  const href = kind === 'name' ? (clean ? `/ni/${clean}/` : null)
    : kind === 'page' ? (page || null)
      : /^(https?:\/\/[^\s/]+|mailto:[^\s]+)/i.test(web.trim()) ? web.trim() : null;
  const done = () => {
    if (!href) return;
    onLink(href, words.trim() || (kind === 'name' ? clean ?? '' : kind === 'page' ? page : web.trim()));
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={current ? 'Change the Link' : 'Insert a Link'}
      titleIcon="link"
      icon={<ActionIcon name="link" size={32} />}
      description={<><h3>Link to where?</h3><p>{selected ? 'The words you picked become the link.' : 'The link goes in where the cursor is.'}</p></>}
      footerStart={current ? <Button onClick={() => {
        onUnlink();
        onClose();
      }}>Remove the Link</Button> : undefined}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" action="link" disabled={!href} onClick={done}>{current ? 'Change Link' : 'Insert Link'}</Button></>}
    >
      <form className="link-dialog" onSubmit={(e) => {
        e.preventDefault();
        done();
      }}>
        <OptionList<LinkKind>
          label="Link to"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'name', title: 'A name on The New Internet', note: 'Their homepage, on any mirror: bob.ltc' },
            { value: 'page', title: 'A page of this site', note: others.length ? 'Another page you made' : 'This site has only this page so far', disabled: !others.length },
            { value: 'web', title: 'The old web', note: "A website's address; it opens in the visitor's own browser" },
          ]}
        />
        {kind === 'name' && (
          <Field label="Name" error={name.trim() && !clean ? "That can't be a name" : undefined} hint={clean ? `The link: /ni/${clean}/` : undefined}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="bob.ltc" spellCheck={false} autoCapitalize="none" data-autofocus="" />
          </Field>
        )}
        {kind === 'page' && (
          <Field label="Page">
            <Select value={page} onChange={(e) => setPage(e.target.value)} options={others.map((p) => ({ value: relativePath(from, p), label: p }))} />
          </Field>
        )}
        {kind === 'web' && (
          <Field label="Address" error={web.trim() && web.trim() !== 'https://' && !href ? 'An address starts with https:// or http://' : undefined}>
            <TextInput mono value={web} onChange={(e) => setWeb(e.target.value)} spellCheck={false} autoCapitalize="none" data-autofocus="" />
          </Field>
        )}
        {!selected && !current && (
          <Field label="Words to show" hint="What visitors click.">
            <TextInput value={words} onChange={(e) => setWords(e.target.value)} placeholder={kind === 'name' ? clean ?? 'My friend Bob' : 'Click here'} />
          </Field>
        )}
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- Insert Image…

function ImageDialog({ siteId, files, from, previewFiles, onClose, onImage }: {
  siteId: string; files: SiteFile[]; from: string; previewFiles: PreviewFiles | null; onClose: () => void;
  onImage: (src: string, path: string, alt: string) => void;
}) {
  const backend = useBackend();
  const toast = useToast();
  const picker = useRef<HTMLInputElement>(null);
  const [added, setAdded] = useState<Record<string, { body: Uint8Array; contentType: string }>>({});
  const pictures = [...new Set([...files.filter((f) => f.state !== 'removed' && isImageType(f.contentType)).map((f) => f.path), ...Object.keys(added)])];
  const [pick, setPick] = useState<string | null>(pictures[0] ?? null);
  const [alt, setAlt] = useState('');
  const fileOf = (p: string) => added[p] ?? previewFiles?.[p] ?? null;
  const add = async (list: FileList) => {
    const f = list[0];
    if (!f) return;
    const folder = from.includes('/') ? from.slice(0, from.lastIndexOf('/') + 1) : '';
    const path = normalizePath(`${folder}img/${f.name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`);
    if (!path) {
      toast({ title: `${f.name} can't be a file of a site`, body: 'File names use letters, digits, - _ and .', tone: 'danger' });
      return;
    }
    try {
      const body = new Uint8Array(await f.arrayBuffer());
      const file = await backend.writeFile({ id: siteId, path, base64: base64(body) });
      setAdded((a) => ({ ...a, [path]: { body, contentType: file.contentType } }));
      setPick(path);
    } catch (e) {
      toast({ title: "The picture wasn't added", body: BackendError.from(e).message, tone: 'danger' });
    }
  };
  const done = () => {
    const f = pick ? fileOf(pick) : null;
    if (!pick || !f) return;
    onImage(dataUrl(f), relativePath(from, pick), alt.trim());
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title="Insert an Image"
      titleIcon="image"
      icon={<ActionIcon name="image" size={32} />}
      description={<><h3>Which picture?</h3><p>One of this site's, or a new one from your computer: it becomes a file of the site, inscribed with the next version.</p></>}
      footerStart={<>
        <input ref={picker} type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files && void add(e.target.files)} />
        <Button action="folder" onClick={() => picker.current?.click()}>Add a New Picture…</Button>
      </>}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" action="image" disabled={!pick} onClick={done}>Insert Image</Button></>}
    >
      {pictures.length === 0 ? (
        <Callout tone="info" title="No pictures yet">Add one from your computer: a GIF, PNG, JPEG or SVG.</Callout>
      ) : (
        <fieldset className="pictures">
          <legend className="sr-only">Pictures of this site</legend>
          {pictures.map((p) => {
            const f = fileOf(p);
            return (
              <label key={p} className={cn('pictures__item', pick === p && 'is-on')}>
                <input type="radio" name="picture" className="sr-only" checked={pick === p} onChange={() => setPick(p)} />
                <span className="pictures__img">{f ? <img src={dataUrl(f)} alt="" /> : <ActionIcon name="image" size={32} />}</span>
                <span className="pictures__name mono">{p}</span>
              </label>
            );
          })}
        </fieldset>
      )}
      <Field label="Words for it" hint="Read aloud for people who can't see it, and shown while it loads.">
        <TextInput value={alt} onChange={(e) => setAlt(e.target.value)} placeholder="My cat Mittens" />
      </Field>
    </Dialog>
  );
}
