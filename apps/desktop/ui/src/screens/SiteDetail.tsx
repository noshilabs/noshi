// ni-desktop-ui — one site: Edit first, its files against the published version, and History (versions, a diff of any
// two, restore). Edit opens a page as it looks, Composer's way (screens/Composer.tsx: Normal, HTML Source, Preview);
// a style sheet or script opens in the code editor beside the sandboxed preview. Publish is a dialog
// (screens/Publish.tsx), from the header's default button, the toolbar, File → Publish or ?tab=publish.

import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import { ActionIcon } from '../ui/icons/actions';
import { Glyph, PageIcon, PictureIcon, StyleIcon } from '../ui/icons/glyphs';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackendError, type SiteFile, type SiteVersion } from '../backend/types';
import { diffTrees } from '../lib/diff';
import { formatBytes, formatHeight, plural, relativeTime } from '../lib/format';
import { contentTypeFor, editorLanguage, FLOPPY, isHtml, isImageType, normalizePath, shortType } from '../lib/paths';
import { formatLocation } from '../lib/location';
import { base64, previewPath } from '../lib/preview';
import { useBackend } from '../app/backend';
import { browseHref, browseTo } from '../app/browse';
import { qk, useDraftFiles, useFile, useSite, useSiteFiles, useVersions } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { useReview } from '../app/review';
import { setQuery, useRoute } from '../app/router';
import { setInfoOpen } from '../app/session';
import { Page } from '../app/shell';
import { cn } from '../ui/cn';
import { DiffView } from '../ui/diff';
import { Dialog } from '../ui/dialog';
import { CodeEditor } from '../ui/editor';
import { useNarrow, useNow } from '../ui/hooks';
import { MonoId } from '../ui/ids';
import {
  Badge, Button, DropdownMenu, EmptyState, Field, IconButton, MenuItem, MenuSeparator, Meter, Panel, Segmented, Select,
  SkeletonLines, TextInput,
} from '../ui/primitives';
import { SitePreview } from '../ui/preview';
import type { ComposerView } from './Composer';

/** Composer, loaded when a page is first edited (it brings the HTML source model and the edit runtime). */
const Composer = lazy(() => import('./Composer').then((m) => ({ default: m.Composer })));
import { DataTable } from '../ui/table';
import { TabPanel, Tabs } from '../ui/tabs';
import { useToast } from '../ui/toast';
import { LoadError, useLinks } from './common';
import { PublishDialog } from './Publish';

type Tab = 'files' | 'editor' | 'publish' | 'history';

const FILE_STATE: Record<SiteFile['state'], ReactNode> = {
  new: <Badge tone="accent">New</Badge>,
  changed: <Badge tone="pending">Changed</Badge>,
  same: <Badge>Published</Badge>,
  removed: <Badge tone="failed">Removed</Badge>,
};

