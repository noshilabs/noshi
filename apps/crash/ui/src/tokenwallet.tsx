// crash-ui — Tokens: what the wallet holds of runes and LTC-20, and the spends that move them, laid out as the Wallet
// is (a box per thing to do, the review sheet for every spend). Modelled on how UniSat and Xverse present them:
//
//   Runes    what you hold, each with Send, and any waiting in a sale box, with Take It Home; Send (one rune per
//            send, as ord's wallet sends them: from your outputs that hold it, never one with an inscription, the
//            rest of every rune on them back to you; to several recipients at once as ord's `wallet split` does, an
//            output each in one transaction, its runestone measured against the 83 bytes a node relays); Mint (a rune
//            by name or id, what one mint gives and how many are left, before anything is planned; Repeat for several,
//            as UniSat's repeat mint, a transaction each, chained); Etch (a new rune
//            as ord's `wallet batch` etches one: its name, symbol, decimals, premine and open mint, its window in
//            blocks or +N after the etching, turbo, a file to ride on and a parent from the wallet; a commit now, and
//            the reveal that etches it once the commit is 5 blocks deep, sent by the app itself, the wait in Activity)
//   LTC-20   what your inscription address holds, available and in transfers; a transfer in its two steps, as every
//            BRC-20 wallet does it (inscribe the transfer at the address holding the balance, then send that
//            inscription), several inscribed at once as UniSat's "inscribe transfer" does, each sent on its own; Mint
//            (Repeat for several at once, one reveal, as UniSat's repeat mint) and Deploy, the token looked up first
//
// Every To field is the Wallet's, with the address book (picked from it, saved to it as you go).
//
// Nothing here signs. Each Review… makes the plan and opens the review sheet, which says what moves where and what
// it costs; nothing is sent until its button is pressed there (with the password on mainnet, over Preferences' line).
// Amounts are decimal text, compared exactly (lib/decimal.ts), and checked again by the core before any plan.

import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { useBackend } from '@ni/app/backend';
import { browseHref } from '@ni/app/browse';
import { useInscriptions, useLtc20Wallet, useSettings, useStatus, useTokens, useWallet } from '@ni/app/data';
import { useReview } from '@ni/app/review';
import { setQuery, useRoute } from '@ni/app/router';
import { Page } from '@ni/app/shell';
import { NoWallet } from '@ni/screens/NoWallet';
import { SaleBoxes } from '@ni/screens/Wallet';
import { ToAddress } from '@ni/screens/AddressBook';
import { BackendError, type Ltc20Waiting, type Network, type TokenHeld } from '@ni/backend/types';
import { addDecimal, amountProblem, compareDecimal, groupDecimal, isDecimal, isZeroDecimal, mulDecimal, subDecimal } from '@ni/lib/decimal';
import { formatBytes, formatFeeRate, formatHeight, formatLtcAbout, plural } from '@ni/lib/format';
import { inscriptionName } from '@ni/lib/holdings';
import { isAddress } from '@ni/lib/ids';
import { contentTypeFor } from '@ni/lib/paths';
import { base64 } from '@ni/lib/preview';
import { AT_ONCE, MOST_LTC20_MINTS, MOST_RUNE_MINTS, type MintsCost, POSTAGE, ltc20MintsCost, ltc20MintsLeft, repeatOf, repeatProblem, runeMintsCost } from '@ni/lib/mints';
import { MAX_RUNESTONE, recipientsLeft, runeUnits, sendRunestoneBytes } from '@ni/lib/runes';
import { feeRateOf } from '@ni/ui/amount';
import { ActionIcon } from '@ni/ui/icons/actions';
import { CopyButton } from '@ni/ui/ids';
import { Badge, Button, Callout, CheckRow, Field, IconButton, Meter, Panel, Select, SkeletonLines, TextInput } from '@ni/ui/primitives';
import { TabPanel, Tabs } from '@ni/ui/tabs';

type Tab = 'runes' | 'ltc20';

/** What is wrong with an address typed, checked as the Wallet's Send checks it; undefined when nothing is. */
const addressProblem = (to: string, network: Network): string | undefined =>
  to.trim() !== '' && !isAddress(to.trim(), network) ? `That is not a ${network} address.` : undefined;

/** The address an amount goes to, checked as the Wallet's Send checks it. */
function useRecipient(network: Network) {
  const [to, setTo] = useState('');
  const error = addressProblem(to, network);
  return { to, setTo, bad: !!error, ok: isAddress(to.trim(), network), error };
}

/** The To field, the Wallet's own: an address typed or picked from the address book, saved there as you go. */
function ToField({ recipient, network, hint, label = 'To' }: {
  recipient: { to: string; setTo: (to: string) => void; error: string | undefined }; network: Network; hint?: string; label?: string;
}) {
  return <ToAddress value={recipient.to} onChange={recipient.setTo} network={network} hint={hint} label={label} />;
}

/** An amount with a Max that fills in what there is. */
function AmountField({ label = 'Amount', value, onChange, problem, hint, max, unit }: {
  label?: string; value: string; onChange: (v: string) => void; problem: string | null; hint?: ReactNode; max?: string | null; unit?: string;
}) {
  return (
    <Field label={label} error={problem ?? undefined} hint={hint}>
      <TextInput
        mono inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder="0"
        suffix={<>
          {unit && <span className="input__unit">{unit}</span>}
          {max && !isZeroDecimal(max) && <button type="button" className="btn btn--ghost btn--sm" onClick={() => onChange(max)}>Max</button>}
        </>}
      />
    </Field>
  );
}

/** How many times a mint is repeated (UniSat's repeat mint), with Max: what is left, or the most one plan makes. */
function RepeatField({ value, onChange, most, problem, hint }: {
  value: string; onChange: (v: string) => void; most: number; problem: string | null; hint: ReactNode;
}) {
  return (
    <Field label="Repeat" error={problem ?? undefined} hint={hint}>
      <TextInput
        mono inputMode="numeric" value={value} onChange={(e) => onChange(e.target.value.trim())} placeholder="1"
        suffix={<>
          <span className="input__unit">{value.trim() === '1' || value.trim() === '' ? 'time' : 'times'}</span>
          {most > 1 && <button type="button" className="btn btn--ghost btn--sm" onClick={() => onChange(String(most))}>Max</button>}
        </>}
      />
    </Field>
  );
}

