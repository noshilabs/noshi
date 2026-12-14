// crash-ui — never a white box. A site in a frame is blank (white, in most engines) from the moment its frame exists
// until its own page has drawn. Two hooks keep that moment off the screen:
//
//   useArrived   true once the page in a frame has drawn. The previewed page says its color as soon as it has one
//                (lib/preview.ts: the message the bar takes its color from), which is the first moment there is
//                something of its own to show; until then the frame stays hidden and what is behind it shows. A page
//                that never says so is shown after ARRIVE_BY_MS anyway.
//   useNear      true once an element has come within most of a screen of the scroller it is in, and its turn has
//                come. A picture is only loaded then: a page of forty of them starts as fast as a page of four,
//                and scrolls without waiting on them.

import { type RefObject, useEffect, useState } from 'react';

/** A frame whose page hasn't said anything by then is shown as it is. */
const ARRIVE_BY_MS = 2_500;
/** How far past the scroller's edge counts as near: most of a screen, so a picture is there before it is reached. */
const NEAR_MARGIN = '80%';

// Making a frame holds the main thread for a moment, long enough to drop frames of a scroll. So pictures are made
// two at a time, when the page has a moment to spare, and never while something is being scrolled: they wait for the
// scroll to rest (their places show meanwhile) and then fill in.
const REST_MS = 140;
const waiting: (() => void)[] = [];
let scrolled = 0;
if (typeof addEventListener !== 'undefined') addEventListener('scroll', () => { scrolled = performance.now(); }, { capture: true, passive: true });
const spare = (job: () => void) => ('requestIdleCallback' in window ? requestIdleCallback(job, { timeout: 100 }) : setTimeout(job, 32));
function inTurn(job: () => void): void {
  if (waiting.push(job) > 1) return;
  const step = () => {
    if (performance.now() - scrolled < REST_MS) { setTimeout(step, REST_MS); return; }
    waiting.shift()?.();
    waiting.shift()?.();
    if (waiting.length) spare(step);
  };
  spare(step);
}

/** Whether a message is a previewed page saying its color, from the frame in `box`. */
export function isArrival(e: Pick<MessageEvent, 'source' | 'data'>, frame: { contentWindow: unknown } | null | undefined): boolean {
  const said = (e.data ?? {}) as { niPreview?: unknown };
  return !!frame && e.source === frame.contentWindow && said.niPreview === 'color';
}

/** True once the page framed inside `box` has drawn; `waiting` is false while there is no frame yet. */
export function useArrived(box: RefObject<Element | null>, waiting: boolean): boolean {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const onMessage = (e: MessageEvent) => {
      if (!isArrival(e, box.current?.querySelector('iframe'))) return;
      // two frames on: what the page had drawn when it spoke has been put on the screen by then
      requestAnimationFrame(() => requestAnimationFrame(() => setArrived(true)));
    };
    addEventListener('message', onMessage);
    const anyway = window.setTimeout(() => setArrived(true), ARRIVE_BY_MS);
    return () => { removeEventListener('message', onMessage); window.clearTimeout(anyway); };
  }, [box, waiting]);
  return arrived;
}

/** True once `el` has come near the scroller it is in (`.cr-home`, else the window); it stays true. */
export function useNear(el: RefObject<Element | null>, always = false): boolean {
  // where nothing can tell (no IntersectionObserver), everything is near
  const [near, setNear] = useState(always || typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const node = el.current;
    if (near || !node) return;
    const seen = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      seen.disconnect();
      inTurn(() => setNear(true));
    }, { root: node.closest('.cr-home'), rootMargin: NEAR_MARGIN });
    seen.observe(node);
    return () => seen.disconnect();
  }, [el, near]);
  return near;
}
