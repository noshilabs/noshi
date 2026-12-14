// ni-desktop-ui — a unified line diff with both line numbers and long unchanged stretches folded (lib/diff.ts).

import { useMemo } from 'react';
import { diffLines, diffStat, foldDiff } from '../lib/diff';
import { cn } from './cn';

export function DiffView({ before, after, title, context = 3 }: { before: string; after: string; title?: string; context?: number }) {
  const { rows, stat } = useMemo(() => {
    const lines = diffLines(before, after);
    return { rows: foldDiff(lines, context), stat: diffStat(lines) };
  }, [before, after, context]);
  const same = stat.added === 0 && stat.removed === 0;
  return (
    <div className="diff">
      <div className="diff__head">
        {title && <span className="mono">{title}</span>}
        <span className="diff__stat">
          <span className="diff__add">+{stat.added}</span> <span className="diff__del">{'−'}{stat.removed}</span>
        </span>
      </div>
      <div className="diff__body">
        <table className="diff__table" aria-label={title ? `Changes in ${title}` : 'Changes'}>
          <tbody>
            {same && (
              <tr className="diff__fold"><td colSpan={4}>No changes.</td></tr>
            )}
            {!same &&
              rows.map((r, i) =>
                r.op === '…' ? (
                  <tr key={i} className="diff__fold">
                    <td colSpan={4}>{`${r.skipped} unchanged line${r.skipped === 1 ? '' : 's'}`}</td>
                  </tr>
                ) : (
                  <tr key={i} className={cn('diff__row', r.op === '+' && 'diff__row--add', r.op === '-' && 'diff__row--del')}>
                    <td className="diff__num">{r.a ?? ''}</td>
                    <td className="diff__num">{r.b ?? ''}</td>
                    <td className="diff__sign">
                      {r.op === ' ' ? '' : r.op === '-' ? '\u2212' : '+'}
                      {r.op !== ' ' && <span className="sr-only">{r.op === '+' ? 'added' : 'removed'}</span>}
                    </td>
                    <td className="diff__text">{r.text || ' '}</td>
                  </tr>
                ),
              )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
