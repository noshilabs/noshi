// ni-desktop-ui — Inscribe: text, files (one or a batch), names (one or a pasted list) and delegates, each on its own
// tab. What you are making sits in one box, what it makes and costs in another; every tab but Names shares the same
// options: a parent, the destination, metadata (Dublin Core), postage and coin control. The fee rate is picked on the
// review sheet, which lists each inscription with its tags in full and the exact cost.

import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { BackendError, type InscribeFile, type InscribeRequest, type NameLookup } from '../backend/types';
import { connectWebExtension } from '../backend/weblive';
import { formatBytes, formatLit, plural } from '../lib/format';
import { isAddress, isInscriptionId, isTaproot, shortId } from '../lib/ids';
import {
  DUBLIN_CORE, type DublinCore, gzipSize, inscribeEstimate, metadataOf, parseNames, TEXT_FORMATS, type TextFormat,
  textProblem,
} from '../lib/inscribe';
import { contentTypeFor, isTextType } from '../lib/paths';
import { base64 } from '../lib/preview';
import { useBackend } from '../app/backend';
import { qk, useCoins, useInscriptions, useLookups, useSettings, useStatus, useWallet } from '../app/data';
import { inscriptionName } from '../lib/holdings';
import { useReview } from '../app/review';
import { navigate } from '../app/router';
import { Page } from '../app/shell';
import { Amount } from '../ui/amount';
import { useDebounced, useHotkey } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { usePrefs } from '../ui/prefs';
import {
  Badge, Button, Callout, Checkbox, Details, Field, IconButton, Panel, Segmented, Select, Textarea, TextInput,
} from '../ui/primitives';
import { useToast } from '../ui/toast';

type Tab = 'files' | 'text' | 'names' | 'delegate';

const TABS: { value: Tab; label: string }[] = [
  { value: 'files', label: 'Files' },
  { value: 'text', label: 'Text' },
  { value: 'names', label: 'Names' },
  { value: 'delegate', label: 'Delegate' },
];

/** Names looked up, and claimed, in one go. */
const MAX_NAMES = 100;
/** "Paste an id" in the parent list. */
const PASTE = 'paste';

interface Picked extends InscribeFile {
  bytes: number;
  /** its size gzipped, once measured: what compression will about make of it */
  packed: number | null;
}

export function Inscribe() {
  return <InscribeTabs />;
}

