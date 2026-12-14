// ni-desktop-ui — Preferences, the way Netscape's Preferences window was laid out: the categories in a list at the
// left, the one picked at the right under a gray header that says what it is for. Appearance (the look, amounts,
// the keys); Browser (Home's page, whose webring What's Cool! shows, the personal toolbar, history on this computer);
// Fees (the default speed, postage, the guard); Advanced (Details everywhere, the network the app is on, and each
// network's endpoints, testable). Mainnet waits for a backup: the words checked and a password.

import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import {
  BackendError, type EndpointRole, type EndpointStatus, type Endpoints, type Network, NETWORKS, type Settings as SettingsShape,
} from '../backend/types';
import { NETWORK_LABEL } from '../lib/allowance';
import { formatAmount, formatHeight, formatLit } from '../lib/format';
import { TIP_PRESETS } from '../lib/plan';
import { useBackend } from '../app/backend';
import { START } from '../app/browse';
import { qk, useSettings, useSites, useStatus, useWallet, useWebrings } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { usePlatform } from '../app/platform';
import { href, setQuery, useRoute } from '../app/router';
import { setCoolRing, setHomePage, setPersonalToolbar, useCoolRing, useHomePage, usePersonalToolbar } from '../app/session';
import { CONFIRM_ABOVE, CONFIRM_CHOICES, LOCK_AFTER, LOCK_CHOICES, lockWords } from '../app/review';
import { backupNeeds } from '../app/setup';
import { Page } from '../app/shell';
import { LOOK_CHOICES, LOOK_LABEL, type LookChoice, setLook, useLook } from '../app/theme';
import { FeeControl, type FeeChoice } from '../ui/amount';
import { cn } from '../ui/cn';
import { Dialog } from '../ui/dialog';
import { ActionIcon, type ActionName } from '../ui/icons/actions';
import { OkIcon, StopIcon } from '../ui/icons/glyphs';
import { Button, Callout, CheckRow, Field, NetworkBadge, OptionList, Segmented, Select, SkeletonLines, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';

type Category = 'appearance' | 'browser' | 'fees' | 'security' | 'advanced';

const CATEGORIES: { id: Category; label: string; icon: ActionName; about: string }[] = [
  { id: 'appearance', label: 'Appearance', icon: 'settings', about: 'How the window looks, and how amounts read' },
  { id: 'browser', label: 'Browser', icon: 'browser', about: 'Home, What’s Cool!, the personal toolbar, visits and history' },
  { id: 'fees', label: 'Fees', icon: 'send', about: 'What spends cost by default, and the guard against typos' },
  { id: 'security', label: 'Security', icon: 'lock', about: 'When the wallet locks itself, and when a spend asks for the password' },
  { id: 'advanced', label: 'Advanced', icon: 'network', about: 'Details everywhere, the network, and its servers' },
];

const NETWORK_ABOUT: Record<Network, string> = {
  playground: 'Test chain.',
  regtest: 'Your own local chain, for development.',
  testnet: "Litecoin's public test network.",
  mainnet: 'Litecoin mainnet.',
  custom: 'Your own Litecoin mirror and coin servers.',
};

export function Settings() {
  const settings = useSettings().data;
  const slim = usePlatform().slim;
  const cats = slim ? CATEGORIES.map((c) => (c.id === 'browser' ? { ...c, about: 'Visits and history' } : c)) : CATEGORIES;
  const route = useRoute();
  const asked = route.query.get('tab');
  // the older tabs: Network now sits under Advanced
  const cat: Category = asked === 'network' ? 'advanced' : cats.some((c) => c.id === asked) ? (asked as Category) : 'appearance';
  const here = cats.find((c) => c.id === cat)!;
  return (
    <Page fill title="Preferences" description="How the app looks and browses, what spends cost, and the network it works on.">
      <div className="prefs">
        <div className="prefs__cats" role="tablist" aria-orientation="vertical" aria-label="Category">
          <span className="prefs__cats-label" aria-hidden="true">Category:</span>
          {cats.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={c.id === cat}
              className={cn('prefs__cat', c.id === cat && 'is-on')}
              onClick={() => setQuery({ tab: c.id === 'appearance' ? null : c.id })}
            >
              <ActionIcon name={c.icon} size={24} />
              <span>{c.label}</span>
            </button>
          ))}
        </div>
        <section className="prefs__panel" role="tabpanel" aria-label={here.label}>
          <header className="prefs__head">
            <b>{here.label}</b>
            <span>{here.about}</span>
          </header>
          <div className="prefs__body">
            {!settings ? <SkeletonLines lines={8} /> : (
              <>
                {cat === 'appearance' && <Appearance settings={settings} />}
                {cat === 'browser' && <BrowserPrefs />}
                {cat === 'fees' && <FeeSettings settings={settings} />}
                {cat === 'security' && <SecuritySettings settings={settings} />}
                {cat === 'advanced' && <AdvancedSettings settings={settings} />}
              </>
            )}
          </div>
        </section>
      </div>
    </Page>
  );
}

