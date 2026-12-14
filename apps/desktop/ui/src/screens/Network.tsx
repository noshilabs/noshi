// ni-desktop-ui — "Litecoin, live" (about:network; the Guide and the status bar's block open it): The New Internet runs
// on Litecoin, and this shows the chain the app reads, as netview's page does (packages/netview) and in the same
// words. A strip of blocks: the next one, made from the mempool, then the newest eight as cubes, each with an icon
// when something happened on The New Internet in it (click one to open it). Waiting to be mined: the mempool, the fees
// now and what a payment costs at them. On The New Internet: each block's names, sites and webrings in plain words.
// The Litecoin node, the index (ord and the NI index), and private coins (MWEB). Backend.network() reads it, once a
// minute while the page is open; the core's `network` events bring each change between.

import { type ReactNode, useState } from 'react';
import type { NetBlock, NetOp, NetworkView } from '../backend/types';
import { aboutTime, formatBytes, formatFeeRate, formatHeight, formatLtcAbout, plural, relativeTime } from '../lib/format';
import { opWords } from '../lib/browsing';
import { shortId } from '../lib/ids';
import { browseHref } from '../app/browse';
import { useNetwork, useOperations, useSites, useStatus } from '../app/data';
import { operationTitle } from '../lib/plan';
import { href } from '../app/router';
import { cn } from '../ui/cn';
import { useNow } from '../ui/hooks';
import { ActionIcon, type ActionName, KIND_ACTION } from '../ui/icons/actions';
import { Callout, Panel, PropertyList, SkeletonLines } from '../ui/primitives';
import { LoadError } from './common';

/** A typical payment (one input, two outputs), to say what a fee rate costs. */
const PAYMENT_VB = 141;
const BLOCK_WEIGHT = 4_000_000;
const CHAINS: Record<string, string> = { main: 'Litecoin mainnet', test: 'Litecoin testnet', regtest: 'Litecoin regtest' };

const num = (n: number | null | undefined): string => (n == null ? '—' : n.toLocaleString('en-US'));
const ltc = (lit: number | null | undefined): string => (lit == null ? '—' : `${formatLtcAbout(lit)} LTC`);
const ago = (unix: number, now: number): string => relativeTime(new Date(unix * 1000).toISOString(), now);

