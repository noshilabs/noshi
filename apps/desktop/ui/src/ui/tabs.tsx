// ni-desktop-ui — tabs (Radix): file-folder tabs of the time, an optional count after a label. A strip wider than the
// window scrolls sideways, with a fade at the edge that has more (a phone's Wallet tabs), and the current tab is
// scrolled into view.

import * as TabsPrimitive from '@radix-ui/react-tabs';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { cn } from './cn';

export function Tabs<T extends string>({
  value, onChange, items, children, label, className,
}: {
  value: T;
  onChange: (v: T) => void;
  items: { value: T; label: ReactNode; count?: number | undefined; alert?: boolean }[];
  children: ReactNode;
  label: string;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState<{ start: boolean; end: boolean }>({ start: false, end: false });
  const count = items.length;
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !count) return undefined;
    const check = () => {
      const start = el.scrollLeft > 2;
      const end = el.scrollWidth - el.clientWidth - el.scrollLeft > 2;
      setMore((m) => (m.start === start && m.end === end ? m : { start, end }));
    };
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      ro?.disconnect();
    };
  }, [count]);
  // the current tab in view, on a narrow strip (sideways only: the page doesn't move)
  useLayoutEffect(() => {
    const el = list.current;
    const tab = el?.querySelector<HTMLElement>(`[data-tab="${CSS.escape(value)}"]`);
    if (!el || !tab) return;
    const a = el.getBoundingClientRect();
    const b = tab.getBoundingClientRect();
    if (b.left < a.left) el.scrollLeft -= a.left - b.left + 24;
    else if (b.right > a.right) el.scrollLeft += b.right - a.right + 24;
  }, [value]);
  return (
    <TabsPrimitive.Root value={value} onValueChange={(v) => onChange(v as T)} className={cn('tabs', className)} activationMode="manual">
      <TabsPrimitive.List
        ref={list}
        className={cn('tabs__list', more.end && 'tabs__list--more', more.start && 'tabs__list--before')}
        aria-label={label}
      >
        {items.map((i) => (
          <TabsPrimitive.Trigger key={i.value} value={i.value} className="tabs__trigger" data-tab={i.value}>
            {i.label}
            {i.count !== undefined && i.count > 0 && (
              <span className={cn('tabs__count', i.alert && 'tabs__count--alert')}>{i.count}</span>
            )}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {children}
    </TabsPrimitive.Root>
  );
}

export function TabPanel({ value, children, className }: { value: string; children: ReactNode; className?: string }) {
  return (
    <TabsPrimitive.Content value={value} className={cn('tabs__content', className)}>
      {children}
    </TabsPrimitive.Content>
  );
}
