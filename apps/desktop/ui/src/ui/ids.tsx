// ni-desktop-ui — ids, addresses, txids and outpoints on screen: mono, shortened in the middle (shortId keeps what
// carries meaning), the full value in the tooltip, a copy button, and optionally a link to the explorer.

import { shortId } from '../lib/ids';
import { cn } from './cn';
import { useCopy } from './hooks';
import { ActionIcon } from './icons/actions';
import { CheckIcon } from './icons/glyphs';
import { Tooltip } from './primitives';

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      className={cn('mono-id__copy', className)}
      onClick={(e) => {
        e.stopPropagation();
        copy(value);
      }}
      aria-label={copied ? 'Copied' : label}
      data-copied={copied}
      title={copied ? 'Copied' : label}
    >
      {copied ? <CheckIcon size={14} /> : <ActionIcon name="copy" />}
    </button>
  );
}

export function MonoId({
  value, full, href, copy = true, label, className,
}: {
  value: string;
  /** Show the whole value (wrapping), not the short form. */
  full?: boolean;
  /** The explorer page for it. */
  href?: string | null;
  copy?: boolean;
  /** What it is, for the copy button: "Copy address". */
  label?: string;
  className?: string;
}) {
  const text = full ? value : shortId(value);
  const inner = href ? (
    <a className="mono-id__text" href={href} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()}>
      {text}
    </a>
  ) : (
    <span className="mono-id__text">{text}</span>
  );
  return (
    <span className={cn('mono-id', className)}>
      {full || text === value ? inner : <Tooltip content={<span className="mono">{value}</span>}>{inner}</Tooltip>}
      {copy && <CopyButton value={value} label={label ?? 'Copy'} />}
    </span>
  );
}

/** An external link with its icon, for "Open on explorer". */
export function ExternalAnchor({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className="btn btn--ghost btn--sm" href={href} target="_blank" rel="noreferrer noopener">
      {children}
      <ActionIcon name="open" />
    </a>
  );
}
