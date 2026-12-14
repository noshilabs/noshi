// crash-ui — the tools that open beside the page, in one menu in the bar: Names, Sites and Inscribe. The places
// (Home, Files, the Market) stay buttons of their own, since each is a page; what opens over the side of a page is
// one button, Create, lit while one of them is open. ↑ and ↓ move in it, ↵ chooses, Esc closes.

import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { Icon } from './icons';

export interface Tool {
  label: string;
  /** What it is for: the item's title, shown when it is pointed at. */
  hint: string;
  icon: Parameters<typeof Icon>[0]['name'];
  panel: string;
}

export function CreateMenu({ tools, open: openPanel, onOpen }: { tools: Tool[]; open: string | null; onOpen: (panel: string) => void }) {
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const on = tools.find((t) => t.panel === openPanel) ?? null;

  useEffect(() => {
    if (!open) return undefined;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]')[at]?.focus();
  }, [open, at]);

  const show = (first: number) => {
    setAt(first);
    setOpen(true);
  };
  const choose = (tool: Tool) => {
    setOpen(false);
    onOpen(tool.panel);
  };
  const onTitleKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      show(0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      show(tools.length - 1);
    }
  };
  const onListKey = (e: KeyboardEvent) => {
    const k = e.key;
    if (k === 'ArrowDown') setAt((at + 1) % tools.length);
    else if (k === 'ArrowUp') setAt((at - 1 + tools.length) % tools.length);
    else if (k === 'Home') setAt(0);
    else if (k === 'End') setAt(tools.length - 1);
    else if (k === 'Escape') { setOpen(false); title.current?.focus(); }
    else if (k === 'Tab') setOpen(false);
    else if (k === 'Enter' || k === ' ') { const tool = tools[at]; if (tool) choose(tool); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div className="cr-create" ref={box}>
      <button ref={title} type="button" className={`cr-tool cr-app cr-create__title ${open || on ? 'is-on' : ''}`}
        aria-haspopup="menu" aria-expanded={open} title="Names, sites and inscriptions: they open beside the page"
        onClick={() => (open ? setOpen(false) : show(Math.max(0, tools.indexOf(on!))))} onKeyDown={onTitleKey}>
        <Icon name="plus" size={15} /><span>Create</span>
        <svg className="cr-create__chev" width="8" height="8" viewBox="0 0 8 8" aria-hidden="true"><path d="M1.5 3l2.5 2.5L6.5 3" fill="none" stroke="currentColor" strokeWidth="1.3" /></svg>
      </button>
      {open && (
        <div ref={list} className="cr-menu__list cr-create__list" role="menu" aria-label="Create" tabIndex={-1} onKeyDown={onListKey}>
          {tools.map((tool, n) => (
            <div key={tool.panel} role="menuitem" tabIndex={-1} aria-current={tool.panel === openPanel ? 'true' : undefined} title={tool.hint}
              className={`cr-create__item ${n === at ? 'is-on' : ''}`} onPointerEnter={() => setAt(n)} onClick={() => choose(tool)}>
              <Icon name={tool.icon} size={14} />
              <span>{tool.label}</span>
              {tool.panel === openPanel && <Icon name="check" size={13} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** A balance at a glance: four places under one LTC, fewer above, never more than there is. The exact sum is the
 *  wallet's (and the button's title). */
export function glance(litoshis: number): string {
  const ltc = litoshis / 1e8;
  const places = ltc >= 100 ? 2 : ltc >= 1 ? 3 : 4;
  const shown = Math.floor(ltc * 10 ** places) / 10 ** places;
  if (shown === 0 && litoshis > 0) return `<${(1 / 10 ** places).toFixed(places)}`;
  return shown.toLocaleString('en-US', { maximumFractionDigits: places });
}
