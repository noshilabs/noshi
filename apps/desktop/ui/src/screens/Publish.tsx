// ni-desktop-ui — publishing a site, in one dialog: what changed (a note kept with the version), the webrings to list
// it in, a name to point at it, then the cost and Publish. Details holds the speed, the coins, the steps and the files
// written. The plan is worked out again as the choices change. A first publish says that it is public and permanent,
// and then opens the site in the browser as everyone sees it, with Share. Listing a webring someone else keeps asks
// to join it: the site is in once the ring lists it back. A webring's Join… and Leave… open it with that ring ticked
// or not; a remix's first version credits the site it came from.
//
// Folded away under "Credits (optional)", so the plain path stays one click: a new site's credits (creator, created,
// source, rights: Dublin Core its root keeps for good, as `site publish --creator …` writes them) and aliases, more
// paths for files of the site (`--alias`), the same inscription at both. A version keeps the aliases of the one
// before; a published site's credits are its root's, so only its aliases can change.

import { useMemo, useState } from 'react';
import type { SiteCredits } from '../backend/types';
import { formatBytes, plural } from '../lib/format';
import { aliasProblem, treeAliases } from '../lib/paths';
import { usePlatform } from '../app/platform';
import { isInscriptionId } from '../lib/ids';
import { siteZip } from '../lib/siteZip';
import { useBackend } from '../app/backend';
import { browseTo } from '../app/browse';
import { useNames, useRings, useWebrings, useSettings, useSite, useSiteFiles, useStatus } from '../app/data';
import { PlanCost, PlanCostPending, PlanDetails, PlanTrouble, RealMoneyBox, usePlanFlow, useRealMoney } from '../app/review';
import { navigate } from '../app/router';
import { Dialog } from '../ui/dialog';
import { useDebounced } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { Badge, Button, Callout, CheckRow, Details, DetailsButton, Field, Select, TextInput } from '../ui/primitives';
import { useToast } from '../ui/toast';

const NONE: string[] = [];

/** The credits a new site's root can keep, as the CLI's `site publish` flags name them. */
const CREDITS: { key: keyof SiteCredits; label: string; hint: string; placeholder: string }[] = [
  { key: 'creator', label: 'Made by', hint: 'creator: who made it.', placeholder: 'Your name, or theirs' },
  { key: 'created', label: 'Made on', hint: 'created: when, as its makers date it.', placeholder: '1996-04-01' },
  { key: 'source', label: 'Source', hint: 'source: where it comes from, a URL or an archive’s record.', placeholder: 'https://…' },
  { key: 'rights', label: 'Rights', hint: 'rights: who holds them, or its license.', placeholder: 'CC BY 4.0' },
];

interface AliasRow { alias: string; path: string }

interface PublishProps {
  siteId: string;
  /** Webrings to start listing (a ring's Join…) or stop listing (Leave…). */
  join?: string[] | undefined;
  leave?: string[] | undefined;
  onClose: () => void;
  onDone?: () => void;
}

export function PublishDialog(props: PublishProps) {
  return usePlatform().webLive ? <ExportDraft {...props} /> : <DesktopPublish {...props} />;
}

