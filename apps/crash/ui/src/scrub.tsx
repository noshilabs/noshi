// crash-ui — the scrubber beside a long list in time (Files): a rail from the newest at the top to the oldest at the
// bottom, a tick for every month and a longer one with its number for every year, and a mark where the list is now.
//
//   pointed at       the month under the pointer is said beside it, small
//   pressed, drawn   the ticks near the pointer swell (the months come apart where you are), the month and year are
//                    said large beside it, and a month held still for a moment is asked for ahead (`onAim`), so that
//                    letting go there lands at once; on letting go the list goes there (`onGo`)
//   the list moves   the mark follows, and says the month it is at while it moves
//
// From the keys: Up and Down choose a month, Page Up and Page Down a year, Enter goes there, Escape lets go.

import { type KeyboardEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A month as people say it: "March 2024". */
export const monthOf = (time: number): string => {
  const d = new Date(time * 1000);
  return `${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
};

/** A month as a key: "2024-03". */
export const monthKey = (time: number): string => {
  const d = new Date(time * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** The last moment of `time`'s month, plus `by` months: where the list goes for that month, its newest first. */
export function monthEnd(time: number, by = 0): number {
  const d = new Date(time * 1000);
  return Math.floor(new Date(d.getFullYear(), d.getMonth() + by + 1, 1).getTime() / 1000) - 1;
}

/** How far from the pointer, as a part of the rail, the ticks swell. */
const LENS = 0.09;
/** How long a month must be held under the pointer before it is asked for ahead. */
const AIM_MS = 220;
/** How long the mark says its month after the list stops. */
const SAY_MS = 1200;

export function Scrubber({ newest, oldest, at, going, onGo, onAim }: {
  /** the top of the rail and its bottom, seconds since 1970 */
  newest: number;
  oldest: number;
  /** when the files at the top of the window were made, if known */
  at: number | null;
  /** a month it is on its way to: said on the rail until the list is there */
  going: number | null;
  /** go to a month: the moment its newest files are from */
  onGo: (time: number) => void;
  /** a month held under the pointer: worth asking for ahead */
  onAim?: (time: number) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  // the month under the pointer, pressed (aiming) or only pointed at (hover); and where on the rail it is
  const [aiming, setAiming] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [pointer, setPointer] = useState<number | null>(null);
  const span = Math.max(1, newest - oldest);
  const place = (time: number) => Math.min(1, Math.max(0, (newest - time) / span));
  const timeAt = (y: number) => {
    const box = rail.current!.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (y - box.top) / box.height));
    return { time: Math.min(monthEnd(newest), monthEnd(newest - f * span)), f };
  };

  // every month on the rail, its first moment and where it sits; January carries its year
  const months = useMemo(() => {
    const out: { key: string; f: number; year: number | null }[] = [];
    const d = new Date(newest * 1000);
    let m = new Date(d.getFullYear(), d.getMonth(), 1);
    while (m.getTime() / 1000 > oldest) {
      out.push({ key: `${m.getFullYear()}-${m.getMonth()}`, f: Math.min(1, Math.max(0, (newest - m.getTime() / 1000) / span)), year: m.getMonth() === 0 ? m.getFullYear() : null });
      m = new Date(m.getFullYear(), m.getMonth() - 1, 1);
    }
    return out;
  }, [newest, oldest, span]);
  // years whose number is said: none closer than a few percent to the one above it
  const years = months.filter((m) => m.year !== null).filter((m, i, all) => i === 0 || m.f - all[i - 1]!.f > 0.05);

  // a month held still while pressed is asked for ahead
  const aimed = useRef(onAim);
  useEffect(() => { aimed.current = onAim; }, [onAim]);
  useEffect(() => {
    if (aiming === null) return;
    const t = window.setTimeout(() => aimed.current?.(aiming), AIM_MS);
    return () => clearTimeout(t);
  }, [aiming]);

  // the mark says its month while the list moves, and a moment after
  const [moving, setMoving] = useState(false);
  const before = useRef(at);
  useEffect(() => {
    if (at === before.current) return;
    before.current = at;
    setMoving(true);
    const t = window.setTimeout(() => setMoving(false), SAY_MS);
    return () => clearTimeout(t);
  }, [at]);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const { time, f } = timeAt(e.clientY);
    setAiming(time);
    setPointer(f);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const { time, f } = timeAt(e.clientY);
    setPointer(f);
    if (aiming !== null) setAiming(time);
    else setHover(time);
  };
  const up = () => {
    if (aiming !== null) onGo(aiming);
    setAiming(null);
  };
  const leave = () => {
    setHover(null);
    if (aiming === null) setPointer(null);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = aiming ?? monthEnd(at ?? newest);
    const by = { ArrowUp: 1, ArrowDown: -1, PageUp: 12, PageDown: -12 }[e.key];
    if (by) {
      e.preventDefault();
      const to = Math.min(monthEnd(newest), Math.max(monthEnd(oldest), monthEnd(from, by)));
      setAiming(to);
      setPointer(place(to));
    } else if (e.key === 'Enter' && aiming !== null) {
      onGo(aiming);
      setAiming(null);
    } else if (e.key === 'Escape') setAiming(null);
  };

  const said = aiming ?? going;
  const shown = said ?? at;
  // how much a tick swells: most at the pointer, none beyond the lens; only while pressed
  const swell = (f: number) => (aiming === null || pointer === null ? 0 : Math.max(0, 1 - Math.abs(f - pointer) / LENS));
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- vertical timeline rail with pointer-capture lens
    <div ref={rail} className={`cr-scrub${aiming !== null ? ' is-aiming' : ''}`} role="slider" tabIndex={0}
      aria-label="Go back to a month" aria-valuemin={oldest} aria-valuemax={newest} aria-valuenow={shown ?? newest}
      aria-valuetext={shown !== null ? monthOf(shown) : 'Newest'}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={leave}
      onPointerCancel={() => setAiming(null)} onKeyDown={key} onBlur={() => setAiming(null)}>
      <span className="cr-scrub__ticks" aria-hidden="true">
        {months.map((m) => {
          const s = swell(m.f);
          return (
            <span key={m.key} className={`cr-scrub__tick${m.year !== null ? ' is-year' : ''}`}
              style={{ top: `${m.f * 100}%`, transform: `translateY(-50%) scaleX(${1 + s * 2.2})`, opacity: 0.35 + s * 0.65 }} />
          );
        })}
      </span>
      {years.map((m) => <span key={m.key} className="cr-scrub__year" style={{ top: `${m.f * 100}%` }} aria-hidden="true">{m.year}</span>)}
      {shown !== null && (
        <span className="cr-scrub__at" style={{ top: `${place(shown) * 100}%` }} aria-hidden="true">
          {moving && said === null && hover === null && <span className="cr-scrub__note">{monthOf(shown)}</span>}
        </span>
      )}
      {said !== null ? (
        <span className="cr-scrub__say" style={{ top: `${place(said) * 100}%` }} aria-hidden="true">
          <b>{MONTHS[new Date(said * 1000).getMonth()]}</b>
          <span>{going !== null && aiming === null ? `Going to ${new Date(said * 1000).getFullYear()}…` : new Date(said * 1000).getFullYear()}</span>
        </span>
      ) : hover !== null && (
        <span className="cr-scrub__note cr-scrub__note--hover" style={{ top: `${place(hover) * 100}%` }} aria-hidden="true">{monthOf(hover)}</span>
      )}
    </div>
  );
}
