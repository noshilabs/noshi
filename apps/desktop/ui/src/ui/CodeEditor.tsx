// ni-desktop-ui — the code editor: CodeMirror 6 for HTML, CSS and JavaScript, loaded on demand (its own chunk). It
// runs in a shadow root, where CodeMirror's styles go in constructed stylesheets instead of an inline <style>, so
// the app's CSP needs no 'unsafe-inline'. Colors are the tokens (CSS variables reach into the shadow root).
//
// What is typed is what you get: tags aren't closed for you (typing <p>Hi</p> gives one </p>), only quotes and
// brackets, which typing over skips. A screen that keeps its own history (Composer: one for the page as it looks and
// its source) passes onUndo and onRedo, and ⌘Z and ⇧⌘Z go there; a new value from outside goes in as the smallest
// change, so the cursor stays where it was.

import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers,
  placeholder as placeholderExt,
} from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { useEffect, useLayoutEffect, useRef } from 'react';

/** csp.mjs allows the editor's tab-size attribute by hash for exactly this width. */
const TAB_SIZE = 2;

/** A change that came from outside (a new value, an undo kept elsewhere): not told back through onChange. */
const outside = Annotation.define<boolean>();

export type EditorLanguage = 'html' | 'css' | 'javascript' | 'json' | 'text';

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.moduleKeyword, t.controlKeyword, t.operatorKeyword], color: 'var(--code-keyword)' },
  { tag: [t.tagName, t.typeName, t.className, t.namespace], color: 'var(--code-tag)' },
  { tag: [t.attributeName, t.propertyName, t.definition(t.propertyName)], color: 'var(--code-attr)' },
  { tag: [t.string, t.attributeValue, t.special(t.string), t.regexp], color: 'var(--code-string)' },
  { tag: [t.number, t.bool, t.null, t.atom, t.unit, t.color], color: 'var(--code-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.meta, t.documentMeta], color: 'var(--code-comment)', fontStyle: 'italic' },
  { tag: [t.punctuation, t.angleBracket, t.bracket, t.separator], color: 'var(--code-punct)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: 'var(--code-tag)' },
  { tag: t.invalid, color: 'var(--danger)' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', fontSize: '12px', backgroundColor: 'var(--bg)', color: 'var(--fg)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '19px', fontVariantLigatures: 'none' },
  '.cm-content': { padding: '8px 0', caretColor: 'var(--fg)' },
  '.cm-line': { padding: '0 12px 0 8px' },
  '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--fg-faint)', border: 'none' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 4px 0 12px', minWidth: '36px' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--fg-muted)' },
  '.cm-activeLine': { backgroundColor: 'var(--bg-subtle)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)', borderLeftWidth: '1.5px' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--bg-emphasis)', outline: '1px solid var(--border-strong)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--accent-subtle)' },
  '.cm-placeholder': { color: 'var(--fg-faint)' },
  '.cm-panels': { backgroundColor: 'var(--bg-subtle)', color: 'var(--fg)', borderColor: 'var(--border)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-search': { fontFamily: 'var(--font-sans)', fontSize: '12px', padding: '6px 8px' },
  '.cm-search input, .cm-search button': { fontFamily: 'var(--font-sans)', fontSize: '12px' },
  '.cm-textfield': {
    backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)', borderRadius: '3px', color: 'var(--fg)', padding: '2px 6px',
  },
  '.cm-button': {
    backgroundImage: 'none', backgroundColor: 'var(--bg)', border: '1px solid var(--border-strong)', borderRadius: '3px',
    color: 'var(--fg)', padding: '2px 8px',
  },
  '.cm-tooltip': { backgroundColor: 'var(--bg-overlay)', border: '1px solid var(--border)', borderRadius: '4px', boxShadow: 'var(--shadow-popover)' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', fontSize: '12px' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent-subtle)', color: 'var(--fg)' },
});

function language(lang: EditorLanguage): Extension {
  switch (lang) {
    case 'html':
      return html({ selfClosingTags: false, autoCloseTags: false });
    case 'css':
      return css();
    case 'javascript':
      return javascript();
    case 'json':
      return javascript();
    default:
      return [];
  }
}

export interface CodeEditorProps {
  value: string;
  onChange?: (value: string) => void;
  language: EditorLanguage;
  readOnly?: boolean;
  label: string;
  placeholder?: string;
  /** A history kept outside the editor: ⌘Z and ⇧⌘Z (⌘Y) call these, and the editor keeps none of its own. */
  onUndo?: () => void;
  onRedo?: () => void;
}

export default function CodeEditor({ value, onChange, language: lang, readOnly, label, placeholder, onUndo, onRedo }: CodeEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const langSlot = useRef(new Compartment());
  const roSlot = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const historyRef = useRef({ onUndo, onRedo });
  const initial = useRef({ value, lang, readOnly, label, placeholder, own: !onUndo });
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
    historyRef.current = { onUndo, onRedo };
  });

  // The editor is made once; later value, language and readOnly changes are dispatched below
  useEffect(() => {
    const { value, lang, readOnly, label, placeholder, own } = initial.current;
    const kept = (fn: 'onUndo' | 'onRedo') => () => {
      historyRef.current[fn]?.();
      return true;
    };
    const el = host.current!;
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    const v = new EditorView({
      root,
      parent: root,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          own ? history() : [],
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion({ icons: false }),
          highlightActiveLine(),
          highlightSelectionMatches(),
          syntaxHighlighting(highlight),
          keymap.of([
            ...closeBracketsKeymap, ...defaultKeymap, ...searchKeymap,
            ...(own ? historyKeymap : [{ key: 'Mod-z', run: kept('onUndo') }, { key: 'Mod-Shift-z', run: kept('onRedo') }, { key: 'Mod-y', run: kept('onRedo') }]),
            ...completionKeymap, indentWithTab,
          ]),
          EditorState.tabSize.of(TAB_SIZE),
          indentUnit.of(' '.repeat(TAB_SIZE)),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          placeholder ? placeholderExt(placeholder) : [],
          langSlot.current.of(language(lang)),
          roSlot.current.of([EditorState.readOnly.of(!!readOnly), EditorView.editable.of(!readOnly)]),
          theme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(outside))) onChangeRef.current?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = v;
    return () => {
      v.destroy();
      view.current = null;
    };
  }, []);

  // a new value from outside, as the smallest change: what is the same at both ends stays, and so does the cursor
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const now = v.state.doc.toString();
    if (now === value) return;
    let from = 0;
    while (from < now.length && from < value.length && now[from] === value[from]) from++;
    let a = now.length;
    let b = value.length;
    while (a > from && b > from && now[a - 1] === value[b - 1]) {
      a--;
      b--;
    }
    v.dispatch({ changes: { from, to: a, insert: value.slice(from, b) }, annotations: outside.of(true) });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: langSlot.current.reconfigure(language(lang)) });
  }, [lang]);

  useEffect(() => {
    view.current?.dispatch({
      effects: roSlot.current.reconfigure([EditorState.readOnly.of(!!readOnly), EditorView.editable.of(!readOnly)]),
    });
  }, [readOnly]);

  return <div className="editor" ref={host} />;
}