function ExportDraft({ siteId, join = NONE, leave = NONE, onClose }: PublishProps) {
  const backend = useBackend();
  const { data: site, error } = useSite(siteId);
  const [problem, setProblem] = useState('');
  const rings = [...new Set([...(site?.rings ?? []), ...join])].filter((r) => !leave.includes(r));
  const command = ['noshi site publish site', ...rings.filter(isInscriptionId).map((r) => '--ring ' + r)].join(' ');
  const download = async () => {
    try {
      const files = await backend.siteFiles({ id: siteId });
      const zip = siteZip(await Promise.all(files.map(({ path }) => backend.readFile({ id: siteId, path }))));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(zip);
      a.download = 'site.zip';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      setProblem('');
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not export this folder.'); }
  };
  return (
    <Dialog open onClose={onClose} title="Publish a folder" titleIcon="publish"
      description="Your draft stays in this browser. Download a copy to publish a version with the desktop app or CLI."
      footer={<><Button onClick={onClose}>Close</Button><Button variant="primary" disabled={!site?.files} onClick={() => void download()}>Download ZIP</Button></>}>
      <p>{site?.title} · {plural(site?.files ?? 0, 'file')} · {formatBytes(site?.bytes ?? 0)}</p>
      <p>Extract the ZIP. In the <a href="https://noshi.cc/#download" target="_blank" rel="noopener noreferrer">desktop app</a>, choose New site → A folder, select <b>site</b> and pick the webrings again.</p>
      <p>Or run this from the folder containing <b>site</b> for a first publication. Review the cost before signing.</p>
      <code style={{ overflowWrap: 'anywhere' }}>{command}</code>
      <p>Keep the published folder and its .ni.json file for future updates. Public neighborhoods are open to everyone.</p>
      {(problem || error) && <p role="alert">{problem || 'Unable to read this draft.'}</p>}
    </Dialog>
  );
}

function DesktopPublish({ siteId, join = NONE, leave = NONE, onClose, onDone }: PublishProps) {
  const site = useSite(siteId).data;
  const files = useSiteFiles(siteId).data;
  const rings = useRings().data ?? [];
  const neighborhoods = new Set(useWebrings().data?.filter((r) => r.neighborhood).map((r) => r.id));
  const names = useNames().data ?? [];
  const status = useStatus().data;
  const settings = useSettings().data;
  const backend = useBackend();
  const toast = useToast();
  const [typed, setMessage] = useState<string | null>(null);
  // a remix's first version credits where it came from
  const credit = site && !site.root && site.source.kind === 'remix' ? `Remix of ${site.source.from.replace(/@\d+\/$/, '')}` : '';
  const message = typed ?? credit;
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [point, setPoint] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const note = useDebounced(message.trim(), 450);
  const [credits, setCredits] = useState<SiteCredits>({});
  const [rows, setRows] = useState<AliasRow[] | null>(null);

  const ringsNow = chosen ?? [...new Set([...(site?.rings ?? []), ...join])].filter((r) => !leave.includes(r));
  const pointable = names.filter((n) => n.state !== 'claiming' && (!site?.root || n.site !== site.root));
  // A name can already point to another site. Repoint it only on explicit selection.
  const pointTo = point ?? '';
  const changed = (files ?? []).filter((f) => f.state !== 'same');
  const reused = (files ?? []).filter((f) => f.state === 'same').length;
  const ringsChanged = !!site && JSON.stringify([...ringsNow].sort()) !== JSON.stringify([...site.rings].sort());
  const hasIndex = (files ?? []).some((f) => f.path === 'index.html' && f.state !== 'removed');
  const version = site ? (site.head?.number ?? 0) + 1 : 1;

  // The aliases: the last version's, until they are changed here
  const live = useMemo(() => new Set((files ?? []).filter((f) => f.state !== 'removed').map((f) => f.path)), [files]);
  const kept = useMemo(() => Object.entries(treeAliases(site?.head?.tree ?? {}, live)).map(([alias, path]) => ({ alias, path })), [site?.head?.tree, live]);
  const aliasRows = rows ?? kept;
  const aliasNames = new Set(aliasRows.map((r) => r.alias.trim().replace(/^\/+/, '')).filter(Boolean));
  const aliasProblems = aliasRows.map((r) => aliasProblem(r.alias, r.path, live, aliasNames));
  const aliases = Object.fromEntries(aliasRows.filter((r) => r.alias.trim()).map((r) => [r.alias.trim().replace(/^\/+/, ''), r.path]));
  const aliasesChanged = JSON.stringify(aliases) !== JSON.stringify(Object.fromEntries(kept.map((r) => [r.alias, r.path])));
  // a new site's credits; a published one's are its root's
  const credited = Object.fromEntries(Object.entries(credits).map(([k, v]) => [k, v?.trim() ?? '']).filter(([, v]) => v)) as SiteCredits;
  const nothing = !!site?.root && changed.length === 0 && !ringsChanged && !pointTo && !aliasesChanged;
  const ready = !!site && !!files && hasIndex && !nothing && aliasProblems.every((x) => !x);

  // The plan is made again when any input changes (the key); the flow reads the newest make
  const key = JSON.stringify([note, [...ringsNow].sort(), pointTo, ready, credited, aliases]);
  const make = ready
    ? (feeRate?: number) => backend.planPublish({
      id: siteId, ...(note ? { message: note } : {}), rings: ringsNow, ...(pointTo ? { pointName: pointTo } : {}),
      ...(!site?.root && Object.keys(credited).length ? { credits: credited } : {}),
      ...(Object.keys(aliases).length || kept.length ? { aliases } : {}),
      ...(feeRate ? { feeRate } : {}),
    })
    : null;
  const flow = usePlanFlow(make, key);
  // what the plan says besides its files: the root's credits and the aliases, in ni-core's words
  const also = (flow.plan?.summary ?? []).filter((line) => /^\s+(aliases|root says)\s/.test(line))
    .map((line) => line.trim().replace(/^aliases\s+/, 'Aliases: ').replace(/^root says/, 'The root says'));
  const money = useRealMoney(flow.plan, flow.error);
  const explorer = settings && status && !status.demo ? settings.endpoints[status.network].explorer : null;

  // Rings someone else keeps that this version starts listing, and that don't list the site yet: requests to join
  const siteName = pointTo || site?.name || null;
  const asking = rings.filter((r) => !neighborhoods.has(r.id) && ringsNow.includes(r.id) && (!site?.root || !site.rings.includes(r.id)) && !r.members.some((m) => m === siteName || m === site?.root));

  const publish = async () => {
    if (!money.ready) return;
    const op = await flow.confirm({ passphrase: money.passphrase });
    if (!op || !site) return;
    const first = !site.root;
    toast({
      title: 'Publish sent',
      body: `${site.title}, version ${version}, is on its way. Check Activity for confirmation, then allow time for indexing.`,
      tone: 'ok',
      icon: 'publish',
      action: { label: 'Activity', onClick: () => navigate(`/activity/${op.id}`) },
    });
    for (const r of asking) {
      toast({ title: `Asked to join ${r.title}`, body: `You're in once its keeper lists ${siteName ?? 'your site'}.`, tone: 'info', icon: 'webring' });
    }
    onClose();
    // The first time, show the site as everyone will see it, with Share
    if (first && siteName) browseTo(siteName, { query: { welcome: 1 } });
    else onDone?.();
  };

  const title = site ? `Publish ${site.title}` : 'Publish';
  const lead = !site
    ? ''
    : !site.root
      ? `It puts ${site.title} on Litecoin for the first time, as version 1, with ${plural((files ?? []).filter((f) => f.state !== 'removed').length, 'file')}.`
      : changed.length === 0 && (ringsChanged || aliasesChanged)
        ? `Version ${version} changes only ${ringsChanged ? `the webrings ${site.title} lists` : 'its aliases'}: its ${plural(reused, 'file')} stay as they are, so only the version itself is inscribed.`
        : `It puts ${plural(changed.length, 'change')} live as version ${version}. The ${plural(reused, 'file')} that didn't change are reused, so you only pay for the new ones.`;

  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={title}
      titleIcon="publish"
      icon={<ActionIcon name="publish" size={32} />}
      description={
        <>
          <h3>{site ? `Publish ${site.title}?` : 'Publish'}</h3>
          {lead && <p>{lead} Nothing is sent until you click Publish.</p>}
          {site && !site.root && <p><b>Anyone can see this, and every version stays forever.</b> You can publish new versions, but not erase old ones.</p>}
        </>
      }
      footerStart={flow.plan && <DetailsButton open={details} onToggle={() => setDetails(!details)} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="publish" onClick={() => void publish()} disabled={!flow.canConfirm || !money.ready} loading={flow.phase === 'confirming'}>{money.verb('Publish')}</Button>
        </>
      }
    >
      <div className="publish-dialog">
        {files && !hasIndex && <Callout tone="danger" title="No index.html">A site opens with index.html: add one before you publish.</Callout>}
        {nothing && <Callout tone="ok" title={`Version ${site?.head?.number} is live`}>Nothing has changed since. Edit the site to make the next version.</Callout>}

        <form
          className="publish-dialog__form"
          onSubmit={(e) => {
            e.preventDefault();
            void publish();
          }}
        >
          <Field label="What changed?" hint="A short note, kept with the version.">
            <TextInput value={message} onChange={(e) => setMessage(e.target.value)} placeholder={site?.root ? 'New photos, fixed a typo…' : 'First version'} maxLength={200} data-autofocus="" />
          </Field>
          {pointable.length > 0 && (
            <Field label="Point a name at it" hint="The name then follows every new version.">
              <Select
                value={pointTo}
                onChange={(e) => setPoint(e.target.value)}
                options={[{ value: '', label: site?.name ? `Keep ${site.name}` : 'Not now' }, ...pointable.map((n) => ({ value: n.name, label: n.site ? n.name + ' (replace current site)' : n.name }))]}
              />
            </Field>
          )}
          {rings.length > 0 && (
            <fieldset className="publish-dialog__rings">
              <legend>List this site in:</legend>
              {rings.map((r) => {
                const listed = r.members.some((m) => m === siteName || m === site?.root);
                return (
                  <CheckRow
                    key={r.id}
                    checked={ringsNow.includes(r.id)}
                    onCheckedChange={(v) => setChosen(v ? [...ringsNow, r.id] : ringsNow.filter((x) => x !== r.id))}
                    label={<>{r.title} {r.mine && <Badge size="sm">Yours</Badge>}</>}
                    hint={neighborhoods.has(r.id) ? 'Open to everyone. Your site appears after confirmation.' : `${plural(r.members.length, 'site')}: ${r.members.slice(0, 4).join(', ')}${r.members.length > 4 ? ' and more' : ''}.${
                      listed ? '' : " You're in once its keeper lists you."}`}
                  />
                );
              })}
            </fieldset>
          )}
          {site && (
            <Details
              label={site.root ? 'Aliases (optional)' : 'Credits (optional)'}
              aside={kept.length > 0 && !rows ? `Keeps ${plural(kept.length, 'alias', 'aliases')} from version ${site.head?.number}` : undefined}
            >
              {!site.root ? (
                <div className="publish-dialog__credits">
                  <p className="hint">Kept in the site’s first inscription for good, where anyone can read them, as an archive credits its sources. Leave out what doesn’t apply.</p>
                  {CREDITS.map((c) => (
                    <Field key={c.key} label={c.label} hint={c.hint}>
                      <TextInput value={credits[c.key] ?? ''} onChange={(e) => setCredits({ ...credits, [c.key]: e.target.value })} placeholder={c.placeholder} maxLength={300} />
                    </Field>
                  ))}
                </div>
              ) : (
                <p className="hint">Its credits are in its first inscription, written with version 1, and stay as they are.</p>
              )}
              <fieldset className="publish-dialog__aliases">
                <legend>Aliases: more paths for a page, the same inscription at both, nothing more to pay for.</legend>
                {aliasRows.map((r, i) => (
                  <div key={i} className="publish-dialog__alias">
                    <Field label="Path" error={aliasProblems[i] ?? undefined}>
                      <TextInput mono value={r.alias} onChange={(e) => setRows(aliasRows.map((x, j) => (j === i ? { ...x, alias: e.target.value } : x)))} placeholder="Index.HTML" spellCheck={false} autoCapitalize="none" />
                    </Field>
                    <Field label="Same as">
                      <Select
                        value={r.path}
                        onChange={(e) => setRows(aliasRows.map((x, j) => (j === i ? { ...x, path: e.target.value } : x)))}
                        options={[...live].sort().map((p) => ({ value: p, label: p }))}
                      />
                    </Field>
                    <Button size="sm" action="delete" aria-label={`Remove the alias ${r.alias || i + 1}`} onClick={() => setRows(aliasRows.filter((_, j) => j !== i))}>Remove</Button>
                  </div>
                ))}
                <div className="inline-actions">
                  <Button size="sm" onClick={() => setRows([...aliasRows, { alias: '', path: live.has('index.html') ? 'index.html' : [...live].sort()[0] ?? '' }])}>Add Alias</Button>
                  <span className="hint">For links that spell a path another way, like an old site’s INDEX.HTM.</span>
                </div>
              </fieldset>
            </Details>
          )}
        </form>

        {ready && (
          <>
            <RealMoneyBox money={money} plan={flow.plan} error={flow.error} onSubmit={() => void publish()} />
            <PlanTrouble flow={flow} />
            {flow.plan ? <PlanCost plan={flow.plan} onTip={flow.setTip} /> : !flow.error && <PlanCostPending />}
            {flow.plan && details && (
              <PlanDetails
                plan={flow.plan}
                fee={flow.fee}
                onFee={flow.setFee}
                explorer={explorer}
                extra={(changed.length > 0 || also.length > 0) && (
                  <>
                    {changed.length > 0 && (
                      <div className="plan-details__row plan-details__row--top">
                        <span className="plan-details__label">Files:</span>
                        <span className="plan-details__files">
                          {changed.map((f) => `${f.path} (${f.state}, ${formatBytes(f.bytes)})`).join(' · ')}
                        </span>
                      </div>
                    )}
                    {also.length > 0 && (
                      <div className="plan-details__row plan-details__row--top">
                        <span className="plan-details__label">Also:</span>
                        <span className="plan-details__files plan-details__also">{also.map((line) => <span key={line}>{line}</span>)}</span>
                      </div>
                    )}
                  </>
                )}
              />
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
