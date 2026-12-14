// ni-desktop-ui — Sites: every site of this wallet, published or still a draft, with its name, what is ready to
// publish, its version and its size against a floppy. A row opens the site's editor.

import type { ColumnDef } from '@tanstack/react-table';
import { useMemo, useState } from 'react';
import type { Site } from '../backend/types';
import { formatBytes, plural, relativeTime } from '../lib/format';
import { FLOPPY } from '../lib/paths';
import { useSites, useWallet } from '../app/data';
import { navigate } from '../app/router';
import { Page } from '../app/shell';
import { useNow } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { Button, EmptyState } from '../ui/primitives';
import { DataTable } from '../ui/table';
import { LoadError, SearchField } from './common';
import { NoWallet } from './NoWallet';

export function Sites() {
  const wallet = useWallet().data;
  if (wallet === null) return <NoWallet title="Sites" what="Your homepages: made here, published on Litecoin, a version at a time." />;
  return <SiteList />;
}

function SiteList() {
  const sites = useSites();
  const [q, setQ] = useState('');
  const now = useNow(10_000);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (sites.data ?? []).filter((s) => !t || s.title.toLowerCase().includes(t) || (s.name ?? '').includes(t));
  }, [sites.data, q]);

  const columns = useMemo<ColumnDef<Site>[]>(() => [
    {
      id: 'title', header: 'Site', accessorFn: (s) => s.title,
      cell: ({ row }) => (
        <span className="cell-icon">
          <ActionIcon name="sites" />
          <span className="cell-main">{row.original.title}</span>
        </span>
      ),
    },
    { id: 'name', header: 'Name', accessorFn: (s) => s.name ?? '', cell: ({ row }) => row.original.name ?? <span className="is-muted">No name yet</span>, meta: { width: '150px' } },
    {
      id: 'version', header: 'Version', accessorFn: (s) => s.head?.number ?? 0,
      cell: ({ row }) => {
        const h = row.original.head;
        if (!h) return <span className="is-muted">None yet</span>;
        return <span>Version {h.number}{!h.height && <span className="is-muted"> (on its way)</span>}</span>;
      },
      meta: { width: '150px', wide: true },
    },
    {
      id: 'size', header: 'Files', accessorFn: (s) => s.bytes,
      cell: ({ row }) => (
        <span>{row.original.files} <span className="is-muted">· {formatBytes(row.original.bytes)}{row.original.bytes > FLOPPY ? ', over a floppy' : ''}</span></span>
      ),
      meta: { width: '140px', wide: true },
    },
    {
      id: 'changes', header: 'Status', accessorFn: (s) => s.changes,
      cell: ({ row }) => {
        const s = row.original;
        if (!s.root) return <span className="is-muted">Not published yet</span>;
        return s.changes ? <span><span className="dot dot--pending" aria-hidden="true" />{plural(s.changes, 'change')} to publish</span> : <span className="is-yes">Published</span>;
      },
      meta: { width: '170px' },
    },
    {
      id: 'updated', header: 'Updated', accessorFn: (s) => s.updatedAt,
      cell: ({ row }) => <span className="is-muted">{relativeTime(row.original.updatedAt, now)}</span>,
      meta: { align: 'right', width: '110px', wide: true },
    },
  ], [now]);

  return (
    <Page
      fill
      title="Sites"
      description="Your sites. Each one lives on Litecoin as versions: publishing writes only what changed, and every version stays."
      actions={<Button variant="primary" action="new-site" onClick={() => navigate('/sites/new')}>New site…</Button>}
      toolbar={<SearchField value={q} onChange={setQ} placeholder="Filter sites" label="Filter sites" />}
    >
      {sites.error ? (
        <div className="page__pad"><LoadError error={sites.error} retry={() => void sites.refetch()} /></div>
      ) : (
        <DataTableSites rows={rows} columns={columns} loading={sites.isPending} q={q} />
      )}
    </Page>
  );
}


function DataTableSites({ rows, columns, loading, q }: { rows: Site[]; columns: ColumnDef<Site>[]; loading: boolean; q: string }) {
  return (
    <DataTable
      label="Sites"
      data={rows}
      columns={columns}
      loading={loading}
      getRowId={(s) => s.id}
      onOpen={(s) => navigate(`/sites/${encodeURIComponent(s.id)}`)}
      empty={
        q ? `No site matches "${q}".` : (
          <EmptyState compact icon={<ActionIcon name="new-site" size={32} />} title="No sites yet" actions={<Button action="new-site" onClick={() => navigate('/sites/new')}>New site…</Button>}>
            Start from a template, a folder or a blank page.
          </EmptyState>
        )
      }
    />
  );
}