function InscribeTabs() {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const review = useReview();
  const prefs = usePrefs();
  const wallet = useWallet().data;
  const status = useStatus().data;
  const settings = useSettings().data;
  const held = useInscriptions().data ?? [];
  const coins = useCoins().data ?? [];
  const network = status?.network ?? 'mainnet';
  const [tab, setTab] = useState<Tab>('files');
  const [connecting, setConnecting] = useState(false);
  const isWebLive = (import.meta.env as Record<string, string | undefined>).VITE_WEB_LIVE === '1' && !('__TAURI_INTERNALS__' in window);
  const hasExt = typeof window !== 'undefined' && Boolean((window as unknown as { noshi?: unknown }).noshi);

  const connectForInscribe = async () => {
    setConnecting(true);
    try {
      await connectWebExtension();
      await qc.invalidateQueries({ queryKey: qk.wallet });
    } catch (e) {
      toast({ title: 'Could not connect wallet', body: BackendError.from(e).message, tone: 'danger' });
    } finally {
      setConnecting(false);
    }
  };

  // what each tab is making
  const [text, setText] = useState('');
  const [format, setFormat] = useState<TextFormat>('plain');
  const [files, setFiles] = useState<Picked[]>([]);
  const [list, setList] = useState('');
  const [delegate, setDelegate] = useState('');

  // the options every tab but Names shares
  const [layout, setLayout] = useState<'separate' | 'together'>('separate');
  const [compression, setCompression] = useState<NonNullable<InscribeRequest['compression']>>('auto');
  const [postage, setPostage] = useState('10000');
  const [parent, setParent] = useState('');
  const [pasted, setPasted] = useState('');
  const [fields, setFields] = useState<DublinCore>({});
  const [other, setOther] = useState('');
  const [destination, setDestination] = useState('');
  const [pointer, setPointer] = useState('0');
  const [picked, setPicked] = useState<string[]>([]);

  // names: the list as typed, looked up once typing pauses
  const typed = useMemo(() => parseNames(list), [list]);
  const wanted = useDebounced(typed.names, 300).slice(0, MAX_NAMES);
  const lookups = useLookups(tab === 'names' ? wanted : []);
  const looked = wanted.map((name, i) => ({ name, lookup: lookups[i]?.data, failed: !!lookups[i]?.isError }));
  const free = looked.filter((n) => n.lookup?.state === 'available').map((n) => n.name);
  const checking = typed.names.slice(0, MAX_NAMES).join() !== wanted.join() || looked.some((n) => !n.lookup && !n.failed);

  const textBytes = useMemo(() => new TextEncoder().encode(text), [text]);
  const textError = textProblem(text, format);
  const delegateId = delegate.trim();
  const delegateError = delegateId && !isInscriptionId(delegateId) ? 'An inscription id: 64 hex characters, then i and a number.' : null;

  const meta = useMemo(() => metadataOf(fields, other), [fields, other]);
  const postageLit = Number(postage.replace(/[,_\s]/g, ''));
  const postageError = !Number.isSafeInteger(postageLit) || postageLit < 3300 ? 'At least 3,300 litoshis: less is dust on Litecoin.' : null;
  const dest = destination.trim();
  const destError = dest && !isAddress(dest, network) ? `Not a ${network} address.` : null;
  const pointerN = Number(pointer);
  const pointerError = !Number.isSafeInteger(pointerN) || pointerN < 0 ? 'A whole number of sats, from 0.' : !postageError && pointerN >= postageLit ? 'Inside the output: less than the postage.' : null;
  const parentId = parent === PASTE ? pasted.trim() : parent;
  const parentError = parent === PASTE && parentId && !isInscriptionId(parentId) ? 'An inscription id: 64 hex characters, then i and a number.' : null;
  const plainCoins = coins.filter((c) => c.kind === 'plain' && !c.frozen && c.height !== null);
  const parents = held.filter((h) => h.role !== 'file');
  const optionsOk = !meta.error && !postageError && !destError && !pointerError && !parentError && (parent !== PASTE || !!parentId);

  // the inscriptions the open tab makes
  const making: InscribeFile[] = tab === 'text'
    ? (text.trim() && !textError ? [{ name: TEXT_FORMATS[format].file, contentType: TEXT_FORMATS[format].contentType, base64: base64(textBytes) }] : [])
    : tab === 'files'
      ? files.map(({ name, contentType, base64: b64 }) => ({ name, contentType, base64: b64 }))
      : tab === 'delegate' && delegateId && !delegateError
        ? [{ name: 'delegate', contentType: '', base64: '', delegate: delegateId }]
        : [];
  const count = tab === 'names' ? free.length : making.length;
  const outputs = tab !== 'names' && layout === 'together' ? Math.min(1, count) : count;
  const squeezes = (f: Picked) => compression !== 'none' && isTextType(f.contentType);
  const bytes = tab === 'text'
    ? textBytes.length
    : tab === 'files'
      ? files.reduce((n, f) => n + (squeezes(f) ? Math.min(f.bytes, f.packed ?? Math.ceil(f.bytes * 0.42)) : f.bytes), 0)
      : tab === 'names' ? free.reduce((n, name) => n + name.length, 0) : 0;
  const total = files.reduce((n, f) => n + f.bytes, 0);
  const estimate = status && count > 0 && (tab === 'names' || !postageError)
    ? inscribeEstimate(status, { bytes, inscriptions: count, outputs, postage: tab === 'names' ? settings?.fees.postage ?? 10_000 : postageLit })
    : null;
  const ready = tab === 'names' ? free.length > 0 && !checking : making.length > 0 && optionsOk;

  const add = async (picks: FileList | File[]) => {
    const next: Picked[] = [];
    for (const f of picks) {
      const data = new Uint8Array(await f.arrayBuffer());
      const type = contentTypeFor(f.name);
      const contentType = type === 'application/octet-stream' && f.type ? f.type : type;
      next.push({ name: f.name, contentType, base64: base64(data), bytes: data.length, packed: isTextType(contentType) ? await gzipSize(data) : null });
    }
    setFiles((xs) => [...xs, ...next]);
  };

  const go = () => {
    if (!ready) return;
    if (tab === 'names') {
      review({ make: (feeRate) => backend.planNamesClaim({ names: free, ...(feeRate ? { feeRate } : {}) }), onConfirmed: () => setList('') });
      return;
    }
    const req: InscribeRequest = {
      files: making,
      layout, compression: tab === 'delegate' ? 'none' : compression, postage: postageLit,
      ...(meta.metadata ? { metadata: meta.metadata } : {}),
      ...(parentId ? { parents: [parentId] } : {}),
      ...(dest ? { destination: dest } : {}),
      ...(picked.length ? { coins: picked } : {}),
      ...(pointerN ? { pointer: pointerN } : {}),
    };
    const clear = tab === 'text' ? () => setText('') : tab === 'files' ? () => setFiles([]) : () => setDelegate('');
    review({ make: (feeRate) => backend.planInscribe({ ...req, ...(feeRate ? { feeRate } : {}) }), onConfirmed: clear });
  };
  useHotkey('mod+enter', (e) => {
    e.preventDefault();
    go();
  }, { enabled: ready });

  return (
    <Page
      title="Inscribe"
      description="Put text, files or names on Litecoin, on their own or in a batch. The review shows every inscription and the exact cost before anything is spent."
    >
      <div className="inscribe">
        <div className="inscribe__main">
          <Segmented label="What to inscribe" value={tab} onChange={setTab} options={TABS} />

          {tab === 'text' && (
            <Panel title="Text to inscribe" icon={<ActionIcon name="inscribe" />} meta={formatBytes(textBytes.length)}>
              <div className="form-stack">
                <Segmented label="Format" value={format} onChange={setFormat} options={(Object.keys(TEXT_FORMATS) as TextFormat[]).map((value) => ({ value, label: TEXT_FORMATS[value].label }))} />
                <Field label="Text" hint={`${textBytes.length.toLocaleString('en-US')} bytes, inscribed as ${TEXT_FORMATS[format].contentType}.`} error={textError}>
                  <Textarea mono={format !== 'plain'} rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder={format === 'json' ? '{ "hello": "Litecoin" }' : 'Write here…'} />
                </Field>
              </div>
            </Panel>
          )}

          {tab === 'files' && (
            <Panel title={files.length ? plural(files.length, 'file') : 'Files to inscribe'} icon={<ActionIcon name="inscribe" />} meta={files.length ? formatBytes(total) : undefined} flush actions={files.length > 0 && <Button size="sm" action="delete" onClick={() => setFiles([])}>Clear</Button>}>
              <FileDrop onAdd={(picks) => void add(picks)} empty={files.length === 0} />
              {files.length > 0 && (
                <table className="table">
                  <colgroup>
                    <col />
                    <col className="col-type" />
                    <col className="col-size" />
                    <col className="col-x" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col">File</th>
                      <th scope="col">Content type</th>
                      <th scope="col" className="is-num">Size</th>
                      <th scope="col"><span className="sr-only">Remove</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {files.map((f, i) => (
                      <tr key={`${f.name}:${i}`}>
                        <td><span className="mono">{f.name}</span></td>
                        <td>
                          <TextInput
                            size="sm"
                            mono
                            aria-label={`Content type of ${f.name}`}
                            value={f.contentType}
                            onChange={(e) => setFiles(files.map((x, j) => (j === i ? { ...x, contentType: e.target.value } : x)))}
                          />
                        </td>
                        <td className="is-num">
                          {squeezes(f) && (f.packed ?? Math.ceil(f.bytes * 0.42)) < f.bytes
                            ? <span title="Compressed as it is inscribed: about this size (the review has the exact one)">{formatBytes(f.bytes)} <span className="is-muted">→ ~{formatBytes(f.packed ?? Math.ceil(f.bytes * 0.42))}</span></span>
                            : formatBytes(f.bytes)}
                        </td>
                        <td>
                          <IconButton size="sm" label={`Remove ${f.name}`} icon={<ActionIcon name="delete" />} onClick={() => setFiles(files.filter((_, j) => j !== i))} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Panel>
          )}

          {tab === 'names' && (
            <Panel title="Names to claim" icon={<ActionIcon name="claim" />} meta={typed.names.length ? plural(typed.names.length, 'name') : undefined}>
              <div className="form-stack">
                <Field
                  label="Names"
                  hint="One a line, or separated by commas: alice, bob.ltc, shop.litecoin. A bare word gets .ltc. The first inscription of a name holds it."
                  error={typed.bad.length ? `Can't be ${typed.bad.length === 1 ? 'a name' : 'names'}: ${typed.bad.join(', ')}. Names end in anything but a web ending like .com.` : typed.names.length > MAX_NAMES ? `Only the first ${MAX_NAMES} are checked and claimed at once.` : null}
                >
                  <Textarea mono rows={6} value={list} onChange={(e) => setList(e.target.value)} placeholder={'alice\nbob.ltc\nshop.litecoin'} />
                </Field>
                {looked.length > 0 && (
                  <table className="table">
                    <thead>
                      <tr>
                        <th scope="col">Name</th>
                        <th scope="col">Now</th>
                      </tr>
                    </thead>
                    <tbody>
                      {looked.map((n) => (
                        <tr key={n.name}>
                          <td><span className="mono">{n.name}</span></td>
                          <td><NameState lookup={n.lookup} failed={n.failed} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {looked.length > free.length && !checking && (
                  <p className="hint">Only the free names are claimed: {plural(looked.length - free.length, 'name')} left out.</p>
                )}
              </div>
            </Panel>
          )}

          {tab === 'delegate' && (
            <Panel title="Delegate" icon={<ActionIcon name="inscribe" />}>
              <div className="form-stack">
                <p className="hint">
                  A delegate is a tiny inscription with no content of its own: it shows the content of another inscription.
                  Many copies of one picture cost a few bytes each this way. It can't be changed later.
                </p>
                <Field label="Show the content of" hint="The id of any inscription, yours or not." error={delegateError}>
                  <TextInput mono value={delegate} onChange={(e) => setDelegate(e.target.value)} placeholder="…i0" />
                </Field>
                {held.length > 0 && (
                  <Field label="Or one of yours">
                    <Select value={held.some((h) => h.id === delegateId) ? delegateId : ''} onChange={(e) => setDelegate(e.target.value)} options={[{ value: '', label: 'Pick an inscription…' }, ...held.map((h) => ({ value: h.id, label: inscriptionName(h, held).name }))]} />
                  </Field>
                )}
              </div>
            </Panel>
          )}
        </div>

        <aside className="inscribe__aside">
          <Panel title="What it makes" icon={<ActionIcon name="inscribe" />}>
            <div className="form-stack">
              <dl className="props">
                <div className="props__row"><dt>Inscriptions</dt><dd>{count ? `${count}${bytes ? `, ${formatBytes(bytes)}` : ''}` : 'None yet'}</dd></div>
                <div className="props__row"><dt>To</dt><dd>{tab !== 'names' && dest && !destError ? <span className="mono">{shortId(dest)}</span> : 'This wallet'}</dd></div>
                <div className="props__row"><dt>Outputs</dt><dd>{count > 1 ? (outputs === 1 ? 'One, holding all' : `${outputs}, one each`) : 'One'}</dd></div>
                {estimate && (
                  <>
                    <div className="props__row"><dt>Network fee</dt><dd>about <Amount lit={estimate.network} /></dd></div>
                    <div className="props__row"><dt>Postage</dt><dd><Amount lit={estimate.postage} /></dd></div>
                    <div className="props__row"><dt>Total</dt><dd>about <Amount lit={estimate.total} /></dd></div>
                  </>
                )}
              </dl>
              {estimate && (
                <p className="hint">
                  You pay only the network's fee. The postage stays with what you make, and it's still yours.
                  The review has the exact cost, and the fee rate: slow, normal, fast or your own.
                </p>
              )}
              {tab === 'names' ? (
                <p className="hint">Names go to this wallet, each alone in an output of its own, so each can be moved or sold by itself.</p>
              ) : (
                <Details defaultOpen={prefs.advanced} aside="parent, destination, metadata, postage, coins">
                  <Field label="Parent" hint="Spent in the reveal and returned at once, so the new inscriptions are its children (a collection). It must be in this wallet." error={parentError}>
                    <Select value={parent} onChange={(e) => setParent(e.target.value)} options={[{ value: '', label: 'None' }, ...parents.map((p) => ({ value: p.id, label: inscriptionName(p, held).name })), { value: PASTE, label: 'Paste an id…' }]} />
                    {parent === PASTE && <TextInput mono value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="…i0" aria-label="Parent inscription id" />}
                  </Field>
                  <Field label="Destination" hint="Where the inscriptions go. Empty: this wallet." error={destError}>
                    <TextInput mono value={destination} onChange={(e) => setDestination(e.target.value)} placeholder={network === 'mainnet' ? 'ltc1p…' : 'rltc1p…'} />
                  </Field>
                  {dest && !destError && !isTaproot(dest) && (
                    <Callout tone="warn">Not a taproot address (…1p…). Many wallets can't show or move inscriptions held anywhere else: check that this one can.</Callout>
                  )}
                  <Field label="Metadata" hint="Dublin Core fields, inscribed as CBOR (tag 5) with every inscription. Leave empty for none.">
                    <div className="form-stack">
                      {DUBLIN_CORE.map((key) => (
                        <TextInput key={key} size="sm" aria-label={key} placeholder={key} value={fields[key] ?? ''} onChange={(e) => setFields({ ...fields, [key]: e.target.value })} />
                      ))}
                    </div>
                  </Field>
                  <Field label="Other metadata" hint="More fields, as a JSON object." error={meta.error}>
                    <Textarea mono rows={2} value={other} onChange={(e) => setOther(e.target.value)} placeholder='{"edition": 3}' />
                  </Field>
                  {tab === 'files' && (
                    <Field label="Outputs" hint={layout === 'together' ? 'One output holds every file, a sat apart: one postage for all.' : 'Each file in its own output, with its own postage.'}>
                      <Segmented label="Outputs" block value={layout} onChange={setLayout} options={[{ value: 'separate', label: 'One each' }, { value: 'together', label: 'All in one' }]} />
                    </Field>
                  )}
                  {tab !== 'delegate' && (
                    <Field label="Compression" hint="Brotli for text by default, when it makes it smaller.">
                      <Segmented label="Compression" block value={compression} onChange={setCompression} options={[{ value: 'auto', label: 'Auto' }, { value: 'br', label: 'Brotli' }, { value: 'gzip', label: 'Gzip' }, { value: 'none', label: 'None' }]} />
                    </Field>
                  )}
                  <Field label="Postage per output" error={postageError}>
                    <TextInput mono value={postage} onChange={(e) => setPostage(e.target.value)} suffix={<span className="input__unit">lit</span>} inputMode="numeric" />
                  </Field>
                  <Field label="Pointer" hint="The sat in the output that carries the first inscription (ord's tag 2). Leave 0 unless you need a particular sat." error={pointerError}>
                    <TextInput mono value={pointer} onChange={(e) => setPointer(e.target.value)} suffix={<span className="input__unit">sat</span>} inputMode="numeric" />
                  </Field>
                  <Field label="Pay with" hint={picked.length ? `You picked ${plural(picked.length, 'coin')}` : 'Picked by the wallet, never coins with inscriptions or runes. Tick coins to pick them yourself.'}>
                    <ul className="coin-pick">
                      {plainCoins.map((c) => (
                        <li key={c.outpoint}>
                          <Checkbox
                            label={`Use ${c.label ?? 'LTC'}, ${formatLit(c.value)} litoshis`}
                            checked={picked.includes(c.outpoint)}
                            onCheckedChange={(v) => setPicked(v ? [...picked, c.outpoint] : picked.filter((x) => x !== c.outpoint))}
                          />
                          <span>{c.label ?? 'LTC'}</span>
                          <span className="mono is-muted coin-pick__id">{shortId(c.outpoint)}</span>
                          <span className="spacer" />
                          <span className="mono">{formatLit(c.value)}</span>
                        </li>
                      ))}
                    </ul>
                  </Field>
                </Details>
              )}
              {wallet === null ? (
                isWebLive ? (
                  hasExt ? (
                    <Button variant="primary" action="wallet" block loading={connecting} onClick={() => void connectForInscribe()}>
                      Connect Wallet to Inscribe
                    </Button>
                  ) : (
                    <a className="btn btn--primary btn--block" href="https://wallet.noshi.cc" target="_blank" rel="noopener">
                      <ActionIcon name="wallet" />Get Chrome Wallet →
                    </a>
                  )
                ) : (
                  <Button variant="primary" action="wallet" block onClick={() => navigate('/start')}>
                    Set Up Wallet to Inscribe…
                  </Button>
                )
              ) : (
                <Button variant="primary" action={tab === 'names' ? 'claim' : 'inscribe'} block disabled={!ready} onClick={go} kbd="mod+enter">
                  {tab === 'names' && free.length > 0 ? `Review ${plural(free.length, 'Name')}…` : 'Review…'}
                </Button>
              )}
            </div>
          </Panel>
        </aside>
      </div>
    </Page>
  );
}

/** The drop zone at the top of the files box. */
function FileDrop({ onAdd, empty }: { onAdd: (files: FileList) => void; empty: boolean }) {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className="dropzone"
      data-over={over}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onAdd(e.dataTransfer.files);
      }}
    >
      <ActionIcon name="folder" size={32} />
      <span>Drop files here, or</span>
      <input ref={input} type="file" multiple className="sr-only" onChange={(e) => e.target.files && onAdd(e.target.files)} />
      <Button size="sm" action="folder" onClick={() => input.current?.click()}>Choose Files…</Button>
      {empty && <span className="hint dropzone__hint">Images, text, HTML, audio: anything up to a few hundred kilobytes. Each file becomes one inscription, all in one commit and reveal. Text is compressed when that makes it smaller.</span>}
    </div>
  );
}

/** A looked-up name in the list: free, or who holds it. */
function NameState({ lookup, failed }: { lookup: NameLookup | undefined; failed: boolean }) {
  if (failed) return <Badge tone="failed">Couldn't check</Badge>;
  if (!lookup) return <Badge tone="neutral">Checking…</Badge>;
  switch (lookup.state) {
    case 'available':
      return <Badge tone="final">Free</Badge>;
    case 'yours':
      return <Badge tone="accent">Yours already</Badge>;
    case 'claiming':
      return <Badge tone="pending">You are claiming it</Badge>;
    default:
      return (
        <span>
          <Badge tone="failed">Taken</Badge>
          {lookup.owner && <span className="mono is-muted"> by {shortId(lookup.owner)}</span>}
        </span>
      );
  }
}