function duration(s: number | null): string {
  if (s == null) return '—';
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${plural(d, 'day')} ${h} h`;
  return h ? `${h} h ${m} min` : `${m} min`;
}

/** A fee rate, and what a typical payment costs at it. */
const cost = (rate: number | null | undefined): string => (rate == null ? '—' : `${formatFeeRate(rate)} (a payment: ${ltc(Math.round(rate * PAYMENT_VB))})`);
const lag = (l: number | null): string => (l == null ? '' : l === 0 ? ', caught up' : `, ${plural(l, 'block')} behind`);


const OP_ICON: Record<NetOp['kind'], ActionName> = { name: 'claim', set: 'point', commit: 'publish', ring: 'webring' };
const opIcon = (op: NetOp): ActionName => (op.kind === 'commit' && op.version === 1 ? 'new-site' : OP_ICON[op.kind]);

/** Where an op leads in the browser: the name, the version, the ring. */
function opPlace(op: NetOp): string | null {
  switch (op.kind) {
    case 'name':
      return op.name;
    case 'set':
      return op.name;
    case 'commit':
      return op.id;
    case 'ring':
      return op.ring;
  }
}

export function NetworkPage() {
  const view = useNetwork();
  const now = useNow(5_000);
  const [picked, setPicked] = useState<number | null>(null);
  const v = view.data;
  if (view.error && !v) {
    return (
      <div className="live">
        <Mast view={null} />
        <div className="live__pad"><LoadError error={view.error} retry={() => void view.refetch()} /></div>
      </div>
    );
  }
  if (!v) {
    return <div className="live"><Mast view={null} /><div className="live__pad"><SkeletonLines lines={8} /></div></div>;
  }
  const blocks = v.blocks ?? [];
  const block = blocks.find((b) => b.height === picked) ?? blocks[0] ?? null;
  return (
    <div className="live">
      <Mast view={v} />
      {(v.problems.length > 0 || v.unknown.length > 0) && (
        <div className="live__pad">
          <Callout tone="warn" title="Some of it can't be read right now">
            {[...v.problems, ...(v.unknown.length ? [`Unknown here: ${v.unknown.join(', ')}.`] : [])].join(' ')}
          </Callout>
        </div>
      )}
      <Panel title="Blocks" icon={<ActionIcon name="network" />} meta={v.node.updated ? `Updated ${ago(v.node.updated, now)}` : undefined} className="live__strip-box">
        <div className="strip" aria-label="The next block and the newest blocks">
          <NextCube view={v} />
          <span className="strip__rule" aria-hidden="true" />
          {blocks.length ? blocks.map((b) => <BlockCube key={b.hash} block={b} pressed={b.height === block?.height} now={now} onPick={() => setPicked(b.height)} />)
            : <p className="is-muted">No server here lists the blocks.</p>}
        </div>
      </Panel>
      <div className="live__grid">
        <div className="live__col">
          <Mempool view={v} />
        </div>
        <div className="live__col live__col--wide">
          <OnTheNewInternet blocks={blocks} onPick={setPicked} />
          {block && <BlockBox block={block} view={v} now={now} />}
          <Ours view={v} />
        </div>
        <div className="live__col">
          <Node view={v} now={now} />
          <Index view={v} />
          <Mweb view={v} />
        </div>
      </div>
      <p className="live__foot">
        Fees are in litoshis per virtual byte (lit/vB): a litoshi is 0.00000001 LTC. Nothing here spends: it only reads the
        chain{v.source === 'netview' ? ', from a netview' : ', from the servers one by one'}.
      </p>
    </div>
  );
}

function Mast({ view }: { view: NetworkView | null }) {
  const status = useStatus().data;
  const chain = view?.node.chain ? CHAINS[view.node.chain] ?? view.node.chain : null;
  const real = view?.network === 'mainnet';
  return (
    <header className="live__mast">
      <ActionIcon name="network" size={32} />
      <div className="live__mast-text">
        <h1 className="live__title">Litecoin, live</h1>
        <p>
          Every name, site and webring on The New Internet is inscribed on Litecoin. This is the chain the app reads, as it
          runs right now{status?.demo ? ': in this demo, a made-up one' : ''}.
        </p>
      </div>
      {view && (
        <span className={cn('live__chain', real ? 'is-real' : 'is-play')}>
          {chain ?? view.network}
        </span>
      )}
    </header>
  );
}

// ---------------------------------------------------------------- the strip

function NextCube({ view: v }: { view: NetworkView }) {
  const status = useStatus().data;
  const m = v.mempool;
  const full = m.next ? Math.min(1, m.next.weight / BLOCK_WEIGHT) : 0;
  return (
    <div className="blk" title="The next block, as a miner would make it from what is waiting now">
      <span className="cube cube--next">
        <span className="cube__fill" style={{ height: `${Math.round(full * 100)}%` }} />
        <span className="cube__face">
          <span className="cube__height">Next block</span>
          {m.next?.txs ? (
            <>
              <span>{plural(m.next.txs, 'transaction')}</span>
              <span>{(m.blocks ?? 1) > 1 ? `${num(m.blocks)} blocks waiting` : `${Math.max(1, Math.round(full * 100))}% full`}</span>
              <span className="cube__fees">{m.next.feeRange ? `${m.next.feeRange[0]} – ${m.next.feeRange[1]} lit/vB` : ''}</span>
            </>
          ) : <span>Nothing waiting</span>}
        </span>
      </span>
      <span className="blk__ago">{status ? `in ${aboutTime(status.blockSeconds)}` : ''}</span>
    </div>
  );
}

function BlockCube({ block: b, pressed, now, onPick }: { block: NetBlock; pressed: boolean; now: number; onPick: () => void }) {
  const counted = (b.ni?.ops ?? []).filter((op) => op.counts);
  // two kinds at most fit beside the height
  const kinds = [...new Set(counted.map(opIcon))].slice(0, 2);
  const full = Math.min(1, (b.weight ?? 0) / BLOCK_WEIGHT);
  const empty = (b.txs ?? 0) <= (b.mweb ? 2 : 1);
  return (
    <button type="button" className="blk" aria-pressed={pressed} onClick={onPick} aria-label={`Block ${num(b.height)}, ${plural(b.txs ?? 0, 'transaction')}${counted.length ? `, ${plural(counted.length, 'thing', 'things')} on The New Internet` : ''}${b.ours.length ? ', with yours' : ''}`}>
      <span className={cn('cube', b.ours.length > 0 && 'cube--ours')}>
        <span className="cube__fill" style={{ height: `${Math.max(2, Math.round(full * 100))}%` }} />
        <span className="cube__face">
          <span className="cube__height">{num(b.height)}</span>
          <span>{plural(b.txs ?? 0, 'transaction')}</span>
          {!!b.ni?.inscriptions && <span>{plural(b.ni.inscriptions, 'inscription')}</span>}
          <span className="cube__fees">{empty ? 'Empty block' : b.fees ? `${b.fees.percentiles?.[0] ?? b.fees.min} – ${b.fees.max} lit/vB` : '—'}</span>
        </span>
        {kinds.length > 0 && (
          <span className="cube__ops" aria-hidden="true">{kinds.map((k) => <ActionIcon key={k} name={k} />)}</span>
        )}
      </span>
      <span className="blk__ago">{b.ours.length > 0 ? 'yours · ' : ''}{ago(b.time, now)}</span>
    </button>
  );
}

// ---------------------------------------------------------------- the boxes

function Mempool({ view: v }: { view: NetworkView }) {
  const m = v.mempool;
  const est = m.estimates;
  const max = Math.max(1, ...(m.histogram ?? []).map((b) => b.vsize));
  return (
    <Panel title="Waiting to be mined" icon={<ActionIcon name="activity" />}>
      {m.txs == null ? <p className="is-muted">No server here reads the mempool.</p> : (
        <>
          <p className="live__headline">
            <b>{plural(m.txs, 'transaction')}</b> waiting{m.vsize != null ? `, ${formatBytes(m.vsize)}` : ''}
            {m.blocks != null ? `: ${m.blocks <= 1 ? 'they fit in the next block' : `about ${num(m.blocks)} blocks' worth`}` : ''}.
          </p>
          <h3 className="live__sub">Fees now</h3>
          <PropertyList
            items={[
              ['Next block', cost(est?.['1'])],
              ['In 3 blocks', cost(est?.['3'])],
              ['In 6 blocks', cost(est?.['6'])],
              ['Lowest accepted', m.minFee != null ? formatFeeRate(m.minFee) : '—'],
            ]}
          />
          {!!m.histogram?.length && (
            <>
              <h3 className="live__sub">Waiting, by fee</h3>
              <div className="hist">
                {m.histogram.map((b) => (
                  <div key={b.from} className="hist__row">
                    <span>{b.to == null ? `${b.from}+` : `${b.from}–${b.to}`} lit/vB</span>
                    <span className="hist__bar"><span style={{ width: `${Math.max(2, Math.round((b.vsize / max) * 100))}%` }} /></span>
                    <span className="hist__n">{num(b.txs)}</span>
                  </div>
                ))}
              </div>
            </>
          )}
          {m.ours.length > 0 && <p className="live__ours"><ActionIcon name="wallet" /> {plural(m.ours.length, 'of yours', 'of yours')} waiting among them.</p>}
        </>
      )}
    </Panel>
  );
}

function OnTheNewInternet({ blocks, onPick }: { blocks: NetBlock[]; onPick: (h: number) => void }) {
  const lively = blocks.filter((b) => (b.ni?.ops ?? []).length > 0);
  return (
    <Panel title="On The New Internet" icon={<ActionIcon name="home" />} meta={`The last ${plural(blocks.length, 'block')}`}>
      {!lively.length ? (
        <p className="is-muted">Nothing new in the last {plural(blocks.length, 'block')}: no names, sites or webrings.</p>
      ) : (
        <ul className="netops">
          {lively.map((b) => (
            <li key={b.hash} className="netops__block">
              <button type="button" className="linklike netops__height" onClick={() => onPick(b.height)}>Block {num(b.height)}</button>
              <ul>{b.ni!.ops.map((op) => <OpRow key={op.id + op.kind} op={op} />)}</ul>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function OpRow({ op }: { op: NetOp }) {
  const place = opPlace(op);
  return (
    <li className={cn('netops__op', !op.counts && 'is-muted')}>
      <ActionIcon name={opIcon(op)} />
      {place && op.counts ? <a href={browseHref(place)}>{opWords(op)}</a> : <span>{opWords(op)}</span>}
    </li>
  );
}

function BlockBox({ block: b, view: v, now }: { block: NetBlock; view: NetworkView; now: number }) {
  const ops = b.ni?.ops ?? [];
  const items: ([ReactNode, ReactNode] | null)[] = [
    ['Mined', `${ago(b.time, now)} (${new Date(b.time * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })})`],
    ['Transactions', num(b.txs)],
    ['Size', b.size != null ? formatBytes(b.size) : '—'],
    ['How full', b.weight != null ? `${Math.round((b.weight / BLOCK_WEIGHT) * 1000) / 10}%` : '—'],
    b.fees ? ['Fees', `${b.fees.min} – ${b.fees.max} lit/vB, median ${b.fees.median ?? '—'}; ${ltc(b.fees.total)} in all`] : null,
    b.subsidy != null ? ['New coins', ltc(b.subsidy)] : null,
    b.mweb ? ['MWEB', `${plural(b.mweb.kernels, 'private transaction')}${b.mweb.change != null ? `, ${b.mweb.change >= 0 ? '+' : '−'}${formatLtcAbout(Math.abs(b.mweb.change))} LTC in` : ''}`] : null,
    ['Hash', <span key="h" className="mono" title={b.hash}>{shortId(b.hash)}</span>],
  ];
  return (
    <Panel title={`Block ${num(b.height)}`} icon={<ActionIcon name="inscribe" />} meta={b.ni?.final ? 'Final' : `${Math.max(0, (v.node.height ?? b.height) - b.height + 1)} deep`}>
      <PropertyList items={items} />
      {ops.length > 0 && (
        <>
          <h3 className="live__sub">On The New Internet</h3>
          <ul className="netops"><li className="netops__block"><ul>{ops.map((op) => <OpRow key={op.id + op.kind} op={op} />)}</ul></li></ul>
        </>
      )}
      {b.ours.length > 0 && <p className="live__ours"><ActionIcon name="wallet" /> {plural(b.ours.length, 'transaction')} of yours in it.</p>}
    </Panel>
  );
}

/** This wallet's transactions on their way, and where each one is. */
function Ours({ view: v }: { view: NetworkView }) {
  const ops = useOperations().data ?? [];
  const sites = useSites().data;
  if (!v.ours.length) return null;
  const byOp = [...new Set(v.ours.map((o) => o.operation))];
  return (
    <Panel title="Yours on the way" icon={<ActionIcon name="wallet" />}>
      <ul className="netops">
        {byOp.map((id) => {
          const mine = v.ours.filter((o) => o.operation === id);
          const op = ops.find((o) => o.id === id);
          const place = mine.some((o) => o.place === 'mempool') ? 'waiting in the mempool' : `in block ${num(Math.max(...mine.map((o) => o.height ?? 0)))}`;
          return (
            <li key={id} className="netops__op">
              <ActionIcon name={KIND_ACTION[mine[0]!.kind]} />
              <a href={href(`/activity/${encodeURIComponent(id)}`)}>{op ? operationTitle(op, op.site ? sites?.find((s) => s.id === op.site)?.title : null) : 'One of yours'}</a>
              <span className="is-muted">: {place}</span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Node({ view: v, now }: { view: NetworkView; now: number }) {
  const n = v.node;
  const state = n.state === 'synced' ? 'Synced' : n.state === 'syncing' ? `Syncing, ${num(n.sync)}%` : n.state === 'reindexing' ? 'Reindexing' : n.state === 'starting' ? `Starting${n.message ? `: ${n.message}` : ''}` : '—';
  return (
    <Panel title="Litecoin node" icon={<ActionIcon name="settings" />}>
      <PropertyList
        items={[
          ['State', <span key="s" className={cn(n.state === 'synced' && 'is-yes')}>{state}</span>],
          ['Version', n.version ?? '—'],
          ['Height', n.headers != null && n.height != null && n.headers > n.height ? `${num(n.height)} of ${num(n.headers)}` : num(n.height)],
          ['Peers', n.peers == null ? '—' : `${num(n.peers)}${n.peersIn != null ? ` (${num(n.peersIn)} in, ${num(n.peersOut)} out)` : ''}`],
          ['Up for', duration(n.uptime)],
          ['On disk', n.sizeOnDisk != null ? formatBytes(n.sizeOnDisk) : '—'],
          ['Tip', n.tip ? `${num(n.tip.height)}${n.tip.mediantime ? `, ${ago(n.tip.mediantime, now)}` : ''}` : '—'],
        ]}
      />
    </Panel>
  );
}

function Index({ view: v }: { view: NetworkView }) {
  const { ord, ni } = v.index;
  return (
    <Panel title="Index" icon={<ActionIcon name="find" />}>
      <PropertyList
        items={[
          ['ord', ord.up ? `Block ${num(ord.height)}${lag(ord.lag)}` : 'Not answering'],
          ['Inscriptions', num(ord.inscriptions)],
          ['NI index', ni.up ? `Block ${num(ni.height)}${lag(ni.lag)}` : 'Not running here'],
          ['Names', num(ni.names)],
          ['Sites', num(ni.sites)],
          ['Webrings', num(ni.rings)],
        ]}
      />
    </Panel>
  );
}

function Mweb({ view: v }: { view: NetworkView }) {
  const blocks = (v.blocks ?? []).filter((b) => b.mweb);
  const held = blocks[0]?.mweb?.pool ?? null;
  const kernels = blocks.reduce((n, b) => n + (b.mweb?.kernels ?? 0), 0);
  const flow = blocks.reduce((n, b) => n + (b.mweb?.change ?? 0), 0);
  const active = v.node.mweb?.active;
  return (
    <Panel title="Private coins (MWEB)" icon={<ActionIcon name="lock" />}>
      {!active && v.node.mweb ? <p className="is-muted">MWEB isn't active on this chain.</p> : (
        <PropertyList
          items={[
            ['Held in MWEB', held != null ? ltc(held) : '—'],
            ['Private transactions', `${num(kernels)} in the last ${plural(blocks.length, 'block')}`],
            ['Net flow', blocks.length ? `${flow >= 0 ? '+' : '−'}${formatLtcAbout(Math.abs(flow))} LTC in` : '—'],
            ['Since', v.node.mweb?.since != null ? `Block ${formatHeight(v.node.mweb.since)}` : '—'],
          ]}
        />
      )}
      <p className="hint">Coins in MWEB move privately: amounts and addresses stay hidden. Names and sites stay outside it.</p>
    </Panel>
  );
}
