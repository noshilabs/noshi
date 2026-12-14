// ni-desktop-ui — guestbooks (docs/PROTOCOL.md, `sign` and `guestbook`; usability-2026-10-31.md, part 3, item 6). The
// browser draws a site's guestbook itself, whatever the site's HTML is, at guestbook:<name>: its entries newest first,
// a page at a time (More), each signer linked to their site, and Sign the Guestbook…. To the site's holder it also
// gives the rules: Hide This Entry, Hide Everything from <name>, the entries hidden (Show Again…), and Who Can Sign
// (Anyone, Only Names, Nobody). Each rule change is a `guestbook` op, reviewed like any spend.
//
// Sign the Guestbook… is a dialog: the message (280 characters, with a counter), Sign as one of your names or
// Anonymous, and what it costs in plain words from the plan, the postage that stays with you among them; then Sign.
// Page Info and the browser's toolbar open it too, and a site's own guestbook page has a bar with it.

import { useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';
import { BackendError, type Guestbook, type GuestbookEntry, type GuestbookSigners, type Target } from '../backend/types';
import { entryFrom, SIGN_MAX, signLength, signProblem, signRefusal, SIGNERS_WORDS } from '../lib/guestbook';
import { formatHeight, plural, relativeTime } from '../lib/format';
import { isInscriptionId, shortId } from '../lib/ids';
import { useBackend } from '../app/backend';
import { browseHref } from '../app/browse';
import { qk, useGuestbook, useGuestbookPages, useNames, useSettings, useStatus, useWallet } from '../app/data';
import { useDialogs } from '../app/dialogs';
import {
  PlanCost, PlanCostPending, PlanDetails, PlanTrouble, RealMoneyBox, useReview, usePlanFlow, useRealMoney,
} from '../app/review';
import { navigate } from '../app/router';
import { Dialog } from '../ui/dialog';
import { useDebounced, useNow } from '../ui/hooks';
import { ActionIcon } from '../ui/icons/actions';
import { MonoId } from '../ui/ids';
import { Button, Callout, DetailsButton, Field, Segmented, Select, SkeletonLines, Textarea } from '../ui/primitives';
import { useToast } from '../ui/toast';
import { Page } from './common';

/** The name or root a site's guestbook goes by. */
export const guestbookSite = (t: Target): string | null => (t.kind === 'site' || t.kind === 'file' ? t.name ?? t.ids.root ?? null : null);

// ---------------------------------------------------------------- the browser's guestbook page

export function GuestbookPage({ target: t }: { target: Target }) {
  const site = guestbookSite(t);
  // a page at a time, as guestbooks were: ten entries, then More
  const pages = useGuestbookPages(site, 10);
  const dialogs = useDialogs();
  const now = useNow(60_000);
  if (!site || !t.version) {
    return (
      <Page icon="guestbook" title={<>No guestbook at {t.name ?? t.location}</>}>
        <p>A guestbook belongs to a site, and {t.name ?? 'this place'} has no site yet.</p>
        {t.name && <div className="nobody__actions"><a className="btn" href={browseHref(t.name)}>Go to {t.name}</a></div>}
      </Page>
    );
  }
  const first = pages.data?.pages[0];
  const entries = pages.data?.pages.flatMap((p) => p.entries) ?? [];
  const closed = first?.rules.signers === 'nobody';
  return (
    <div className="browse__doc guide gbook">
      <h1 className="browse__h1"><ActionIcon name="guestbook" size={32} /> Guestbook of {t.title ?? site}</h1>
      <p>
        {first ? <>{plural(first.count, 'entry', 'entries')}, newest first.</> : 'Reading it…'}
        {' '}Each entry is written on Litecoin by whoever signed it: {t.yours ? 'you can hide one, but nobody can erase it.' : 'its owner can hide one, but nobody can erase it.'}
      </p>
      <div className="nobody__actions">
        {!closed && <Button variant="primary" action="guestbook" onClick={() => dialogs.open({ kind: 'sign', site })}>Sign the Guestbook…</Button>}
        {closed && <span className="hint">Closed: {t.yours ? 'you take no entries now.' : 'its owner takes no entries.'}</span>}
        <a className="btn" href={browseHref(t.name ?? t.location)}><ActionIcon name="sites" />Back to the Site</a>
      </div>
      {t.yours && first && <Rules site={site} book={first} />}
      {pages.error ? (
        <Callout tone="danger" title="This guestbook can't be read right now">{BackendError.from(pages.error).message}</Callout>
      ) : !pages.data ? <SkeletonLines lines={6} /> : entries.length === 0 ? (
        <p className="feed__none">Nobody has signed yet{closed ? '.' : '. Be the first!'}</p>
      ) : (
        <ol className="gbook__list" aria-label="Entries">
          {entries.map((e) => <Entry key={e.id} entry={e} now={now} site={site} book={first!} owner={t.yours} />)}
        </ol>
      )}
      {pages.hasNextPage && (
        <div className="guide__more">
          <Button loading={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>More</Button>
        </div>
      )}
    </div>
  );
}

function Entry({ entry: e, now, site, book, owner }: { entry: GuestbookEntry; now: number; site: string; book: Guestbook; owner: boolean }) {
  const hide = useRulesChange(site);
  return (
    <li className="gbook__entry">
      <p className="gbook__who">
        {e.from ? <a href={browseHref(e.from)}><b>{e.from}</b></a> : <b>{entryFrom(e)}</b>} wrote:
        <span className="gbook__when">block {formatHeight(e.height)}, {relativeTime(e.at, now)}</span>
      </p>
      <p className="gbook__text">{e.text}</p>
      {owner && (
        <p className="gbook__actions">
          <Button size="sm" variant="ghost" action="hide" onClick={() => hide({ hide: [...book.rules.hide, e.id] })}>Hide This Entry…</Button>
          {e.from && (
            <Button size="sm" variant="ghost" action="hide" onClick={() => hide({ hide: [...book.rules.hide, e.from!] })}>Hide Everything from {e.from}…</Button>
          )}
        </p>
      )}
    </li>
  );
}

/**
 * A change of the rules, reviewed like any spend. The newest rules op states every rule, so a change sends the whole
 * new list of what is hidden, or who may sign.
 */
function useRulesChange(site: string) {
  const backend = useBackend();
  const review = useReview();
  return (change: { hide?: string[]; signers?: GuestbookSigners }) => review({
    make: (feeRate) => backend.planGuestbookRules({ site, ...change, ...(feeRate ? { feeRate } : {}) }),
  });
}

/** The holder's box: who may sign, and what is hidden, with Show Again for each. */
function Rules({ site, book }: { site: string; book: Guestbook }) {
  const change = useRulesChange(site);
  return (
    <section className="gbook__rules" aria-label="Your guestbook's rules">
      <div className="gbook__row">
        <span className="gbook__label">Who can sign:</span>
        <Segmented<GuestbookSigners>
          label="Who can sign"
          value={book.rules.signers}
          onChange={(signers) => signers !== book.rules.signers && change({ signers })}
          options={(['anyone', 'names', 'nobody'] as const).map((v) => ({ value: v, label: SIGNERS_WORDS[v] }))}
        />
      </div>
      <p className="hint">
        {book.rules.signers === 'anyone' ? 'Anyone can sign, with one of their names or without.'
          : book.rules.signers === 'names' ? 'Only names can sign: entries without one stay out, old ones too.'
            : 'Closed: nobody can sign, and the entries stay out until you open it again.'}
        {' '}A change is a small inscription of its own, like a version.
      </p>
      {(book.hidden > 0 || book.rules.hide.length > 0) && (
        <div className="gbook__hidden">
          <p><b>{plural(book.hidden, 'entry', 'entries')} hidden.</b> They stay on-chain; mirrors leave them out.</p>
          <ul>
            {book.rules.hide.map((x) => (
              <li key={x}>
                <ActionIcon name="hide" />
                {isInscriptionId(x) ? <span>An entry, <MonoId value={x} copy={false} /></span> : <span>Everything from <a href={browseHref(x)}>{x}</a></span>}
                <Button size="sm" variant="ghost" onClick={() => change({ hide: book.rules.hide.filter((y) => y !== x) })}>Show Again…</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- what Page Info, the corner and the bar say

/** Page Info's GUESTBOOK row: the count, the newest entry, and Sign the Guestbook…. */
export function GuestbookSummary({ target: t }: { target: Target }) {
  const site = guestbookSite(t);
  const book = useGuestbook(site).data;
  const dialogs = useDialogs();
  const now = useNow(60_000);
  if (!site || !book) return null;
  const newest = book.entries[0];
  return (
    <>
      <b>{plural(book.count, 'entry', 'entries')}{t.yours && book.hidden > 0 ? `, ${book.hidden} hidden` : ''}</b>
      {newest && <span>The newest from {entryFrom(newest)}, {relativeTime(newest.at, now)}.</span>}
      {book.rules.signers !== 'anyone' && <span>{book.rules.signers === 'names' ? 'Only names can sign it.' : 'Closed: nobody can sign it.'}</span>}
      <span className="pageinfo__inline">
        <a href={browseHref(`guestbook:${site}`)}>Read It</a>
        {book.rules.signers !== 'nobody' && (
          <Button size="sm" action="guestbook" onClick={() => dialogs.open({ kind: 'sign', site })}>Sign the Guestbook…</Button>
        )}
      </span>
    </>
  );
}

/** The bar over a site's own guestbook page: the real entries are a click away, and signing one. */
export function GuestbookBar({ target: t }: { target: Target }) {
  const site = guestbookSite(t);
  const book = useGuestbook(site).data;
  const dialogs = useDialogs();
  if (!site || !book) return null;
  return (
    <div className="browse__note" aria-live="polite">
      <ActionIcon name="guestbook" />
      <span><b>{t.name ?? 'This site'}'s guestbook:</b> {plural(book.count, 'entry', 'entries')}.</span>
      {book.rules.signers !== 'nobody' && <Button size="sm" action="guestbook" onClick={() => dialogs.open({ kind: 'sign', site })}>Sign the Guestbook…</Button>}
      <a className="btn btn--sm" href={browseHref(`guestbook:${site}`)}>{t.yours ? 'Every Entry and the Rules' : 'Every Entry'}</a>
    </div>
  );
}

// ---------------------------------------------------------------- Sign the Guestbook…

const ANONYMOUS = '';

export function SignDialog({ site, onClose }: { site: string; onClose: () => void }) {
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const status = useStatus().data;
  const settings = useSettings().data;
  const wallet = useWallet().data;
  const book = useGuestbook(site).data;
  const names = (useNames().data ?? []).filter((n) => n.state !== 'claiming');
  const [message, setMessage] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [details, setDetails] = useState(false);
  const countId = useId();
  // a name of yours by default, so the entry links back to your site; else anonymous
  const from = picked ?? (names.find((n) => n.state === 'registered' && n.site) ?? names[0])?.name ?? ANONYMOUS;
  const text = useDebounced(message, 450);
  const length = signLength(message);
  const problem = message ? signProblem(message) : null;
  const refusal = book ? signRefusal(book, from || null) : null;
  const ready = !!wallet && !!book && !signProblem(text) && !refusal;
  const make = ready
    ? (feeRate?: number) => backend.planSign({ site, message: text, ...(from ? { from } : {}), ...(feeRate ? { feeRate } : {}) })
    : null;
  const flow = usePlanFlow(make, JSON.stringify([text, from, ready]));
  const money = useRealMoney(flow.plan, flow.error);
  const explorer = settings && status && !status.demo ? settings.endpoints[status.network].explorer : null;
  const whose = book?.name ?? (site.includes('.') ? site : shortId(site));
  const plan = flow.plan;

  const sign = async () => {
    if (!money.ready || text !== message) return;
    const op = await flow.confirm({ passphrase: money.passphrase });
    if (!op) return;
    void qc.invalidateQueries({ queryKey: qk.guestbook(site) });
    toast({
      title: 'Guestbook entry sent',
      body: `It shows in ${whose}'s guestbook once it's in a block.`,
      tone: 'ok',
      icon: 'guestbook',
      action: { label: 'Activity', onClick: () => navigate(`/activity/${op.id}`) },
    });
    onClose();
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Sign ${whose}'s Guestbook`}
      titleIcon="guestbook"
      icon={<ActionIcon name="guestbook" size={32} />}
      description={
        <>
          <h3>Sign {whose}'s guestbook?</h3>
          <p>Your entry is written on Litecoin, for everyone to read, for good. {whose}'s owner can hide it, but nobody can erase it.</p>
        </>
      }
      footerStart={plan && <DetailsButton open={details} onToggle={() => setDetails(!details)} />}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" action="guestbook" onClick={() => void sign()} disabled={!flow.canConfirm || !money.ready || text !== message} loading={flow.phase === 'confirming'}>
            {money.verb('Sign')}
          </Button>
        </>
      }
    >
      <div className="sign-dialog">
        {wallet === null && (
          <Callout tone="info" title="Signing needs a wallet">
            An entry is written on Litecoin, so it takes a few coins. Get your own name first: the app sets up a wallet with it.
          </Callout>
        )}
        <form
          className="sign-dialog__form"
          onSubmit={(e) => {
            e.preventDefault();
            void sign();
          }}
        >
          <Field
            label="Your message"
            aside={<span id={countId} className={length > SIGN_MAX ? 'sign-dialog__count is-over' : 'sign-dialog__count'} aria-live="polite">{length} of {SIGN_MAX}</span>}
            error={problem && problem !== 'Write something first.' ? problem : undefined}
            hint="Plain words; it shows exactly as you write it."
          >
            <Textarea
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={`A message for ${whose}`}
              data-autofocus=""
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  void sign();
                }
              }}
            />
          </Field>
          <Field label="Sign as:" hint={from ? 'Signed by your name: the entry links to its site.' : 'No name goes with it.'}>
            <Select
              value={from}
              onChange={(e) => setPicked(e.target.value)}
              options={[...names.map((n) => ({ value: n.name, label: n.name })), { value: ANONYMOUS, label: 'Anonymous' }]}
            />
          </Field>
        </form>
        {refusal && <Callout tone="warn" title="It wouldn't count">{refusal}</Callout>}
        {/* the cost has its place from the start, so nothing moves under the pointer when it comes */}
        {!!wallet && !!book && !refusal && (
          <>
            <RealMoneyBox money={money} plan={plan} error={flow.error} onSubmit={() => void sign()} />
            <PlanTrouble flow={flow} />
            {plan && ready && message.trim() ? <PlanCost plan={plan} onTip={flow.setTip} /> : !flow.error && <PlanCostPending {...(message.trim() ? {} : { text: 'The cost shows once there is a message.', idle: true })} />}
            {plan && details && <PlanDetails plan={plan} fee={flow.fee} onFee={flow.setFee} explorer={explorer} />}
          </>
        )}
        {book && book.count > 0 && <p className="hint">{plural(book.count, 'entry', 'entries')} so far{book.rules.signers === 'names' ? '; only names can sign' : ''}.</p>}
      </div>
    </Dialog>
  );
}