/** The rate the review plans at until it is changed there: Settings' speed, over the node's estimates. */
function usePlanRate(): number | null {
  const status = useStatus().data;
  const settings = useSettings().data;
  if (!status || !settings) return null;
  return feeRateOf({ preset: settings.fees.preset, custom: String(settings.fees.customRate ?? '') }, status.fees);
}

/** About what a repeat costs, before the review gives it exactly: the postage, and the fees at the review's rate. */
const costWords = (cost: MintsCost | null, rate: number | null): string =>
  cost && rate
    ? `About ${formatLtcAbout(cost.total)} LTC: ${cost.postage.toLocaleString('en-US')} litoshis of postage and about ${cost.fee.toLocaleString('en-US')} in fees at ${formatFeeRate(rate)}. The review gives it exactly.`
    : 'The review gives what it costs exactly.';

const RealMoney = ({ network }: { network: Network | undefined }) =>
  network === 'mainnet' ? <Callout tone="danger" title="Real money">Tokens sent can't be taken back. Check the address with the person you send to.</Callout> : null;

const SHOW_RUNES: boolean = true;

export function TokenWallet() {
  const wallet = useWallet();
  const route = useRoute();
  const requested = route.query.get('tab') as Tab | null;
  const tab: Tab = SHOW_RUNES ? (requested === 'ltc20' ? 'ltc20' : 'runes') : 'ltc20';
  if (wallet.data === null) {
    return (
      <NoWallet
        title="Tokens"
        what={SHOW_RUNES ? 'Your wallet holds your runes and LTC-20 tokens, with your names, sites and coins.' : 'Your wallet holds your LTC-20 tokens, with your names, sites and coins.'}
      />
    );
  }
  return (
    <Page
      fill
      title="Tokens"
      description={
        SHOW_RUNES
          ? 'Runes and LTC-20 at this wallet. Every send, mint and deploy opens the review first: nothing is signed until you confirm it there.'
          : 'LTC-20 tokens at this wallet. Every send, mint and deploy opens the review first: nothing is signed until you confirm it there.'
      }
    >
      <Tabs<Tab>
        label="Tokens"
        value={tab}
        onChange={(t) => setQuery({ tab: t === 'runes' ? null : t, rune: null, tick: null, do: null })}
        className="wallet-tabs"
        items={SHOW_RUNES ? [{ value: 'runes', label: 'Runes' }, { value: 'ltc20', label: 'LTC-20' }] : [{ value: 'ltc20', label: 'LTC-20' }]}
      >
        {SHOW_RUNES && <TabPanel value="runes" className="tab-scroll"><Runes /></TabPanel>}
        <TabPanel value="ltc20" className="tab-scroll"><Ltc20 /></TabPanel>
      </Tabs>
    </Page>
  );
}

// ---------------------------------------------------------------- runes