export function SiteDetail({ id }: { id: string }) {
  const site = useSite(id);
  const files = useSiteFiles(id);
  const route = useRoute();
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const dialogs = useDialogs();
  const asked = (route.query.get('tab') as Tab | null) ?? 'editor';
  // ?tab=publish opens the Publish dialog over the editor
  const tab: Tab = asked === 'publish' ? 'editor' : asked;
  const s = site.data;

  if (site.error) return <Page title="Site" crumbs={[{ label: 'Sites', to: '/sites' }]}><LoadError error={site.error} retry={() => void site.refetch()} /></Page>;
  const changes = s?.changes ?? 0;
  // The site as visitors see it, in the app's browser: by its name, or by its root until it has one
  const live = s?.name ?? s?.root ?? null;

  return (
    <Page
      fill
      className="site-page"
      title={
        <span className="title-row">
          {s?.title ?? 'Site'}
          {s?.name && <span className="title-row__name">{s.name}</span>}
        </span>
      }
      crumbs={[{ label: 'Sites', to: '/sites' }]}
      description={
        s ? (
          s.root
            ? `${s.head ? `Version ${s.head.number}${s.head.height ? ' is live' : ' is on its way'}` : 'No versions yet'}. ${changes ? `${plural(changes, 'change')} ready to publish.` : 'Nothing new to publish.'}`
            : 'Not published yet: the first Publish puts it on Litecoin as version 1.'
        ) : undefined
      }
      actions={
        <>
          {live && <a className="btn" href={browseHref(live)}><ActionIcon name="sites" />View live</a>}
          {s?.name && <Button action="share" onClick={() => dialogs.open({ kind: 'share', name: s.name! })}>Share…</Button>}
          <DropdownMenu label="More" align="end" trigger={<IconButton label="More" icon={<Glyph name="more" />} tooltip={false} />}>
            <MenuItem action="restore" disabled={!s?.head || !changes} onSelect={async () => {
              await backend.discardChanges({ id });
              void qc.invalidateQueries({ queryKey: ['file', id] });
              void qc.invalidateQueries({ queryKey: qk.site(id) });
              toast({ title: 'Changes discarded', body: `Back to version ${s?.head?.number}.` });
            }}>Discard changes</MenuItem>
            <MenuSeparator />
            <MenuItem action="info" disabled={!live || !s?.head} onSelect={() => {
              if (!live) return;
              setInfoOpen(true);
              browseTo(live);
            }}>Page Info…</MenuItem>
          </DropdownMenu>
          <Button variant="primary" action="publish" onClick={() => dialogs.open({ kind: 'publish', siteId: id })} disabled={!s || (!!s.root && changes === 0)}>
            Publish…
          </Button>
        </>
      }
    >
      <Tabs<Tab>
        label="Site"
        value={tab}
        onChange={(t) => setQuery({ tab: t === 'editor' ? null : t, file: t === 'editor' ? route.query.get('file') : null })}
        className="site-tabs"
        items={[
          { value: 'editor', label: <><ActionIcon name="edit" />Edit</> },
          { value: 'files', label: <><PageIcon size={16} />Files</>, count: s?.files },
          { value: 'history', label: <><ActionIcon name="history" />History</>, count: s?.versions },
        ]}
      >
        <TabPanel value="editor" className="tab-fill">
          {files.data && <EditorTab id={id} files={files.data} />}
        </TabPanel>
        <TabPanel value="files" className="tab-fill">
          <FilesTab id={id} files={files.data} loading={files.isPending} />
        </TabPanel>
        <TabPanel value="history" className="tab-scroll">
          <HistoryTab id={id} />
        </TabPanel>
      </Tabs>
      {asked === 'publish' && s && <PublishDialog siteId={id} onClose={() => setQuery({ tab: null })} onDone={() => setQuery({ tab: 'history' })} />}
    </Page>
  );
}

// ---------------------------------------------------------------- files

