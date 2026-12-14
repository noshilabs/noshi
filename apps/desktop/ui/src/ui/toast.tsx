// ni-desktop-ui — toasts: short notes after an action ("Claim sent"), with an optional action ("Activity"). They are
// announced politely, wait while hovered or focused, and sit in a manual popover so they show above open dialogs.

import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { ActionIcon, type ActionName } from './icons/actions';
import { Glyph, InfoIcon, OkIcon, StopIcon } from './icons/glyphs';

export interface ToastInput {
  title: string;
  body?: string;
  tone?: 'ok' | 'danger' | 'info';
  /** The action it is about (a claim sent shows the claim icon); otherwise the tone's icon. */
  icon?: ActionName;
  action?: { label: string; onClick: () => void };
  /** ms; 0 keeps it until closed. */
  duration?: number;
}

interface Item extends ToastInput {
  id: number;
}

const ToastContext = createContext<(t: ToastInput) => void>(() => {});
export const useToast = () => useContext(ToastContext);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const region = useRef<HTMLElement>(null);
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const push = useCallback((t: ToastInput) => {
    const id = nextId++;
    setItems((xs) => [...xs.slice(-3), { ...t, id }]);
  }, []);

  useEffect(() => {
    const el = region.current as (HTMLElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el?.showPopover) return;
    try {
      if (el.matches(':popover-open')) el.hidePopover!();
      if (items.length) el.showPopover();
    } catch {
      // not supported: the region is a plain fixed element
    }
  }, [items]);

  return (
    <ToastContext.Provider value={push}>
      {children}
      <section ref={region} className="toasts" popover="manual" aria-live="polite" aria-label="Notifications">
        {items.map((t) => (
          <ToastView key={t.id} item={t} onClose={() => dismiss(t.id)} />
        ))}
      </section>
    </ToastContext.Provider>
  );
}

function ToastView({ item, onClose }: { item: Item; onClose: () => void }) {
  const [paused, setPaused] = useState(false);
  const duration = item.duration ?? 5000;
  useEffect(() => {
    if (paused || duration === 0) return undefined;
    const t = setTimeout(onClose, duration);
    return () => clearTimeout(t);
  }, [paused, duration, onClose]);
  const Icon = item.tone === 'danger' ? StopIcon : item.tone === 'ok' ? OkIcon : InfoIcon;
  return (
    <div
      className={cn('toast', item.tone && `toast--${item.tone}`)}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      {item.icon ? <ActionIcon name={item.icon} size={24} /> : <Icon size={16} />}
      <div className="toast__main">
        <div className="toast__title">{item.title}</div>
        {item.body && <div className="toast__body">{item.body}</div>}
      </div>
      <div className="toast__actions">
        {item.action && (
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => {
              item.action!.onClick();
              onClose();
            }}
          >
            {item.action.label}
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm btn--icon" aria-label="Dismiss" onClick={onClose}>
          <Glyph name="close" />
        </button>
      </div>
    </div>
  );
}
