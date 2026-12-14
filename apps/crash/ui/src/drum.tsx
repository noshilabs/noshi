// crash-ui — a list on a drum: its rows lie round a wheel that turns under the pointer, the one in the middle is the
// one chosen, and the wheel has no end (after the last row comes the first again). It is a phone's picker wheel, made
// long: a dozen rows show at once, each a little smaller and fainter the further round it is.
//
// It turns with the scroll wheel or two fingers, with a drag, and with the arrow keys; left alone, it settles with a
// row in the middle. A press on a row brings it to the middle; a press on the row that is there (or ↵) opens it.
// It can be told which row to stand at (`at`): it starts there, and turns to it the short way whenever that changes.
// And it says which row is in the middle as the person turns it (`onChoose`), each time another comes there and
// again when it rests: a turn it was told to make is not the person's, and says nothing.
// The rows are drawn where they are on the drum each frame (a rotation about the drum's axis, in the page's own
// perspective), and only the rows that show are there at all.
//
// While its list is on its way it turns all the same, with the shapes of rows in their places, so the wheel over it
// is never refused; the names come in where it is, without a jump.
//
// The drum is as high as the box it is put in (the page says how high: beside a picture, as high as the picture), and
// is shaped to fit: as many rows of the usual height as go round its face; or, when the list is shorter than that,
// the whole list once, spread a little wider, so that no row is ever on its face twice.

