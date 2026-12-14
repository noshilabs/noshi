// ni-desktop-ui — step progress: where a claim or another operation is on its way to final (lib/names.ts builds the
// steps). Across on wide screens, down on narrow ones.

import type { Step } from '../lib/names';
import { cn } from './cn';
import { Glyph } from './icons/glyphs';

export function Steps({ steps, vertical, label = 'Progress' }: { steps: Step[]; vertical?: boolean; label?: string }) {
  const complete = steps.every((s) => s.status === 'done');
  return (
    <ol className={cn('steps', vertical && 'steps--vertical', complete && 'steps--complete')} aria-label={label}>
      {steps.map((s) => (
        <li
          key={s.key}
          className={cn('step', `step--${s.status}`)}
          aria-current={s.status === 'current' ? 'step' : undefined}
        >
          <span className="step__marker" aria-hidden="true">
            {s.status === 'done' && <Glyph name="tick" />}
            {s.status === 'failed' && <Glyph name="close" />}
          </span>
          <span className="step__label">
            {s.label}
            <span className="sr-only">{` (${s.status})`}</span>
          </span>
          <span className="step__detail">{s.detail || ' '}</span>
        </li>
      ))}
    </ol>
  );
}