function FilesTab({ id, files, loading }: { id: string; files: SiteFile[] | undefined; loading: boolean }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const links = useLinks();
  const picker = useRef<HTMLInputElement>(null);
  const [newFile, setNewFile] = useState(false);
  const bytes = (files ?? []).filter((f) => f.state !== 'removed').reduce((n, f) => n + f.bytes, 0);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.siteFiles(id) });
    void qc.invalidateQueries({ queryKey: qk.site(id) });
  };
  const add = async (list: FileList) => {
    let added = 0;
    for (const f of list) {
      const path = f.name;
      if (normalizePath(path) !== path) {
        toast({ title: `${path} was skipped`, body: 'File names use letters, digits, - _ . and /.', tone: 'danger' });
        continue;
      }
      await backend.writeFile({ id, path, base64: base64(new Uint8Array(await f.arrayBuffer())) });
      void qc.invalidateQueries({ queryKey: qk.file(id, path) });
      added++;
    }
    refresh();
    if (added) toast({ title: `${plural(added, 'file')} added`, tone: 'ok' });
  };

  const columns = useMemo<ColumnDef<SiteFile>[]>(() => [
    {
      id: 'path', header: 'Path', accessorFn: (f) => f.path,
      cell: ({ row }) => (
        <span className="file-cell">
          {isImageType(row.original.contentType) ? <PictureIcon /> : row.original.path.endsWith('.css') ? <StyleIcon /> : <PageIcon />}
          <span className={cn('mono', row.original.state === 'removed' && 'is-struck')}>{row.original.path}</span>
        </span>
      ),
    },
    { id: 'type', header: 'Type', accessorFn: (f) => shortType(f.contentType), meta: { width: '90px', muted: true, wide: true } },
    { id: 'size', header: 'Size', accessorFn: (f) => f.bytes, cell: ({ row }) => formatBytes(row.original.bytes), meta: { width: '90px', align: 'right' } },
    { id: 'state', header: 'State', accessorFn: (f) => f.state, cell: ({ row }) => FILE_STATE[row.original.state], meta: { width: '120px' } },
    {
      id: 'ins', header: 'Inscription', accessorFn: (f) => f.inscriptionId ?? '',
      cell: ({ row }) => {
        const f = row.original;
        if (f.state === 'new' || f.state === 'changed') return <span className="is-muted">On publish</span>;
        return f.inscriptionId ? <MonoId value={f.inscriptionId} href={links.inscription(f.inscriptionId)} /> : null;
      },
      meta: { width: '210px', wide: true },
    },
  ], [links]);

  return (
    <div className="files-tab">
      <div className="tab-toolbar">
        <input ref={picker} type="file" multiple className="sr-only" onChange={(e) => e.target.files && void add(e.target.files)} />
        <Button size="sm" action="folder" onClick={() => picker.current?.click()}>Add files</Button>
        <Button size="sm" action="new" onClick={() => setNewFile(true)}>New file</Button>
        <span className="spacer" />
        <div className="floppy" title="Sites are meant to fit a 3.5-inch floppy: 1.44 MB">
          <span className="floppy__label">{formatBytes(bytes)} of 1.44 MB</span>
          <Meter value={bytes} max={FLOPPY} label="Space used on the floppy" />
        </div>
      </div>
      <DataTable
        label="Files"
        data={files ?? []}
        columns={columns}
        loading={loading}
        getRowId={(f) => f.path}
        onOpen={(f) => f.state !== 'removed' && setQuery({ tab: 'editor', file: f.path })}
        dense
      />
      <NewFileDialog open={newFile} id={id} onClose={() => setNewFile(false)} onCreated={(path) => {
        refresh();
        setQuery({ tab: 'editor', file: path });
      }} />
    </div>
  );
}

function NewFileDialog({ open, id, onClose, onCreated }: { open: boolean; id: string; onClose: () => void; onCreated: (path: string) => void }) {
  const backend = useBackend();
  const [path, setPath] = useState('page.html');
  const [error, setError] = useState<string | null>(null);
  const valid = normalizePath(path.trim()) === path.trim();
  const submit = async () => {
    try {
      const p = path.trim();
      const body = isHtml(p) ? '<!DOCTYPE html>\n<html>\n<head>\n<meta charset="utf-8">\n<title></title>\n</head>\n<body>\n\n</body>\n</html>\n' : '';
      await backend.writeFile({ id, path: p, text: body || '\n' });
      onClose();
      onCreated(p);
    } catch (e) {
      setError(BackendError.from(e).message);
    }
  };
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="New file"
      description="A path in the site, like about.html or css/extra.css."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!valid} onClick={() => void submit()}>Create</Button></>}
    >
      <form onSubmit={(e) => {
        e.preventDefault();
        if (valid) void submit();
      }}>
        <Field label="Path" error={error ?? (!valid && path ? 'Use letters, digits, - _ . and /, without a leading /.' : undefined)} hint={valid ? `Inscribed as ${contentTypeFor(path.trim())}` : undefined}>
          <TextInput mono value={path} onChange={(e) => setPath(e.target.value)} data-autofocus="" />
        </Field>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- editor beside preview

type Pane = 'files' | 'code' | 'preview';

