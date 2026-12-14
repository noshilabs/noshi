// ni-desktop-ui — what several screens share: explorer and mirror links for the current network, the list search
// field that `/` focuses, name states and their marks, operation icons, the browser's plain pages, and a failed-load
// message.

import type { ReactNode } from 'react';
import type { Name, PlanKind } from '../backend/types';
import { ActionIcon, type ActionName, KindIcon as ActionKindIcon } from '../ui/icons/actions';
import { BackendError } from '../backend/types';
import { useSettings, useStatus } from '../app/data';
import { CheckIcon, PieIcon } from '../ui/icons/glyphs';
import { Badge, Button, Callout, Kbd, TextInput } from '../ui/primitives';

/**
 * Links for the current network: the explorer (ord) and the NI mirror (/ni/<name>/). None in the demo: its ids exist
 * only in this browser, so a link out would only find a 404.
 */
export function useLinks() {
  const status = useStatus().data;
  const settings = useSettings().data;
  const ep = status && settings && !status.demo ? settings.endpoints[status.network] : null;
  const explorer = ep?.explorer || null;
  return {
    explorer,
    inscription: (id: string) => (explorer ? `${explorer}/inscription/${id}` : null),
    tx: (txid: string) => (explorer ? `${explorer}/tx/${txid}` : null),
    output: (o: string) => (explorer ? `${explorer}/output/${o}` : null),
    address: (a: string) => (explorer ? `${explorer}/address/${a}` : null),
    /** The site on the mirror, by name or root id, optionally pinned to a version. */
    site: (nameOrRoot: string, version?: number) =>
      ep?.indexer ? `${ep.ord}/ni/${nameOrRoot}${version ? `@${version}` : ''}/` : explorer ? `${explorer}/content/${nameOrRoot}${version ? `?v=${version}` : ''}` : null,
  };
}

/** The list filter that `/` focuses. */
export function SearchField({
  value, onChange, placeholder, label,
}: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <TextInput
      wrapperClassName="page__search"
      data-page-search=""
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && value) {
          e.stopPropagation();
          onChange('');
        }
      }}
      placeholder={placeholder}
      prefix={<ActionIcon name="find" />}
      suffix={!value ? <Kbd combo="/" /> : undefined}
    />
  );
}

export function NameState({ state }: { state: Name['state'] }) {
  if (state === 'registered') return <Badge tone="final" dot>Yours</Badge>;
  return <Badge tone="pending" dot live>Claiming</Badge>;
}

/** A name's mark: a tick once it is in a block (yours), else a pie for the block it waits for. */
export function NameMark({ name: n }: { name: Name }) {
  return n.state === 'registered' ? <CheckIcon /> : <PieIcon part={0.5} tone="amber" />;
}

/** An operation's kind, by its action's icon (the same as in the toolbar, menus and dialogs). */
export function KindIcon({ kind }: { kind: PlanKind }) {
  return <ActionKindIcon kind={kind} className="kind-icon" />;
}

/** A plain page of the browser's own, centered on white. */
export function Page({ icon, title, children, foot }: { icon: ActionName; title: ReactNode; children?: ReactNode; foot?: ReactNode }) {
  return (
    <div className="nobody">
      <section className="nobody__box" aria-labelledby="browse-page-title">
        <ActionIcon name={icon} size={32} className="nobody__icon" />
        <div className="nobody__main">
          <h1 className="nobody__title" id="browse-page-title">{title}</h1>
          {children}
        </div>
      </section>
      {foot && <p className="nobody__foot">{foot}</p>}
    </div>
  );
}

export function LoadError({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <Callout
      tone="danger"
      title="This could not be loaded"
      actions={retry && <Button size="sm" action="reload" onClick={retry}>Try again</Button>}
    >
      {BackendError.from(error).message}
    </Callout>
  );
}