function Group({ title, children, note }: { title: string; children: ReactNode; note?: ReactNode }) {
  return (
    <fieldset className="prefs__group">
      <legend>{title}</legend>
      {note && <p className="prefs__note">{note}</p>}
      {children}
    </fieldset>
  );
}

function useSave() {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  return async (patch: Parameters<typeof backend.updateSettings>[0], note?: string): Promise<boolean> => {
    try {
      const s = await backend.updateSettings(patch);
      qc.setQueryData(qk.settings, s);
      if (note) toast({ title: note, tone: 'ok' });
      return true;
    } catch (e) {
      toast({ title: 'Not saved', body: BackendError.from(e).message, tone: 'danger' });
      return false;
    }
  };
}

// ---------------------------------------------------------------- appearance

function Appearance({ settings }: { settings: SettingsShape }) {
  const save = useSave();
  const { choice } = useLook();
  const slim = usePlatform().slim;
  const dialogs = useDialogs();
  return (
    <div className="prefs__groups">
      {/* noshi has one look (slim): nothing to choose */}
      {!slim && (
        <Group title="Look" note="Platinum is Mac OS 8; Graphite is the same desktop drawn for today, light or dark; Classic is the Windows of the time. Automatic is Graphite. View, Appearance switches it too.">
          <Segmented<LookChoice>
            label="Look"
            value={choice}
            onChange={setLook}
            options={LOOK_CHOICES.map((c) => ({ value: c, label: LOOK_LABEL[c] }))}
          />
        </Group>
      )}
      <Group title="Amounts" note="LTC by default, exact to 8 decimals; trailing zeros are dimmed so columns line up.">
        <Segmented
          label="Amounts in"
          value={settings.appearance.unit}
          onChange={(u) => void save({ appearance: { unit: u } })}
          options={[{ value: 'ltc', label: 'LTC' }, { value: 'lit', label: 'Litoshis' }]}
        />
      </Group>
      <Group title="Keyboard" note="Everything works from the keyboard: the browser's keys, ⌘K to find anything, ⌘↵ for the default button.">
        <div><Button action="keyboard" onClick={() => dialogs.open({ kind: 'shortcuts' })}>Keyboard Shortcuts…</Button></div>
      </Group>
    </div>
  );
}

// ---------------------------------------------------------------- browser

type HomeChoice = 'start' | 'mine' | 'other';