function EditorTab({ id, files }: { id: string; files: SiteFile[] }) {
  const [view, setView] = useState<ComposerView>('normal');
  const route = useRoute();
  const backend = useBackend();
  const qc = useQueryClient();
  const narrow = useNarrow();
  const live = files.filter((f) => f.state !== 'removed');
  const paths = live.map((f) => f.path);
  const active = route.query.get('file') && paths.includes(route.query.get('file')!) ? route.query.get('file')! : (paths.includes('index.html') ? 'index.html' : paths[0] ?? null);
  const [pane, setPane] = useState<Pane>('code');
  const [page, setPage] = useState<string | null>(null);
  const [saving, setSaving] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [buffers, setBuffers] = useState<Record<string, string>>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { files: previewFiles } = useDraftFiles(id, buffers);
  const activeFile = useFile(id, active);
  const meta = live.find((f) => f.path === active);
  const text = active ? buffers[active] ?? activeFile.data?.text ?? null : null;

  const shown = previewPath(paths, page ?? (active && isHtml(active) ? active : null));

  const onChange = useCallback((value: string) => {
    if (!active) return;
    setBuffers((b) => ({ ...b, [active]: value }));
    setSaving('saving');
    if (timer.current) clearTimeout(timer.current);
    const path = active;
    timer.current = setTimeout(async () => {
      await backend.writeFile({ id, path, text: value });
      void qc.invalidateQueries({ queryKey: qk.siteFiles(id) });
      void qc.invalidateQueries({ queryKey: qk.site(id) });
      setSaving('saved');
    }, 450);
  }, [active, backend, id, qc]);

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const openPath = useCallback((p: string) => {
    setPage(isHtml(p) ? p : null);
    setQuery({ file: p });
  }, []);

  const list = (
    <nav className="filelist" aria-label="Files">
      <div className="filelist__head">Files</div>
      <ul>
        {live.map((f) => (
          <li key={f.path}>
            <button
              type="button"
              className={cn('filelist__item', f.path === active && 'is-active')}
              aria-current={f.path === active ? 'true' : undefined}
              onClick={() => {
                openPath(f.path);
                if (narrow) setPane('code');
              }}
            >
              {isImageType(f.contentType) ? <PictureIcon /> : f.path.endsWith('.css') ? <StyleIcon /> : <PageIcon />}
              <span className="mono">{f.path}</span>
              {f.state === 'new' && <span className="filelist__dot filelist__dot--new" title="New" />}
              {f.state === 'changed' && <span className="filelist__dot filelist__dot--changed" title="Changed" />}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );

  const editor = (
    <div className="editor-pane">
      <div className="editor-pane__bar">
        <span className="mono editor-pane__path">{active ?? 'No file'}</span>
        {meta && <span className="is-muted">{shortType(meta.contentType)} · {formatBytes(text !== null ? new TextEncoder().encode(text).length : meta.bytes)}</span>}
        <span className="spacer" />
        <span className="editor-pane__save" aria-live="polite">{saving === 'saving' ? 'Saving…' : saving === 'saved' ? 'Saved. Publish puts it live.' : ''}</span>
      </div>
      {!active ? (
        <EmptyState compact title="No files" />
      ) : activeFile.isPending ? (
        <div className="editor"><SkeletonLines lines={10} /></div>
      ) : text !== null && meta ? (
        <CodeEditor key={`${id}:${active}`} value={text} onChange={onChange} language={editorLanguage(active)} label={`Editing ${active}`} />
      ) : activeFile.data && isImageType(activeFile.data.contentType) ? (
        <div className="binary-view">
          <img src={`data:${activeFile.data.contentType};base64,${activeFile.data.base64}`} alt={active} />
          <p className="hint">{shortType(activeFile.data.contentType)}, {formatBytes(activeFile.data.bytes)}. Replace it with Add files.</p>
        </div>
      ) : (
        <EmptyState compact title="Not a text file">Replace it with Add files on the Files tab.</EmptyState>
      )}
    </div>
  );

  const preview = <SitePreview files={previewFiles} page={shown} onOpenPath={openPath} onGo={(link) => browseTo(link)} />;
  const savingWords = saving === 'saving' ? 'Saving…' : saving === 'saved' ? 'Saved. Publish puts it live.' : '';

  // a page, as it looks (Composer): Normal, HTML Source and Preview under it
  const composer = active && isHtml(active) && meta && text !== null && !activeFile.isPending ? (
    <Suspense key={`${id}:${active}`} fallback={<div className="composer"><SkeletonLines lines={10} /></div>}>
    <Composer
      key={`${id}:${active}`}
      siteId={id}
      path={active}
      initial={text}
      files={files}
      previewFiles={previewFiles}
      view={view}
      onView={setView}
      onText={onChange}
      onOpenPath={openPath}
      onGo={(link) => browseTo(link)}
      saving={savingWords}
    />
    </Suspense>
  ) : null;

  if (narrow) {
    return (
      <div className="editor-layout editor-layout--narrow">
        <div className="editor-layout__switch">
          <Segmented<Pane>
            label="Show" value={pane} onChange={setPane} block
            options={composer ? [{ value: 'files', label: 'Files' }, { value: 'code', label: 'Page' }] : [{ value: 'files', label: 'Files' }, { value: 'code', label: 'Code' }, { value: 'preview', label: 'Preview' }]}
          />
        </div>
        {pane === 'files' && list}
        {pane === 'code' && (composer ?? editor)}
        {pane === 'preview' && (composer ?? preview)}
      </div>
    );
  }
  if (composer) {
    return (
      <div className="editor-layout editor-layout--page">
        {list}
        {composer}
      </div>
    );
  }
  return (
    <div className="editor-layout">
      {list}
      {editor}
      {preview}
    </div>
  );
}

// ---------------------------------------------------------------- history

function HistoryTab({ id }: { id: string }) {
  const versions = useVersions(id);
  const site = useSite(id).data;
  const backend = useBackend();
  const review = useReview();
  const now = useNow(10_000);
  const list = versions.data ?? [];
  const head = list[0];
  const [from, setFrom] = useState<number | null>(null);
  const [to, setTo] = useState<number | null>(null);
  const a = list.find((v) => v.number === (from ?? (head ? head.number - 1 : 0)));
  const b = list.find((v) => v.number === (to ?? head?.number));

  const restore = useCallback(
    (v: SiteVersion) => review({ make: (feeRate) => backend.planRestore({ id, version: v.number, ...(feeRate ? { feeRate } : {}) }) }),
    [backend, id, review],
  );

  const columns = useMemo<ColumnDef<SiteVersion>[]>(() => [
    { id: 'n', header: 'Version', accessorFn: (v) => v.number, cell: ({ row }) => <span className="cell-main">v{row.original.number}</span>, meta: { width: '84px' } },
    {
      id: 'message', header: 'Message', accessorFn: (v) => v.message ?? '',
      cell: ({ row }) => (
        <span>
          {row.original.message ?? <span className="is-muted">No message</span>}
          {row.original.number === head?.number && <> <Badge tone="final" size="sm">Live</Badge></>}
        </span>
      ),
    },
    {
      id: 'changes', header: 'Files', accessorFn: (v) => v.changes.added + v.changes.changed + v.changes.removed,
      cell: ({ row }) => {
        const c = row.original.changes;
        return (
          <span className="mono change-stat">
            {c.added > 0 && <span className="diff__add">+{c.added}</span>} {c.changed > 0 && <span className="change-stat__changed">~{c.changed}</span>} {c.removed > 0 && <span className="diff__del">{'−'}{c.removed}</span>}
            {c.added + c.changed + c.removed === 0 && <span className="is-muted">same files</span>}
          </span>
        );
      },
      meta: { width: '110px', wide: true },
    },
    {
      id: 'block', header: 'Block', accessorFn: (v) => v.height ?? Number.MAX_SAFE_INTEGER,
      cell: ({ row }) => (row.original.height ? formatHeight(row.original.height) : <Badge tone="pending" dot live>In flight</Badge>),
      meta: { width: '110px', align: 'right' },
    },
    { id: 'at', header: 'When', accessorFn: (v) => v.at, cell: ({ row }) => <span className="is-muted">{relativeTime(row.original.at, now)}</span>, meta: { width: '110px', align: 'right', wide: true } },
    {
      id: 'actions', header: '', enableSorting: false,
      cell: ({ row }) => {
        const v = row.original;
        // a version is viewed pinned: by the name (bob.ltc@2/), or by its own id until the site has a name
        const at = v.height === null ? null : site?.name ? formatLocation(site.name, 'index.html', { version: v.number }) : v.commitId;
        return (
          <span className="row-actions">
            {at && <a className="btn btn--ghost btn--sm" href={browseHref(at)} onClick={(e) => e.stopPropagation()}>View</a>}
            {v.number !== head?.number && (
              <Button size="sm" variant="ghost" action="restore" onClick={(e) => {
                e.stopPropagation();
                restore(v);
              }}>Restore</Button>
            )}
          </span>
        );
      },
      meta: { width: '170px', align: 'right' },
    },
  ], [head?.number, now, site?.name, restore]);

  if (versions.isPending) return <div className="tab-pad"><SkeletonLines lines={5} /></div>;
  if (!list.length) {
    return (
      <EmptyState icon={<ActionIcon name="history" size={32} />} title="No versions yet" actions={<Button action="publish" onClick={() => setQuery({ tab: 'publish' })}>Publish the first</Button>}>
        Each publish adds a version. Old versions stay on-chain and can be restored.
      </EmptyState>
    );
  }

  return (
    <div className="history">
      <div className="history__table panel">
        <DataTable label="Versions" data={list} columns={columns} getRowId={(v) => String(v.number)} onOpen={(v) => {
          setTo(v.number);
          setFrom(Math.max(1, v.number - 1));
        }} selectedId={b ? String(b.number) : null} />
      </div>
      {list.length > 1 && a && b && (
        <Compare id={id} versions={list} a={a} b={b} onFrom={setFrom} onTo={setTo} />
      )}
    </div>
  );
}

function Compare({
  id, versions, a, b, onFrom, onTo,
}: { id: string; versions: SiteVersion[]; a: SiteVersion; b: SiteVersion; onFrom: (n: number) => void; onTo: (n: number) => void }) {
  const d = diffTrees(a.tree, b.tree);
  const changed = [...d.changed, ...d.added, ...d.removed];
  const [file, setFile] = useState<string | null>(null);
  const shown = file && changed.includes(file) ? file : changed.find((p) => /\.(html?|css|js|json|txt|svg)$/.test(p)) ?? null;
  const before = useFile(id, shown && a.tree[shown] ? shown : null, a.number);
  const after = useFile(id, shown && b.tree[shown] ? shown : null, b.number);
  const opts = versions.map((v) => ({ value: String(v.number), label: `v${v.number}${v.message ? `: ${v.message}` : ''}` }));
  return (
    <Panel
      title="Compare"
      actions={
        <span className="compare__pick">
          <Select size="sm" aria-label="From version" value={String(a.number)} onChange={(e) => onFrom(Number(e.target.value))} options={opts} />
          <span className="is-muted">to</span>
          <Select size="sm" aria-label="To version" value={String(b.number)} onChange={(e) => onTo(Number(e.target.value))} options={opts} />
        </span>
      }
      flush
    >
      <div className="compare">
        <ul className="compare__files" aria-label="Changed files">
          {changed.length === 0 && <li className="is-muted compare__none">The same files.</li>}
          {changed.map((p) => (
            <li key={p}>
              <button type="button" className={cn('compare__file', p === shown && 'is-active')} onClick={() => setFile(p)}>
                <span className="mono">{p}</span>
                {d.added.includes(p) ? <Badge tone="accent" size="sm">Added</Badge> : d.removed.includes(p) ? <Badge tone="failed" size="sm">Removed</Badge> : <Badge tone="pending" size="sm">Changed</Badge>}
              </button>
            </li>
          ))}
          {d.same.length > 0 && <li className="compare__same">{plural(d.same.length, 'file')} the same</li>}
        </ul>
        <div className="compare__diff">
          {shown ? (
            before.isFetching || after.isFetching ? (
              <SkeletonLines lines={6} />
            ) : (
              <DiffView title={`${shown}: v${a.number} → v${b.number}`} before={before.data?.text ?? ''} after={after.data?.text ?? ''} />
            )
          ) : (
            <p className="is-muted">Pick a text file to see its changes.</p>
          )}
        </div>
      </div>
    </Panel>
  );
}

