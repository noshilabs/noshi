// crash-ui — the wheel: the one sign, wherever noshi or an app in it has something under way. A rim with a lit arc
// that turns while the thing goes on, as long as the part of the way that is known to be behind; a full disc with
// a tick drawn in when it is done; an empty rim before it has begun.

export type Turn = 'todo' | 'now' | 'done';

const R = 8;
const ROUND = 2 * Math.PI * R;

/** `part` is how much of the way is behind, 0 to 1, where that can be said: without it the arc is a quarter. */
export function Wheel({ is = 'now', part = 0.25 }: { is?: Turn; part?: number }) {
  const lit = ROUND * Math.min(0.92, Math.max(0.12, part));
  return (
    <svg className={`cr-wheel is-${is}`} viewBox="0 0 20 20" aria-hidden="true">
      <circle className="cr-wheel__rim" cx="10" cy="10" r={R} />
      {is === 'now' && <circle className="cr-wheel__arc" cx="10" cy="10" r={R} strokeDasharray={`${lit} ${ROUND}`} />}
      {is === 'done' && <path className="cr-wheel__tick" d="M6.2 10.3l2.6 2.6 5-5.3" />}
    </svg>
  );
}