function BrowserPrefs() {
  const slim = usePlatform().slim;
  const home = useHomePage();
  const sites = useSites().data ?? [];
  const rings = useWebrings().data ?? [];
  const cool = useCoolRing();
  const personal = usePersonalToolbar();
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const [clearing, setClearing] = useState(false);
  const mine = sites.find((s) => s.name && s.head)?.name ?? null;
  const choice: HomeChoice = !home || home === START ? 'start' : home === mine ? 'mine' : 'other';
  const [other, setOther] = useState(choice === 'other' ? home ?? '' : '');
  const curator = rings.find((r) => r.id === cool) ?? rings.find((r) => r.title === "What's Cool") ?? null;
  return (
    <div className="prefs__groups">
      {/* noshi (slim): Home is the start page, and there is no What's Cool! or personal toolbar */}
      {!slim && (
        <>
          <Group title="Home" note="Where Home and ⇧⌘H go. The window always opens on the start page.">
            <OptionList<HomeChoice>
              label="Home"
              value={choice}
              onChange={(c) => setHomePage(c === 'start' ? null : c === 'mine' ? mine : other.trim() || null)}
              options={[
                { value: 'start', title: 'The start page', note: "What's New!, your corner, What's Cool! and Surprise Me" },
                ...(mine ? [{ value: 'mine' as const, title: `Your homepage, ${mine}`, note: 'Your own site, as everyone sees it.' }] : []),
                { value: 'other', title: 'Another page', note: 'Any name or location, like bob.ltc or about:new.' },
              ]}
            />
            {choice === 'other' && (
              <form className="prefs__inline" onSubmit={(e) => {
                e.preventDefault();
                setHomePage(other.trim() || null);
                toast({ title: 'Home page saved', body: other.trim() || 'The start page', tone: 'ok', icon: 'home' });
              }}>
                <TextInput value={other} onChange={(e) => setOther(e.target.value)} placeholder="bob.ltc" aria-label="Home page" spellCheck={false} autoCapitalize="none" />
                <Button type="submit">Save</Button>
              </form>
            )}
          </Group>
          <Group title="What's Cool!" note="The start page shows a curator's webring as What's Cool!. Nobody owns cool: pick whose.">
            <Select
              aria-label="Whose picks"
              value={curator?.id ?? ''}
              onChange={(e) => setCoolRing(e.target.value || null)}
              options={rings.length ? rings.map((r) => ({ value: r.id, label: `${r.title}${r.owner.name ? `, kept by ${r.owner.name}` : ''} (${r.members.length})` })) : [{ value: '', label: 'Loading webrings…' }]}
            />
          </Group>
          <Group title="Toolbar">
            <CheckRow checked={personal} onCheckedChange={setPersonalToolbar} label="Show the personal toolbar" hint="One bookmarks folder under Go to, for the places you visit most." />
          </Group>
        </>
      )}
      <Group title="History" note="The places you visit stay on this computer, and never go on-chain. Bookmarks stay too.">
        <div className="inline-actions">
          <a className="btn" href={href('/browse/about:history')}><ActionIcon name="history" />Open History</a>
          <Button action="delete" onClick={() => setClearing(true)}>Clear History…</Button>
        </div>
      </Group>
      <Dialog
        open={clearing}
        onClose={() => setClearing(false)}
        title="Clear History"
        titleIcon="history"
        description={<><h3>Clear the history of this computer?</h3><p>Back and Forward, the Go menu and Go to's list forget where you have been. Bookmarks stay.</p></>}
        footer={<>
          <Button onClick={() => setClearing(false)}>Cancel</Button>
          <Button variant="primary" action="delete" onClick={async () => {
            await backend.clearHistory();
            void qc.invalidateQueries({ queryKey: qk.visits });
            setClearing(false);
            toast({ title: 'History cleared', icon: 'history' });
          }}>Clear History</Button>
        </>}
      >
        {null}
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------- fees

function FeeSettings({ settings }: { settings: SettingsShape }) {
  const save = useSave();
  const status = useStatus().data;
  const [fee, setFee] = useState<FeeChoice>({ preset: settings.fees.preset, custom: String(settings.fees.customRate) });
  const [postage, setPostage] = useState(String(settings.fees.postage));
  const [max, setMax] = useState(String(settings.fees.maxFeeRate));
  const postageN = Number(postage);
  const maxN = Number(max);
  return (
    <div className="prefs__groups">
      <Group title="Default speed" note="What spends use unless you pick another speed in Details. Litecoin blocks are rarely full: Normal is usually 1 or 2 litoshis per vbyte.">
        {status && (
          <FeeControl value={fee} onChange={(v) => {
            setFee(v);
            const rate = Number(v.custom);
            void save({ fees: { preset: v.preset, ...(v.preset === 'custom' && rate > 0 ? { customRate: rate } : {}) } });
          }} estimates={status.fees} blockSeconds={status.blockSeconds} />
        )}
      </Group>
      <Group title="Postage" note="The value each new name, site version or inscription keeps with it. It stays yours. Litecoin's dust limit is 3,300 litoshis.">
        <form className="prefs__inline" onSubmit={(e) => {
          e.preventDefault();
          void save({ fees: { postage: postageN } }, 'Postage saved');
        }}>
          <Field label="Postage" error={!Number.isSafeInteger(postageN) || postageN < 3300 ? 'At least 3,300 litoshis.' : undefined}>
            <TextInput mono value={postage} onChange={(e) => setPostage(e.target.value)} suffix={<span className="input__unit">lit</span>} />
          </Field>
          <Button type="submit" disabled={postageN === settings.fees.postage || postageN < 3300}>Save</Button>
        </form>
      </Group>
      <Group title="Guard" note="Spends above this rate are refused, so a typo can't cost a fortune.">
        <form className="prefs__inline" onSubmit={(e) => {
          e.preventDefault();
          void save({ fees: { maxFeeRate: maxN } }, 'Guard saved');
        }}>
          <Field label="Highest fee rate">
            <TextInput mono value={max} onChange={(e) => setMax(e.target.value)} suffix={<span className="input__unit">lit/vB</span>} />
          </Field>
          <Button type="submit" disabled={maxN === settings.fees.maxFeeRate || !(maxN > 0)}>Save</Button>
        </form>
      </Group>
      {status?.tipAddress && (
        <Group title="Tip" note="Inscribing is free. A tip is a gift to The New Internet, added once to what you inscribe or mint, never to a send. Every review shows it on its own line, where you can change or remove it.">
          <Select
            aria-label="Tip"
            value={String(settings.tip)}
            onChange={(e) => void save({ tip: Number(e.target.value) }, Number(e.target.value) ? 'Tip saved' : 'No tip')}
            options={[
              { value: '0', label: 'No tip' },
              ...TIP_PRESETS.map((lit) => ({ value: String(lit), label: formatAmount(lit, settings.appearance.unit) })),
              ...(settings.tip > 0 && !(TIP_PRESETS as readonly number[]).includes(settings.tip)
                ? [{ value: String(settings.tip), label: formatAmount(settings.tip, settings.appearance.unit) }] : []),
            ]}
          />
        </Group>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- security: the lock, and the password for a spend

/**
 * As UniSat, Xverse and Leather do it: the wallet locks itself after a while with nobody at the window, and every
 * spend, sale and agent's request keeps its own review. The same settings are in Wallet, Security.
 */
function SecuritySettings({ settings }: { settings: SettingsShape }) {
  const save = useSave();
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const wallet = useWallet().data;
  const needs = backupNeeds(wallet);
  const minutes = settings.lockAfterMinutes || LOCK_AFTER;
  return (
    <div className="prefs__groups">
      <Group title="Lock" note="With no click, key or scroll in the window for this long, the wallet locks itself. Locked, it still shows balances and names, and spends nothing until you unlock it.">
        <div className="prefs__inline">
          <Field label="Lock by itself after">
            <Select
              value={String(minutes)}
              onChange={(e) => void save({ lockAfterMinutes: Number(e.target.value) }, 'Lock time saved')}
              options={[...new Set([...LOCK_CHOICES, minutes])].sort((a, b) => a - b).map((m) => ({ value: String(m), label: lockWords(m) }))}
            />
          </Field>
          <Button action="lock" disabled={!wallet || wallet.locked || needs.password} onClick={async () => {
            await backend.lock();
            void qc.invalidateQueries({ queryKey: qk.wallet });
            toast({ title: 'Wallet locked', body: 'Unlock it when you next spend.', icon: 'lock' });
          }}>Lock Now</Button>
        </div>
        {needs.password && <p className="prefs__note">The wallet has no password yet, so it can't lock: pick one in Wallet, Security.</p>}
      </Group>
      <Group title="Review" note="Every spend, sale and agent's request opens its review first, and nothing is signed until you confirm it there. On mainnet the review also says it is real money, and what it is worth in dollars.">
        <Field label="On mainnet, also ask for the password for a spend over">
          <Select
            value={String(settings.confirmAbove ?? CONFIRM_ABOVE)}
            onChange={(e) => void save({ confirmAbove: Number(e.target.value) }, 'Saved')}
            options={CONFIRM_CHOICES.map((v) => ({ value: String(v), label: v === 0 ? 'Every spend' : formatAmount(v) }))}
          />
        </Field>
      </Group>
    </div>
  );
}

// ---------------------------------------------------------------- advanced: details, the network, endpoints

const ROLES: { role: EndpointRole; key: keyof Endpoints; label: string; hint: string }[] = [
  { role: 'ord', key: 'ord', label: 'ord', hint: 'Our ord fork or any ord server: inscriptions, outputs, recursion.' },
  { role: 'indexer', key: 'indexer', label: 'NI index', hint: 'Names, sites and rings (/ni/api). Our ord fork serves it too.' },
  { role: 'esplora', key: 'esplora', label: 'Esplora', hint: 'A mempool-style API to send transactions and read fees.' },
  { role: 'rpc', key: 'rpc', label: 'Litecoin Core RPC', hint: 'Instead of Esplora: your own node.' },
  { role: 'faucet', key: 'faucet', label: 'Faucet', hint: 'Play coins, on the playground.' },
];

function AdvancedSettings({ settings }: { settings: SettingsShape }) {
  const save = useSave();
  const slim = usePlatform().slim;
  const status = useStatus().data;
  const wallet = useWallet().data;
  const dialogs = useDialogs();
  const qc = useQueryClient();
  const [pending, setPending] = useState<'mainnet' | 'backup' | null>(null);
  const [endpointsOf, setEndpointsOf] = useState<Network>(settings.network);
  const needs = backupNeeds(wallet);
  // a network with nothing to read from and send through can't be used: mainnet until it launches, unless servers are set
  const usable = (n: Network) => {
    const e = settings.endpoints[n];
    return Boolean(e?.ord && (e.esplora || e.rpc));
  };
  const switchTo = async (n: Network) => {
    if (await save({ network: n }, `Now on ${NETWORK_LABEL[n]}`)) {
      setEndpointsOf(n);
      void qc.invalidateQueries();
    }
  };
  const pick = (n: Network) => {
    if (n === settings.network) return;
    if (n === 'mainnet') return setPending(needs.any ? 'backup' : 'mainnet');
    void switchTo(n);
  };
  return (
    <div className="prefs__groups">
      <Group title="Details" note="The plain path hides the details; these show them.">
        <CheckRow
          control="switch"
          checked={settings.advanced}
          onCheckedChange={(v) => void save({ advanced: v })}
          label="Open Details everywhere"
          hint={`Speed, postage, coin control, content types, metadata, parents, destinations and the raw transactions, without a click.${slim ? '' : ' It also lists the Design System and the Icon Gallery in View and Find.'}`}
        />
        <CheckRow
          control="switch"
          checked={settings.appearance.unit === 'lit'}
          onCheckedChange={(v) => void save({ appearance: { unit: v ? 'lit' : 'ltc' } })}
          label="Show amounts in litoshis"
          hint={`1 LTC is ${formatLit(100_000_000)} litoshis. LTC stays in every tooltip.`}
        />
        {/* noshi (slim) has no developer pages to go to */}
        {settings.advanced && !slim && (
          <p className="prefs__note">
            For developers: the <a href={href('/design')}>Design System</a> and the <a href={href('/icons')}>Icon Gallery</a>.
          </p>
        )}
      </Group>
      <Group title="Network" note="noshi runs on Litecoin mainnet by default, or against your own custom servers.">
        <OptionList<Network>
          label="Network"
          value={settings.network}
          onChange={pick}
          options={NETWORKS.map((n) => ({
            value: n, title: NETWORK_LABEL[n], note: NETWORK_ABOUT[n],
            disabled: n !== settings.network && !usable(n),
            aside: settings.network === n && status ? `Block ${formatHeight(status.height)}`
              : !usable(n) ? 'No servers yet: set them below'
              : n === 'mainnet' && needs.any ? 'Back up first' : undefined,
          }))}
        />
      </Group>
      <Group title="Servers" note="Where the app reads the chain and sends transactions. A New Internet mirror serves ord and the index on one origin.">
        <Segmented size="sm" label="Servers of" value={endpointsOf} onChange={setEndpointsOf} options={NETWORKS.map((n) => ({ value: n, label: NETWORK_LABEL[n] }))} />
        <EndpointForm key={endpointsOf} network={endpointsOf} endpoints={settings.endpoints[endpointsOf]} advanced={settings.advanced} />
      </Group>
      <Dialog
        open={pending === 'mainnet'}
        onClose={() => setPending(null)}
        title="Switch to Mainnet?"
        titleIcon="network"
        icon={<NetworkBadge network="mainnet" note />}
        description={<><h3>Mainnet is Litecoin itself</h3><p>Every spend is real money and can't be undone. Your playground names and sites stay on the playground.</p></>}
        footer={
          <>
            <Button onClick={() => setPending(null)}>Stay on {NETWORK_LABEL[settings.network]}</Button>
            <Button variant="danger" onClick={() => {
              setPending(null);
              void switchTo('mainnet');
            }}>Use Mainnet</Button>
          </>
        }
      >
        <p className="hint">Every review on mainnet says real money and what it is worth in dollars, asks for your password {(settings.confirmAbove ?? CONFIRM_ABOVE) === 0 ? 'for every spend' : `over ${formatAmount(settings.confirmAbove ?? CONFIRM_ABOVE)}`} (Preferences, Security), and agents ask before every spend unless you change their allowance.</p>
      </Dialog>
      <Dialog
        open={pending === 'backup'}
        onClose={() => setPending(null)}
        title="Back Up First"
        titleIcon="key"
        icon={<ActionIcon name="key" size={32} />}
        description={<><h3>Before real money: back up this wallet</h3><p>Write down your recovery words{needs.password ? ' and pick a password' : ''}. Without them, a lost computer means lost money, and nobody can bring it back.</p></>}
        footer={
          <>
            <Button onClick={() => setPending(null)}>Not Now</Button>
            <Button variant="primary" action="key" onClick={() => {
              setPending(null);
              dialogs.open({ kind: 'backup' });
            }}>Back Up…</Button>
          </>
        }
      >
        {null}
      </Dialog>
    </div>
  );
}

function EndpointForm({ network, endpoints, advanced }: { network: Network; endpoints: Endpoints; advanced: boolean }) {
  const backend = useBackend();
  const save = useSave();
  const [values, setValues] = useState<Endpoints>(endpoints);
  const [checks, setChecks] = useState<Partial<Record<EndpointRole, EndpointStatus | 'checking'>>>({});
  const dirty = JSON.stringify(values) !== JSON.stringify(endpoints);
  const check = async (role: EndpointRole, url: string) => {
    setChecks((c) => ({ ...c, [role]: 'checking' }));
    const r = await backend.checkEndpoint({ role, url });
    setChecks((c) => ({ ...c, [role]: r }));
  };
  return (
    <form className="endpoints" onSubmit={(e) => {
      e.preventDefault();
      void save({ endpoints: { [network]: values } }, `${NETWORK_LABEL[network]} servers saved`);
    }}>
      {ROLES.map(({ role, key, label, hint }) => {
        const v = (values[key] as string | null) ?? '';
        const c = checks[role];
        return (
          <Field key={key} label={label} hint={c && c !== 'checking' ? undefined : hint}>
            <div className="endpoint-row">
              <TextInput mono value={v} placeholder="Not set" onChange={(e) => setValues({ ...values, [key]: e.target.value || (key === 'ord' ? '' : null) })} />
              <Button size="md" onClick={() => void check(role, v)} disabled={!v} loading={c === 'checking'}>Test</Button>
            </div>
            {c && c !== 'checking' && (
              <p className={cn('endpoint-check', c.ok ? 'is-ok' : 'is-bad')}>
                {c.ok ? <OkIcon size={14} /> : <StopIcon size={14} />}
                {c.ok ? `Reachable · block ${c.height?.toLocaleString('en-US')} · ${c.latencyMs} ms` : c.error}
              </p>
            )}
          </Field>
        );
      })}
      <Field label="Explorer" hint='Where "Open on the Block Explorer" goes.'>
        <TextInput mono value={values.explorer ?? ''} placeholder="Not set" onChange={(e) => setValues({ ...values, explorer: e.target.value || null })} />
      </Field>
      {advanced && network !== 'custom' && (
        <Field label="Sites domain" hint="Share links then go to each site's own host, like https://maya-ltc.sites.example/. Leave it empty until the project has one.">
          <TextInput mono value={values.sitesDomain ?? ''} placeholder="Not set" onChange={(e) => setValues({ ...values, sitesDomain: e.target.value || null })} />
        </Field>
      )}
      <div className="inline-actions">
        <Button type="submit" variant="primary" disabled={!dirty}>Save Servers</Button>
        {dirty && <Button onClick={() => setValues(endpoints)}>Undo</Button>}
      </div>
      {network === 'mainnet' && <Callout tone="danger">Mainnet's servers see your addresses as you spend real money: use your own, or ones you trust.</Callout>}
    </form>
  );
}