function Runes() {
  const tokens = useTokens();
  const route = useRoute();
  const held = useMemo(() => tokens.data?.runes ?? [], [tokens.data]);
  const [sending, setSending] = useState<string>(route.query.get('rune') && route.query.get('do') !== 'mint' ? route.query.get('rune')! : '');
  return (
    <div className="wallet-boxes wallet-boxes--two tokens">
      <div className="tokens__col">
        <Panel title="Your runes" icon={<ActionIcon name="wallet" />}>
          {tokens.isPending ? <SkeletonLines lines={2} /> : tokens.data?.runes === null ? (
            <p className="hint">This network's ord doesn't index runes, so what the wallet holds can't be shown or sent.</p>
          ) : held.length === 0 ? (
            <p className="hint">No runes at this wallet's addresses yet. Mint one, or give someone your inscription address.</p>
          ) : (
            <ul className="token-list">
              {held.map((t) => (
                <li key={t.name}>
                  <span className="token-list__name">{t.symbol && <span className="token-list__symbol">{t.symbol}</span>}{t.name}</span>
                  <span className="token-list__amount tabular">{groupDecimal(t.amount)}</span>
                  <Button size="sm" action="send" onClick={() => setSending(t.name)}>Send</Button>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">Coins that carry runes are kept out of every payment, so a send of LTC never spends them.</p>
          {/* runes waiting in a sale box aren't counted above: they are still for sale, and can't be sent */}
          <SaleBoxes runes />
        </Panel>
        <RuneMint />
      </div>
      <div className="tokens__col">
        <RuneSend held={held} rune={sending} onRune={setSending} />
        <RuneEtch />
      </div>
    </div>
  );
}

/** One recipient of a rune send, as typed. */
interface Recipient { to: string; amount: string }

const NOBODY: Recipient = { to: '', amount: '' };

function RuneSend({ held, rune, onRune }: { held: TokenHeld[]; rune: string; onRune: (r: string) => void }) {
  const backend = useBackend();
  const review = useReview();
  const status = useStatus().data;
  const network = status?.network ?? 'mainnet';
  // one recipient, or several in one transaction (an output each), as ord's `wallet split` sends them
  const [rows, setRows] = useState<Recipient[]>([NOBODY]);
  const chosen = held.find((t) => t.name === rune) ?? null;
  // the rune's id and divisibility, for the runestone and the amount's decimals: ord's, looked up once one is picked
  const info = useQuery({ queryKey: ['rune', chosen?.name], queryFn: () => backend.runeInfo({ rune: chosen!.name }), enabled: !!chosen, staleTime: 60_000 });
  const decimals = info.data?.divisibility ?? 38;
  const sum = (list: Recipient[]) => list.reduce((n, r) => (isDecimal(r.amount) ? addDecimal(n, r.amount) : n), '0');
  const total = sum(rows);
  // what is left for one of them: what is held, less the others
  const left = (i: number) => (chosen ? subDecimal(chosen.amount, sum(rows.filter((_, j) => j !== i))) : null);
  const problems = rows.map((r, i) => (chosen ? amountProblem(r.amount, decimals, left(i)) : null));
  const several = rows.length > 1;
  // the runestone as ord writes it, an edict each (an amount not typed yet counted at its least): past 83 bytes a node
  // won't relay it, and ni-core refuses the send
  const units = rows.map((r) => (info.data ? runeUnits(r.amount, info.data.divisibility) ?? 1n : 1n));
  const stone = info.data ? sendRunestoneBytes(info.data.id, units) : null;
  const over = stone !== null && stone > MAX_RUNESTONE;
  const room = info.data ? recipientsLeft(info.data.id, units) : null;
  const ready = !!chosen && !over && rows.every((r, i) => r.amount !== '' && !problems[i] && isAddress(r.to.trim(), network));
  const set = (i: number, patch: Partial<Recipient>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  useEffect(() => { if (!rune && held.length === 1) onRune(held[0]!.name); }, [rune, held, onRune]);
  const go = () => {
    if (!ready || !chosen) return;
    const sent = rows.map((r) => ({ to: r.to.trim(), amount: r.amount }));
    review({
      make: (feeRate) => (several
        ? backend.planRuneSendBatch({ rune: chosen.name, recipients: sent, ...(feeRate ? { feeRate } : {}) })
        : backend.planRuneSend({ rune: chosen.name, amount: sent[0]!.amount, to: sent[0]!.to, ...(feeRate ? { feeRate } : {}) })),
      verb: 'Send Runes',
      onConfirmed: () => setRows([NOBODY]),
    });
  };
  return (
    <Panel title="Send runes" icon={<ActionIcon name="send" />}>
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <RealMoney network={status?.network} />
        <Field label="Rune">
          <Select
            aria-label="Rune"
            value={chosen?.name ?? ''}
            onChange={(e) => { onRune(e.target.value); setRows(rows.map((r) => ({ ...r, amount: '' }))); }}
            options={held.length ? [{ value: '', label: 'Pick a rune' }, ...held.map((t) => ({ value: t.name, label: `${t.symbol ? `${t.symbol} ` : ''}${t.name}, ${groupDecimal(t.amount)}` }))] : [{ value: '', label: 'No runes to send' }]}
          />
        </Field>
        {several ? rows.map((r, i) => (
          <div key={i} className="token-recipient">
            <ToField label={`Recipient ${i + 1}`} network={network} recipient={{ to: r.to, setTo: (to) => set(i, { to }), error: addressProblem(r.to, network) }} />
            <AmountField value={r.amount} onChange={(amount) => set(i, { amount })} problem={problems[i] ?? null} max={left(i)} unit={chosen?.symbol ?? undefined} />
            <IconButton size="sm" label={`Remove recipient ${i + 1}`} icon={<ActionIcon name="delete" />} onClick={() => setRows(rows.filter((_, j) => j !== i))} />
          </div>
        )) : (
          <>
            <AmountField
              value={rows[0]!.amount} onChange={(amount) => set(0, { amount })} problem={problems[0] ?? null} max={chosen?.amount} unit={chosen?.symbol ?? undefined}
              hint={chosen ? `${groupDecimal(chosen.amount)} held${info.data ? `, ${info.data.divisibility} decimals` : ''}` : undefined}
            />
            <ToField network={network} recipient={{ to: rows[0]!.to, setTo: (to) => set(0, { to }), error: addressProblem(rows[0]!.to, network) }} />
          </>
        )}
        {several && chosen && (
          <p className="hint tabular">
            {plural(rows.length, 'recipient')}, {groupDecimal(total)} {chosen.name} in all, of {groupDecimal(chosen.amount)} held. One transaction, as ord
            splits runes: each recipient gets an output of its own, with its postage.
            {stone !== null && !over && <> Its runestone takes {stone} of the {MAX_RUNESTONE} bytes a node relays{room !== null && room <= 3 ? `: room for ${plural(room, 'more recipient')}.` : '.'}</>}
          </p>
        )}
        {over && (
          <Callout tone="warn" title="Too many recipients for one transaction">
            Its runestone would be {stone} bytes, more than the {MAX_RUNESTONE} a node relays. Send to fewer at once, and to the rest in another send.
          </Callout>
        )}
        <div className="inline-actions">
          <Button type="submit" variant="primary" action="send" disabled={!ready}>Review…</Button>
          <Button disabled={!chosen || room === 0} title={room === 0 ? 'The runestone has no room for another recipient' : undefined} onClick={() => setRows([...rows, NOBODY])}>Add Recipient</Button>
          <span className="hint">
            One rune per send, as ord sends them{several ? '' : ', to one recipient or several at once'}. The rest of it, and any other runes on the same outputs, come back
            to your inscription address.
          </span>
        </div>
      </form>
    </Panel>
  );
}

function RuneMint() {
  const backend = useBackend();
  const review = useReview();
  const route = useRoute();
  const asked = route.query.get('do') === 'mint' ? route.query.get('rune') ?? '' : '';
  const [text, setText] = useState(asked);
  const [looked, setLooked] = useState(asked);
  const info = useQuery({ queryKey: ['rune', looked], queryFn: () => backend.runeInfo({ rune: looked }), enabled: looked !== '', retry: false, staleTime: 15_000 });
  const r = info.data;
  const mints = r?.mints !== null && r?.cap !== null && r ? { done: Number(r.mints), of: Number(r.cap) } : null;
  // UniSat's repeat mint: a transaction each, never more than are left of the cap
  const [times, setTimes] = useState('1');
  const left = mints ? Math.max(0, mints.of - mints.done) : null;
  const most = Math.min(MOST_RUNE_MINTS, left ?? MOST_RUNE_MINTS);
  const n = repeatOf(times, most);
  const timesProblem = r?.mintable ? repeatProblem(times, most, left !== null && left < MOST_RUNE_MINTS ? `${plural(left, 'mint')} ${left === 1 ? 'is' : 'are'} left of its cap` : undefined) : null;
  const rate = usePlanRate();
  const go = () => {
    if (!r?.mintable || n === null) return;
    review({ make: (feeRate) => backend.planRuneMint({ rune: r.id, ...(n > 1 ? { repeat: n } : {}), ...(feeRate ? { feeRate } : {}) }), verb: 'Mint' });
  };
  return (
    <Panel title="Mint a rune" icon={<ActionIcon name="inscribe" />}>
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); setLooked(text.trim()); }}>
        <Field label="Rune" hint="Its name (spacers optional) or its id, like 840000:3.">
          <div className="endpoint-row">
            <TextInput mono value={text} onChange={(e) => setText(e.target.value)} placeholder="UNCOMMON•GOODS" spellCheck={false} autoCapitalize="characters" />
            <Button type="submit" disabled={!text.trim()} loading={info.isFetching}>Look Up</Button>
          </div>
        </Field>
      </form>
      {info.isError && <Callout tone="warn" title="Not found">{BackendError.from(info.error).message}</Callout>}
      {r && (
        <div className="form-stack token-card">
          <div className="token-card__head">
            <b>{r.symbol && <span className="token-list__symbol">{r.symbol}</span>}{r.name}</b>
            <Badge tone={r.mintable ? 'final' : 'outline'}>{r.mintable ? 'Open to mint' : 'Mint closed'}</Badge>
          </div>
          <dl className="token-card__facts">
            <div><dt>Id</dt><dd className="mono">{r.id}</dd></div>
            <div><dt>One mint gives</dt><dd className="tabular">{r.perMint ? `${groupDecimal(r.perMint)} ${r.name}` : 'Not said'}</dd></div>
            <div><dt>Decimals</dt><dd>{r.divisibility}</dd></div>
            {mints && <div><dt>Mints</dt><dd className="tabular">{mints.done.toLocaleString('en-US')} of {mints.of.toLocaleString('en-US')}</dd></div>}
          </dl>
          {mints && mints.of > 0 && <Meter value={Math.min(mints.done, mints.of)} max={mints.of} label={`${r.name} minted`} />}
          {r.mintable && (
            <RepeatField
              value={times} onChange={setTimes} most={most} problem={timesProblem}
              hint={`Mint it several times, a transaction each, up to ${most.toLocaleString('en-US')}.`}
            />
          )}
          {r.mintable && n !== null && n > 1 && (
            <p className="hint tabular">
              {n} mints{r.perMint ? `, ${groupDecimal(mulDecimal(r.perMint, String(n)))} ${r.name} in all` : ''}. {n} transactions, each paid from the
              change of the one before{n > AT_ONCE ? `: ${AT_ONCE} go out at once and the rest a block later, and none once its cap is reached` : ''}.{' '}
              {costWords(runeMintsCost(n, rate ?? 0), rate)}
            </p>
          )}
          <div className="inline-actions">
            <Button variant="primary" action="inscribe" disabled={!r.mintable || n === null} onClick={go}>Review…</Button>
            <span className="hint">{r.mintable ? `One mint per transaction. What it mints comes to your inscription address, with the ${POSTAGE.toLocaleString('en-US')} litoshis of postage that stay with it.` : "Its terms are over, its cap is reached, or it hasn't opened: ord says a mint wouldn't count."}</span>
          </div>
        </div>
      )}
    </Panel>
  );
}

/** A rune's name as ord reads it: capital letters A to Z, a spacer (• or .) between two where wanted. */
const RUNE_NAME = /^[A-Z](?:[•.]?[A-Z])*$/;

/** What is wrong with a rune's name as typed, in words; null when ord could read it (the core checks the rest). */
function runeNameProblem(text: string): string | null {
  const name = text.trim();
  if (!name) return null;
  if (!RUNE_NAME.test(name)) return 'Capital letters A to Z, with • between letters where you want a spacer.';
  if (name.replace(/[•.]/g, '').length > 28) return 'At most 28 letters.';
  return null;
}

/** One end of an open mint as typed: a block, or `+N` blocks after the etching (ord's offset), as the terminal takes it. */
type MintEnd = { height: number } | { offset: number };

function mintEnd(text: string): MintEnd | null {
  const typed = /^(\+?)(\d{1,15})$/.exec(text);
  if (!typed) return null;
  return typed[1] ? { offset: Number(typed[2]) } : { height: Number(typed[2]) };
}

/**
 * What is wrong with an end as typed: not a block or +N; a block the etching can't be in yet (the mint opens after
 * it); +0 to close it, which would close it as it is etched; or, both ends alike, an end that isn't after the start.
 */
function endProblem(text: string, earliest: number | null, start?: string): string | null {
  if (!text) return null;
  const end = mintEnd(text);
  if (!end) return 'A block, or +N blocks after the etching.';
  if ('height' in end && earliest !== null && end.height <= earliest) return `After block ${formatHeight(earliest)}, where the etching can land at the earliest.`;
  if (start === undefined) return null;
  if ('offset' in end && end.offset === 0) return 'At least +1: +0 closes it as it is etched.';
  const from = mintEnd(start);
  if (from && 'height' in from && 'height' in end && end.height <= from.height) return 'After the start.';
  if (from && 'offset' in from && 'offset' in end && end.offset <= from.offset) return 'After the start.';
  return null;
}

/** An end as the request takes it: startHeight or startOffset, endHeight or endOffset. */
const endField = (end: MintEnd | null, which: 'start' | 'end') =>
  !end ? {} : 'height' in end ? { [`${which}Height`]: end.height } : { [`${which}Offset`]: end.offset };

interface EtchFile { name: string; contentType: string; base64: string; bytes: number }

function RuneEtch() {
  const backend = useBackend();
  const review = useReview();
  const status = useStatus().data;
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [symbol, setSymbol] = useState('');
  const [dec, setDec] = useState('0');
  const [premine, setPremine] = useState('');
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [cap, setCap] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [turbo, setTurbo] = useState(false);
  const [file, setFile] = useState<EtchFile | null>(null);
  const [parent, setParent] = useState('');
  // a parent from the wallet, as the Inscribe screen offers them: spent in the reveal and straight back
  const held = useInscriptions().data ?? [];
  const parents = held.filter((h) => h.role !== 'file');
  const decimals = Number(dec);
  const decProblem = /^\d{1,2}$/.test(dec) && decimals <= 38 ? null : '0 to 38.';
  const d = decProblem ? 38 : decimals;
  const nameProblem = runeNameProblem(name);
  const symbolProblem = symbol && Array.from(symbol).length !== 1 ? 'One character.' : null;
  const premineProblem = amountProblem(premine, d);
  const amountBad = open ? amountProblem(amount, d) : null;
  const capProblem = open && cap && (!/^\d+$/.test(cap) || /^0+$/.test(cap)) ? 'A whole number of mints, 1 or more.' : null;
  // ord's batch: the commit lands in the next block, the reveal goes once it is 5 deep and lands in the block after,
  // the commit's sixth; the mint opens after that
  const earliest = status ? status.height + 6 : null;
  const startProblem = open ? endProblem(start, earliest) : null;
  const untilProblem = open ? endProblem(end, earliest, start) : null;
  const mintable = open && amount && cap && !amountBad && !capProblem ? mulDecimal(amount, cap) : '0';
  const supply = addDecimal(premine && !premineProblem ? premine : '0', mintable);
  const mintOk = !open || (!!amount && !!cap && !amountBad && !capProblem && !startProblem && !untilProblem);
  const ready = !!name && !nameProblem && !symbolProblem && !decProblem && !premineProblem && mintOk && !isZeroDecimal(supply);
  const unit = symbol && !symbolProblem ? symbol : '¤';

  const pick = async (files: FileList | null) => {
    const f = files?.[0];
    if (!f) return;
    const data = new Uint8Array(await f.arrayBuffer());
    const type = contentTypeFor(f.name);
    setFile({ name: f.name, contentType: type === 'application/octet-stream' && f.type ? f.type : type, base64: base64(data), bytes: data.length });
  };
  const go = () => {
    if (!ready) return;
    review({
      make: (feeRate) => backend.planRuneEtch({
        rune: name.trim(), divisibility: decimals,
        ...(symbol ? { symbol } : {}),
        ...(premine && !isZeroDecimal(premine) ? { premine } : {}),
        ...(open ? { mint: { amount, cap, ...endField(mintEnd(start), 'start'), ...endField(mintEnd(end), 'end') } } : {}),
        ...(turbo ? { turbo } : {}),
        ...(file ? { file: { name: file.name, contentType: file.contentType, base64: file.base64 } } : {}),
        ...(parent ? { parents: [parent] } : {}),
        ...(feeRate ? { feeRate } : {}),
      }),
      verb: 'Etch',
      done: 'Etching committed',
      onConfirmed: () => {
        setName(''); setSymbol(''); setDec('0'); setPremine(''); setFile(null); setParent('');
        setOpen(false); setAmount(''); setCap(''); setStart(''); setEnd(''); setTurbo(false);
      },
    });
  };
  return (
    <Panel title="Etch a rune" icon={<ActionIcon name="inscribe" />}>
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <p className="hint">
          A new rune, etched as ord etches one: a commit now, then, once the commit is 5 blocks deep, the reveal that etches it. The name stays hidden until
          the reveal, so nobody can see it and etch it first. The app sends the reveal by itself while it is open; Activity shows the wait.
        </p>
        <Field label="Name" error={nameProblem ?? undefined} hint="Capital letters. Type . for a spacer (•). Short names open up over time: the review says if one is too short now.">
          <TextInput mono value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/\./g, '•').replace(/\s/g, ''))} placeholder="NOSHI•LITECOIN•RUNE" spellCheck={false} autoCapitalize="characters" />
        </Field>
        <div className="token-etch__row">
          <Field label="Symbol" error={symbolProblem ?? undefined} hint="One character, shown after amounts.">
            <TextInput value={symbol} onChange={(e) => setSymbol(e.target.value.trim())} placeholder="¤" maxLength={8} />
          </Field>
          <Field label="Decimals" error={decProblem ?? undefined} hint="0 to 38. Can't be changed after.">
            <TextInput mono inputMode="numeric" value={dec} onChange={(e) => setDec(e.target.value.trim())} />
          </Field>
        </div>
        <AmountField label="Premine" value={premine} onChange={setPremine} problem={premineProblem} unit={unit}
          hint="Optional: what you get at once, at your inscription address." />
        <CheckRow checked={open} onCheckedChange={setOpen} label="Anyone can mint it" hint="An open mint: a number of mints, each of a fixed amount, by whoever mints first." />
        {open && (
          <div className="form-stack token-step">
            <div className="token-etch__row">
              <AmountField label="Each mint gets" value={amount} onChange={setAmount} problem={amountBad} unit={unit} />
              <Field label="Mints" error={capProblem ?? undefined} hint="cap: how many there can be.">
                <TextInput mono inputMode="numeric" value={cap} onChange={(e) => setCap(e.target.value.trim())} placeholder="1000" />
              </Field>
            </div>
            <div className="token-etch__row">
              <Field label="From" error={startProblem ?? undefined} hint="Optional: a block, or +N blocks after the etching.">
                <TextInput mono value={start} onChange={(e) => setStart(e.target.value.replace(/\s/g, ''))} placeholder={earliest !== null ? String(earliest + 1) : ''} />
              </Field>
              <Field label="Until" error={untilProblem ?? undefined} hint="Optional: a block or +N, not included.">
                <TextInput mono value={end} onChange={(e) => setEnd(e.target.value.replace(/\s/g, ''))} placeholder="+1000" />
              </Field>
            </div>
          </div>
        )}
        <CheckRow checked={turbo} onCheckedChange={setTurbo} label="Turbo"
          hint="Opts the rune into future changes to the runes protocol, as ord's turbo does. They may make it costlier to check, or odd; leave it off unless you want them." />
        <Field label="File" hint="Optional: an inscription the etching rides on, a logo say. Without one, its name is inscribed as text.">
          <div className="endpoint-row">
            <input ref={input} type="file" className="sr-only" onChange={(e) => { void pick(e.target.files); e.target.value = ''; }} />
            <span className={file ? 'mono' : 'hint'}>{file ? `${file.name}, ${formatBytes(file.bytes)}` : 'No file'}</span>
            {file ? <Button size="sm" action="delete" onClick={() => setFile(null)}>Remove</Button>
              : <Button size="sm" action="folder" onClick={() => input.current?.click()}>Choose File…</Button>}
          </div>
        </Field>
        <Field label="Parent" hint="Optional: one of your inscriptions, so the etching's inscription is its child (a collection, as in ord's batch). It is spent in the reveal and comes straight back.">
          <Select
            aria-label="Parent"
            value={parent}
            onChange={(e) => setParent(e.target.value)}
            disabled={!parents.length}
            options={parents.length ? [{ value: '', label: 'None' }, ...parents.map((p) => ({ value: p.id, label: inscriptionName(p, held).name }))] : [{ value: '', label: 'No inscriptions in this wallet' }]}
          />
        </Field>
        <dl className="token-card token-card__facts">
          <div><dt>Supply, at most</dt><dd className="tabular">{isZeroDecimal(supply) ? 'None yet: a premine, an open mint, or both' : `${groupDecimal(supply)} ${unit}`}</dd></div>
          <div><dt>Etched in</dt><dd className="tabular">{earliest !== null ? `Block ${formatHeight(earliest)} at the earliest, its reveal sent at ${formatHeight(earliest - 1)}` : '6 blocks from now'}</dd></div>
        </dl>
        <div className="inline-actions">
          <Button type="submit" variant="primary" action="inscribe" disabled={!ready}>Review…</Button>
          <span className="hint">Its name, symbol, decimals and terms are written once, in the etching, and can't be changed after it.</span>
        </div>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------- LTC-20

const STATE_WORDS: Record<Ltc20Waiting['state'], string> = {
  ready: 'Ready to send',
  inscribing: 'Waiting for its block',
  unchecked: 'Not checked',
  uncounted: 'Not counted',
};

function Ltc20() {
  const wallet = useLtc20Wallet();
  const route = useRoute();
  const w = wallet.data;
  const [tick, setTick] = useState(route.query.get('do') !== 'mint' ? route.query.get('tick') ?? '' : '');
  if (wallet.isError) return <div className="tab-pad"><Callout tone="warn" title="LTC-20 can't be read now">{BackendError.from(wallet.error).message}</Callout></div>;
  if (!w) return <div className="tab-pad"><SkeletonLines lines={4} /></div>;
  return (
    <div className="wallet-boxes wallet-boxes--two tokens">
      {!w.counted && (
        <Callout tone="warn" title="This network's mirror doesn't count LTC-20 yet">
          LTC-20 has no rules on the chain: an index counts it. Without one nothing can be checked before it is inscribed, so nothing is planned here until the mirror counts it.
        </Callout>
      )}
      <div className="tokens__col">
        <Panel title="At your inscription address" icon={<ActionIcon name="wallet" />}>
          <div className="form-stack">
            <div className="address-box">
              <span className="mono address-box__text">{w.address}</span>
              <CopyButton value={w.address} label="Copy inscription address" className="address-box__copy" />
            </div>
            {w.balances.length === 0 ? <p className="hint">No LTC-20 here yet. Mint a token, or give someone this address.</p> : (
              <table className="lv token-table">
                <thead><tr><th scope="col">Token</th><th scope="col" className="is-num">Available</th><th scope="col" className="is-num">In transfers</th><th scope="col" aria-label="Action" /></tr></thead>
                <tbody>
                  {w.balances.map((b) => (
                    <tr key={b.tick}>
                      <td className="mono">{b.tick}</td>
                      <td className="is-num tabular">{groupDecimal(b.available)}</td>
                      <td className="is-num tabular is-muted">{isZeroDecimal(b.transferable) ? '' : groupDecimal(b.transferable)}</td>
                      <td className="is-num"><Button size="sm" action="transfer" disabled={isZeroDecimal(b.available)} onClick={() => setTick(b.tick)}>Transfer</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="hint">An LTC-20 message speaks for the address it is inscribed at, so every message here is inscribed at this one. Only what is available can go into a transfer.</p>
          </div>
        </Panel>
        <Ltc20Mint disabled={!w.counted} />
        <Ltc20Deploy disabled={!w.counted} />
      </div>
      <div className="tokens__col"><Ltc20Transfer wallet={w} tick={tick} onTick={setTick} /></div>
    </div>
  );
}

const sumDecimals = (list: string[]) => list.reduce((n, a) => (isDecimal(a) ? addDecimal(n, a) : n), '0');

function Ltc20Transfer({ wallet, tick, onTick }: { wallet: NonNullable<ReturnType<typeof useLtc20Wallet>['data']>; tick: string; onTick: (t: string) => void }) {
  const backend = useBackend();
  const review = useReview();
  const status = useStatus().data;
  const network = status?.network ?? 'mainnet';
  const recipient = useRecipient(network);
  // one amount, or several inscribed at once (a transfer each), as UniSat's "inscribe transfer" does
  const [amounts, setAmounts] = useState<string[]>(['']);
  const [sending, setSending] = useState('');
  const balance = wallet.balances.find((b) => b.tick === tick) ?? null;
  const token = useQuery({ queryKey: ['ltc20', 'token', tick], queryFn: () => backend.ltc20Token({ tick }), enabled: !!balance, staleTime: 60_000 });
  const total = sumDecimals(amounts);
  // what is left for one of them: what is available, less the others
  const left = (i: number) => (balance ? subDecimal(balance.available, sumDecimals(amounts.filter((_, j) => j !== i))) : null);
  const problems = amounts.map((a, i) => (balance ? amountProblem(a, token.data?.dec ?? 18, left(i)) : null));
  const several = amounts.length > 1;
  const canInscribe = wallet.counted && !!balance && amounts.every((a) => a !== '') && problems.every((p) => !p);
  const setAmount = (i: number, v: string) => setAmounts(amounts.map((a, j) => (j === i ? v : a)));
  // only a transfer the index counts is sent, as UniSat and Xverse send a BRC-20 transfer: one it didn't count moves
  // nothing but the inscription
  const sendable = wallet.transfers.filter((t) => t.state === 'ready');
  const selectedSending = sending || (sendable.length === 1 ? sendable[0]!.inscription : '');
  const picked = wallet.transfers.find((t) => t.inscription === selectedSending) ?? null;
  const canSend = picked?.state === 'ready' && recipient.ok;
  const inscribe = () => {
    if (!canInscribe || !balance) return;
    review(several
      ? {
        make: (feeRate) => backend.planLtc20TransferBatch({ tick: balance.tick, amounts, ...(feeRate ? { feeRate } : {}) }),
        verb: 'Inscribe Transfers',
        done: 'Transfers inscribed',
        onConfirmed: () => setAmounts(['']),
      }
      : {
        make: (feeRate) => backend.planLtc20({ op: 'transfer', tick: balance.tick, amt: amounts[0]!, ...(feeRate ? { feeRate } : {}) }),
        verb: 'Inscribe Transfer',
        done: 'Transfer inscribed',
        onConfirmed: () => setAmounts(['']),
      });
  };
  const send = () => {
    if (!canSend || !picked) return;
    review({
      make: (feeRate) => backend.planLtc20Send({ inscription: picked.inscription, to: recipient.to.trim(), ...(feeRate ? { feeRate } : {}) }),
      verb: 'Send Transfer',
      done: 'Transfer sent',
      onConfirmed: () => {
        setSending('');
        recipient.setTo('');
      },
    });
  };
  return (
    <Panel title="Transfer" icon={<ActionIcon name="transfer" />}>
      <div className="form-stack">
        <RealMoney network={status?.network} />
        <p className="hint">Two steps, as every LTC-20 wallet does it. First inscribe the transfer: it sets the amount aside at your inscription address. Once it is in a block, send that inscription: whoever gets it gets the amount.</p>
        <form className="form-stack token-step" onSubmit={(e) => { e.preventDefault(); inscribe(); }}>
          <h3 className="token-step__title"><span className="token-step__n">1</span>Inscribe the transfer</h3>
          <Field label="Token">
            <Select
              aria-label="Token to transfer"
              value={balance?.tick ?? ''}
              onChange={(e) => { onTick(e.target.value); setAmounts(['']); }}
              options={wallet.balances.length ? [{ value: '', label: 'Pick a token' }, ...wallet.balances.map((b) => ({ value: b.tick, label: `${b.tick}, ${groupDecimal(b.available)} available` }))] : [{ value: '', label: 'Nothing to transfer' }]}
            />
          </Field>
          {amounts.map((a, i) => (
            <div key={i} className={several ? 'token-batch__row' : undefined}>
              <AmountField label={several ? `Transfer ${i + 1}` : 'Amount'} value={a} onChange={(v) => setAmount(i, v)} problem={problems[i] ?? null} max={left(i)} unit={balance?.tick}
                hint={!several && balance ? `${groupDecimal(balance.available)} available${token.data ? `, ${token.data.dec} decimals` : ''}` : undefined} />
              {several && <Button size="sm" action="delete" aria-label={`Remove transfer ${i + 1}`} onClick={() => setAmounts(amounts.filter((_, j) => j !== i))}>Remove</Button>}
            </div>
          ))}
          {several && balance && (
            <p className="hint tabular">
              {plural(amounts.length, 'transfer')}, {groupDecimal(total)} {balance.tick} in all, of {groupDecimal(balance.available)} available. One commit and one
              reveal, as ord batches them: each transfer on its own output, so each is sent on its own after.
            </p>
          )}
          <div className="inline-actions">
            <Button type="submit" variant="primary" action="inscribe" disabled={!canInscribe}>Review…</Button>
            <Button disabled={!balance || amounts.length >= 1000} onClick={() => setAmounts([...amounts, ''])}>Add Another</Button>
            {!several && <span className="hint">Several at once: one transfer each, all in one commit and reveal.</span>}
          </div>
        </form>
        <form className="form-stack token-step" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <h3 className="token-step__title"><span className="token-step__n">2</span>Send it</h3>
          {wallet.transfers.length === 0 ? <p className="hint">No transfer waiting. Inscribe one first.</p> : (
            <ul className="token-waiting" aria-label="Transfers not sent yet">
              {wallet.transfers.map((t) => {
                const can = t.state === 'ready';
                return (
                  <li key={t.inscription}>
                    <label className={can ? undefined : 'is-muted'}>
                      <input type="radio" name="transfer" value={t.inscription} disabled={!can} checked={sending === t.inscription} onChange={() => setSending(t.inscription)} />
                      <span className="tabular">{groupDecimal(t.amount)} {t.tick}</span>
                    </label>
                    <a className="mono is-muted" href={browseHref(t.inscription)} title={t.inscription}>{t.number !== null ? `#${t.number.toLocaleString('en-US')}` : `${t.inscription.slice(0, 8)}…`}</a>
                    <Badge tone={t.state === 'ready' ? 'final' : t.state === 'inscribing' ? 'pending' : 'outline'}>{STATE_WORDS[t.state]}</Badge>
                  </li>
                );
              })}
            </ul>
          )}
          {wallet.transfers.some((t) => t.state === 'unchecked') && <p className="hint">Not checked: this network's mirror can't say whether the index counted it, so it isn't sent from here until it can.</p>}
          {wallet.transfers.some((t) => t.state === 'uncounted') && <p className="hint">Not counted: the index didn't take it (the balance was short when it was inscribed), so sending it would move nothing.</p>}
          <ToField recipient={recipient} network={network} hint="The transfer inscription goes here, and with it the amount." />
          <div className="inline-actions">
            <Button type="submit" variant="primary" action="transfer" disabled={!canSend}>Review…</Button>
          </div>
        </form>
      </div>
    </Panel>
  );
}

/** A tick as the index reads it: 4 bytes, lowercased. */
const tickProblem = (tick: string): string | null =>
  !tick ? null : new TextEncoder().encode(tick.toLowerCase()).length !== 4 ? 'A tick is 4 bytes: 4 letters or digits.' : null;

/** The token behind a tick, looked up as it is typed (once it is 4 bytes). */
function useTick(text: string) {
  const backend = useBackend();
  const tick = text.trim().toLowerCase();
  const ok = tick !== '' && tickProblem(tick) === null;
  const token = useQuery({ queryKey: ['ltc20', 'token', tick], queryFn: () => backend.ltc20Token({ tick }), enabled: ok, retry: false, staleTime: 15_000 });
  return { tick, ok, problem: tickProblem(tick), token };
}

function Ltc20Mint({ disabled }: { disabled: boolean }) {
  const backend = useBackend();
  const review = useReview();
  const route = useRoute();
  const [text, setText] = useState(route.query.get('do') === 'mint' ? route.query.get('tick') ?? '' : '');
  const [typedAmount, setTypedAmount] = useState<{ forLimit: string | null; value: string } | null>(null);
  const { tick, ok, problem: badTick, token } = useTick(text);
  const t = token.data ?? null;
  const limit = t && !isZeroDecimal(t.lim) ? t.lim : null;
  const left = t ? (compareDecimal(t.minted, t.max) < 0 ? 'open' : 'done') : null;
  // a mint takes its limit when nothing else is typed, as UniSat fills it in
  const amount = typedAmount?.forLimit === limit ? typedAmount.value : (limit ?? '');
  const setAmount = (value: string) => setTypedAmount({ forLimit: limit, value });
  const problem = t ? amountProblem(amount, t.dec, limit) : null;
  // UniSat's repeat mint: one reveal, never a mint the index would credit nothing (the last may get less)
  const [times, setTimes] = useState('1');
  const supplyLeft = t ? subDecimal(t.max, t.minted) : '0';
  const most = t && amount !== '' && !problem ? ltc20MintsLeft(amount, supplyLeft, MOST_LTC20_MINTS) : MOST_LTC20_MINTS;
  const n = repeatOf(times, most);
  const timesProblem = t && left === 'open' ? repeatProblem(times, most, most < MOST_LTC20_MINTS ? `${groupDecimal(supplyLeft)} is left to mint` : undefined) : null;
  const all = n !== null && amount !== '' && !problem ? mulDecimal(amount, String(n)) : null;
  const credited = all && compareDecimal(all, supplyLeft) > 0 ? supplyLeft : all;
  const rate = usePlanRate();
  const ready = !disabled && !!t && left === 'open' && amount !== '' && !problem && n !== null;
  const go = () => {
    if (!ready || !t || n === null) return;
    review({ make: (feeRate) => backend.planLtc20({ op: 'mint', tick: t.tick, amt: amount, ...(n > 1 ? { repeat: n } : {}), ...(feeRate ? { feeRate } : {}) }), verb: 'Mint', done: n > 1 ? 'Mints inscribed' : 'Mint inscribed' });
  };
  // the meter's share only: the amounts themselves are never read through a float
  const share = t ? Math.min(100, (Number(t.minted) / Number(t.max)) * 100 || 0) : 0;
  return (
    <Panel title="Mint LTC-20" icon={<ActionIcon name="inscribe" />}>
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <Field label="Tick" error={badTick ?? undefined} hint="The token's 4 letters or digits.">
          <TextInput mono value={text} onChange={(e) => setText(e.target.value)} placeholder="lite" maxLength={8} spellCheck={false} autoCapitalize="none" />
        </Field>
        {ok && token.isError && <Callout tone="warn" title="Can't look it up">{BackendError.from(token.error).message}</Callout>}
        {ok && token.data === null && <p className="hint">Nobody has deployed {tick}. Deploy it below, and it is yours to set the rules of.</p>}
        {t && (
          <div className="token-card form-stack">
            <div className="token-card__head">
              <a className="mono" href={browseHref(t.id)} title="Open its deploy">{t.tick}</a>
              <Badge tone={left === 'open' ? 'final' : 'outline'}>{left === 'open' ? 'Minting' : 'All minted'}</Badge>
            </div>
            <dl className="token-card__facts">
              <div><dt>Minted</dt><dd className="tabular">{groupDecimal(t.minted)} of {groupDecimal(t.max)}</dd></div>
              <div><dt>One mint takes</dt><dd className="tabular">{limit ? `up to ${groupDecimal(limit)}` : 'any amount'}</dd></div>
              <div><dt>Decimals</dt><dd>{t.dec}</dd></div>
              <div><dt>Holders</dt><dd className="tabular">{t.holders.toLocaleString('en-US')}</dd></div>
            </dl>
            <Meter value={share} max={100} label={`${t.tick} minted`} />
            <AmountField value={amount} onChange={setAmount} problem={problem} max={limit} unit={t.tick} />
            {left === 'open' && (
              <RepeatField
                value={times} onChange={setTimes} most={most} problem={timesProblem}
                hint={`The same mint several times at once, in one reveal, up to ${most.toLocaleString('en-US')}.`}
              />
            )}
            {left === 'open' && n !== null && n > 1 && credited && (
              <p className="hint tabular">
                {n} mints of {groupDecimal(amount)}, {groupDecimal(credited)} {t.tick} in all{compareDecimal(credited, all ?? '0') < 0 ? ': the last gets what is left' : ''}. One
                commit and one reveal, each mint on its own output.{' '}
                {costWords(ltc20MintsCost(n, rate ?? 0), rate)}
              </p>
            )}
          </div>
        )}
        <div className="inline-actions">
          <Button type="submit" variant="primary" action="inscribe" disabled={!ready}>Review…</Button>
          <span className="hint">A mint counts once it is in a block, while the supply lasts: two mints of the last of it can't both count.</span>
        </div>
      </form>
    </Panel>
  );
}

function Ltc20Deploy({ disabled }: { disabled: boolean }) {
  const backend = useBackend();
  const review = useReview();
  const [text, setText] = useState('');
  const [max, setMax] = useState('');
  const [lim, setLim] = useState('');
  const [dec, setDec] = useState('18');
  const { tick, ok, problem: badTick, token } = useTick(text);
  const decimals = Number(dec);
  const decProblem = /^\d{1,2}$/.test(dec) && decimals <= 18 ? null : '0 to 18.';
  const maxProblem = amountProblem(max, decProblem ? 18 : decimals);
  const limProblem = lim ? amountProblem(lim, decProblem ? 18 : decimals, max || null) : null;
  const taken = ok && !!token.data;
  const ready = !disabled && ok && token.data === null && max !== '' && !maxProblem && !limProblem && !decProblem;
  const go = () => {
    if (!ready) return;
    review({
      make: (feeRate) => backend.planLtc20({ op: 'deploy', tick, max, ...(lim ? { lim } : {}), dec: decimals, ...(feeRate ? { feeRate } : {}) }),
      verb: 'Deploy',
      done: 'Deploy inscribed',
    });
  };
  return (
    <Panel title="Deploy LTC-20" icon={<ActionIcon name="inscribe" />}>
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <Field label="Tick" error={badTick ?? (taken ? `${tick} is deployed already: the first deploy of a tick is the only one.` : undefined)}
          hint={ok && token.data === null ? `${tick} is free.` : '4 letters or digits, kept lowercase.'}>
          <TextInput mono value={text} onChange={(e) => setText(e.target.value)} placeholder="nosh" maxLength={8} spellCheck={false} autoCapitalize="none" />
        </Field>
        <AmountField label="Most there can ever be" value={max} onChange={setMax} problem={maxProblem} hint="max: the supply, all mints together." />
        <AmountField label="Most one mint takes" value={lim} onChange={setLim} problem={limProblem} hint="lim: optional. Empty lets a mint take any amount." />
        <Field label="Decimals" error={decProblem ?? undefined} hint="dec: 18 unless you say otherwise.">
          <TextInput mono inputMode="numeric" value={dec} onChange={(e) => setDec(e.target.value.trim())} />
        </Field>
        <div className="inline-actions">
          <Button type="submit" variant="primary" action="inscribe" disabled={!ready}>Review…</Button>
          <span className="hint">These rules are written once, in the deploy, and can't be changed after it.</span>
        </div>
      </form>
    </Panel>
  );
}