import { type KeyboardEvent, type PointerEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface DrumRow {
  key: string;
  label: string;
  /** Not known yet: the row's shape stands in its place, and turns with the rest. */
  ghost?: boolean;
  /** What stands at the row's end: a count, say. */
  detail?: string;
}

/** A row's height on the drum's face, and the most it is stretched to when a short list is spread out. */
const ROW_PX = 34;
const ROW_MOST_PX = 46;
/** How far round the drum shows, each way from the middle: past it a row has turned out of sight. */
const ARC = (58 * Math.PI) / 180;
/** Left alone this long, it settles on a row. */
const SETTLES_AFTER_MS = 110;
/** A press that moved less than this is a press, not a drag. */
const DRAG_PX = 4;

const mod = (n: number, by: number): number => ((n % by) + by) % by;

/** The drum for a box `height` high and a list of `count`: a row's height, the angle from one to the next, the
 *  radius, and how many rows show each side of the middle. */
export function shape(height: number, count: number): { row: number; step: number; radius: number; side: number } {
  const most = Math.max(1, Math.floor((count - 1) / 2));
  let row = ROW_PX;
  let radius = Math.max(row, (height - row) / (2 * Math.sin(ARC)));
  let step = 2 * Math.atan(row / (2 * radius));
  let side = Math.max(1, Math.floor(ARC / step));
  if (side > most) {
    side = most;
    step = ARC / side;
    radius = height / (2 * Math.sin(ARC) + 2 * Math.tan(step / 2));
    row = Math.min(ROW_MOST_PX, 2 * radius * Math.tan(step / 2));
    radius = row / (2 * Math.tan(step / 2));
  }
  return { row, step, radius, side };
}

export function Drum({ rows, label, at: stand, onOpen, onChoose }: {
  rows: DrumRow[]; label: string;
  /** The row it stands at: where it starts, and where it turns to when this changes. Left out, it stays where the
   *  person left it. */
  at?: number;
  onOpen: (index: number) => void;
  /** The row in the middle, as the person turns the drum: each one as it comes there, and (`resting`) the one it
   *  comes to rest on. */
  onChoose?: (index: number, resting: boolean) => void;
}) {
  // where the drum is turned to, in rows: 2.5 is half way from the third row to the fourth
  const [at, setAt] = useState(stand ?? 0);
  const turn = useRef({ at: stand ?? 0, to: null as number | null, frame: 0, settle: 0, middle: Math.round(stand ?? 0), told: false });
  // what the page asks to be told, as it last gave it: a turn that is under way tells the page of today, not the
  // one that set it going, and the drum's own steps stay the same from one drawing of the page to the next
  const chose = useRef(onChoose);
  useLayoutEffect(() => { chose.current = onChoose; }, [onChoose]);
  const box = useRef<HTMLDivElement>(null);
  const still = useRef(typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const count = rows.length;
  // as high as its box: measured before it is first seen, and again whenever the box changes
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    setHeight(node.clientHeight);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const seen = new ResizeObserver(() => setHeight(node.clientHeight));
    seen.observe(node);
    return () => seen.disconnect();
  }, []);
  const drum = shape(height, count);
  const rowPx = useRef(drum.row);
  useLayoutEffect(() => { rowPx.current = drum.row; }, [drum.row]);

  /** Another row has come to the middle (or, `resting`, the drum has stopped on one): said, when the person is the
   *  one turning it. */
  const say = useCallback((resting: boolean) => {
    const t = turn.current;
    const middle = Math.round(t.at);
    if (middle === t.middle && !resting) return;
    t.middle = middle;
    if (!t.told) chose.current?.(mod(middle, count), resting);
  }, [count]);

  /** Turns to a row: the person's turn, unless the drum was `told` to. */
  const turnTo = useCallback((to: number, told = false) => {
    const t = turn.current;
    t.told = told;
    cancelAnimationFrame(t.frame);
    t.to = to;
    const step = () => {
      if (t.to === null) return;
      const left = t.to - t.at;
      if (still.current || Math.abs(left) < 0.004) {
        t.at = t.to;
        t.to = null;
        setAt(t.at);
        say(true);
        return;
      }
      t.at += left * 0.22;
      setAt(t.at);
      say(false);
      t.frame = requestAnimationFrame(step);
    };
    t.frame = requestAnimationFrame(step);
  }, [say]);

  /** Turned by hand: where it is now, and (left alone) it settles on the nearest row. */
  const turned = useCallback((next: number) => {
    const t = turn.current;
    t.told = false;
    cancelAnimationFrame(t.frame);
    clearTimeout(t.settle);
    t.to = null;
    t.at = next;
    setAt(next);
    say(false);
    t.settle = window.setTimeout(() => turnTo(Math.round(turn.current.at)), SETTLES_AFTER_MS);
  }, [turnTo, say]);

  // told to stand at another row: it turns there the short way round, and says nothing of it
  useEffect(() => {
    if (stand === undefined || count === 0) return;
    const now = turn.current.to ?? Math.round(turn.current.at);
    const by = mod(stand - now + Math.floor(count / 2), count) - Math.floor(count / 2);
    if (by !== 0) turnTo(now + by, true);
  }, [stand, count, turnTo]);

  // the scroll wheel turns the drum, and not the page under it: the drum has no end to scroll past
  useEffect(() => {
    const node = box.current;
    if (!node) return undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      turned(turn.current.at + (e.deltaMode === 1 ? e.deltaY : e.deltaY / rowPx.current));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [turned]);
  useEffect(() => () => {
    cancelAnimationFrame(turn.current.frame);
    clearTimeout(turn.current.settle);
  }, []);

  // a drag turns it with the pointer; let go, it carries on a little the way it was going and settles
  const drag = useRef<{ y: number; at: number; moved: boolean; last: number; speed: number; time: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    drag.current = { y: e.clientY, at: turn.current.at, moved: false, last: e.clientY, speed: 0, time: e.timeStamp };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const by = e.clientY - d.y;
    if (!d.moved && Math.abs(by) < DRAG_PX) return;
    if (!d.moved) e.currentTarget.setPointerCapture(e.pointerId);
    d.moved = true;
    d.speed = (d.last - e.clientY) / drum.row / Math.max(1, e.timeStamp - d.time);
    d.last = e.clientY;
    d.time = e.timeStamp;
    turned(d.at - by / drum.row);
  };
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.moved) {
      clearTimeout(turn.current.settle);
      turnTo(Math.round(turn.current.at + d.speed * 160));
      return;
    }
    // a press: on the row in the middle it opens it; on another, that row comes to the middle
    const row = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-slot]') : null;
    if (!row) return;
    const slot = Number(row.dataset.slot);
    const base = Math.round(turn.current.at);
    if (slot === 0) onOpen(mod(base, count));
    else turnTo(base + slot);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const base = turn.current.to ?? Math.round(turn.current.at);
    const by = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : e.key === 'PageDown' ? 4 : e.key === 'PageUp' ? -4 : 0;
    if (by !== 0) {
      e.preventDefault();
      clearTimeout(turn.current.settle);
      turnTo(base + by);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(mod(base, count));
    }
  };

  if (count === 0) return null;
  const base = Math.round(at);
  const part = at - base;
  const slots = Array.from({ length: drum.side * 2 + 1 }, (_, n) => n - drum.side);
  const chosen = rows[mod(base, count)]!;
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <div ref={box} className="cr-drum" role="listbox" aria-label={label} aria-orientation="vertical" tabIndex={0}
      aria-activedescendant={`cr-drum-${chosen.key}`}
      onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
      onPointerCancel={() => { drag.current = null; }}>
      {height > 0 && (
        <>
          <div className="cr-drum__band" style={{ height: drum.row }} aria-hidden="true" />
          <div className="cr-drum__turn" style={{ transform: `translateZ(${-drum.radius}px)` }}>
            {slots.map((slot) => {
              const row = rows[mod(base + slot, count)]!;
              const angle = (slot - part) * drum.step;
              return (
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                <div key={slot} id={slot === 0 ? `cr-drum-${row.key}` : undefined} role="option" aria-selected={slot === 0}
                  data-slot={slot} className={slot === 0 ? 'cr-drum__row is-on' : 'cr-drum__row'}
                  style={{ height: drum.row, marginTop: -drum.row / 2, opacity: Math.max(0, Math.cos(angle)) ** 1.3, transform: `rotateX(${-angle}rad) translateZ(${drum.radius}px)` }}>
                  {row.ghost ? <span className="cr-drum__ghost" style={{ width: row.label }} />
                    : <span className="cr-drum__label">{row.label}</span>}
                  {row.detail && <span className="cr-drum__detail">{row.detail}</span>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
