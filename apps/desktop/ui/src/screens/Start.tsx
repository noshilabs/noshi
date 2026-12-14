// ni-desktop-ui — the setup assistant (#/start), as installers of the time looked: a window with a picture and the
// steps at the left, one step at a time at the right, Back and Continue at the bottom. Most people never see it: the
// window opens as the browser, and Make It Mine sets up a playground wallet quietly (app/setup.ts). It is for
// recovery words someone already has, and for a wallet off the playground, where the words are shown and checked first.
//
// The playground is used without asking ("Other networks…" for the rest). On the playground the words can wait (Back
// Up Later); mainnet needs them checked. Then a password, play coins on the playground by themselves, and one Open.

import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { BackendError, type Network, type NewPhrase, NETWORKS } from '../backend/types';
import { NETWORK_LABEL } from '../lib/allowance';
import { formatAmount } from '../lib/format';
import { badWordTokens, decryptVaultBackup } from '../lib/vault';
import { isWordCount, PASSWORD_MIN, quiz, splitWords } from '../lib/words';
import { useBackend } from '../app/backend';
import { useSettings, useStatus, useWallet } from '../app/data';
import { navigate, useRoute } from '../app/router';
import { cn } from '../ui/cn';
import { ActionIcon } from '../ui/icons/actions';
import { MarkIcon } from '../ui/icons/glyphs';
import { Button, Callout, CheckRow, Field, OptionList, Textarea, TextInput } from '../ui/primitives';
import { PasswordInput, SecretPhrase } from '../ui/secret';

type Step = 'how' | 'words' | 'check' | 'import' | 'password' | 'done';

const ABOUT: Record<Network, string> = {
  playground: 'Free play coins on a real chain, nothing at stake. Start here.',
  regtest: 'A chain on your own computer, for development.',
  testnet: "Litecoin's public test network.",
  mainnet: 'Litecoin itself. Real money.',
  custom: 'Your own servers, set in Preferences.',
};

const STEP_NAMES: Record<Step, string> = {
  how: 'Welcome', words: 'Recovery words', check: 'Check your copy', import: 'Recovery words', password: 'Password', done: 'Ready',
};

export function Start() {
  const backend = useBackend();
  const qc = useQueryClient();
  const status = useStatus().data;
  const settings = useSettings().data;
  const existing = useWallet().data;
  const route = useRoute();
  const forName = route.query.get('name');
  const [step, setStep] = useState<Step>('how');
  const [mode, setMode] = useState<'create' | 'import'>(route.query.get('mode') === 'import' ? 'import' : 'create');
  const [network, setNetwork] = useState<Network>(settings?.network ?? status?.network ?? 'mainnet');
  const [others, setOthers] = useState(false);
  const [phrase, setPhrase] = useState<NewPhrase | null>(null);
  const [wrote, setWrote] = useState(false);
  const [later, setLater] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [imported, setImported] = useState('');
  const [account, setAccount] = useState('');
  const [vaultRaw, setVaultRaw] = useState<{ name: string; content: string } | null>(null);
  const [vaultPass, setVaultPass] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const vaultFileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coins, setCoins] = useState<number | null>(null);
  const questions = useMemo(() => (phrase ? quiz(phrase.words) : []), [phrase]);
  const checked = questions.every((q) => answers[q.index] === phrase?.words[q.index]);
  const wrong = questions.some((q) => answers[q.index] && answers[q.index] !== phrase?.words[q.index]);
  const words = splitWords(imported);
  const badTokens = useMemo(() => badWordTokens(words), [words]);
  const accountOk = account.trim() === '' || /^\d{1,9}$/.test(account.trim());
  const play = network === 'playground';

  // the network the app is on, once it is known
  useEffect(() => {
    if (step === 'how' && settings?.network) {
      setNetwork(settings.network);
    }
    // oxlint-disable-next-line react/exhaustive-deps
  }, [settings?.network]);

  const order: Step[] = mode === 'create' ? ['how', 'words', 'check', 'password', 'done'] : ['how', 'import', 'password', 'done'];
  const at = order.indexOf(step);
  const back = () => {
    setError(null);
    if (step === 'password' && later) {
      setLater(false);
      return setStep('words');
    }
    setStep(order[Math.max(0, at - 1)]!);
  };

  const begin = async () => {
    setError(null);
    if (mode === 'import') return setStep('import');
    setBusy(true);
    try {
      if (!phrase) setPhrase(await backend.newPhrase());
      setStep('words');
    } catch (e) {
      setError(BackendError.from(e).message);
    } finally {
      setBusy(false);
    }
  };

  const finish = async () => {
    if (password.length < PASSWORD_MIN || password !== again) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'import') {
        await backend.importWallet({ phrase: words.join(' '), network, passphrase: password, ...(account.trim() ? { account: Number(account) } : {}) });
      } else if (later) {
        // the words wait: a playground wallet made the name-first way, with the password set at once
        await backend.createWallet({ draftId: phrase!.draftId, network: 'playground', quiet: true });
        await backend.setPassphrase({ passphrase: password });
      } else {
        await backend.createWallet({ draftId: phrase!.draftId, network, passphrase: password });
      }
      if (mode === 'create' && play) {
        // play coins, without being asked
        try {
          setCoins((await backend.faucet()).amount);
        } catch {
          setCoins(null);
        }
      }
      setStep('done');
    } catch (e) {
      setError(BackendError.from(e).message);
    } finally {
      setBusy(false);
    }
  };

  const open = () => {
    void qc.invalidateQueries();
    if (forName) navigate('/names/claim', { name: forName });
    else navigate('/');
  };

  // what Continue does on each step, and whether it can
  const next: Record<Step, { label: string; ok: boolean; go: () => void }> = {
    how: { label: 'Continue', ok: true, go: () => void begin() },
    words: { label: 'Continue', ok: wrote, go: () => setStep('check') },
    check: { label: 'Continue', ok: checked, go: () => setStep('password') },
    import: { label: 'Continue', ok: isWordCount(words.length) && badTokens.length === 0 && accountOk, go: () => setStep('password') },
    password: {
      label: mode === 'create' ? 'Create Wallet' : 'Import Wallet',
      ok: password.length >= PASSWORD_MIN && password === again, go: () => void finish(),
    },
    done: { label: forName ? `Open, and Claim ${forName}` : 'Open', ok: true, go: open },
  };
  const n = next[step];

  if (existing && step === 'how') {
    return (
      <Shell steps={[]} at={-1} foot={<Button variant="primary" onClick={() => navigate('/')}>Open</Button>}>
        <h2 className="installer__h">You have a wallet already</h2>
        <p>{existing.label}, on {NETWORK_LABEL[existing.network]}. Its recovery words are the way back into it on another computer.</p>
      </Shell>
    );
  }

  return (
    <Shell
      steps={order.map((s) => STEP_NAMES[s])}
      at={at}
      foot={
        <>
          {at > 0 && step !== 'done' && <Button onClick={back} disabled={busy}>&lt; Back</Button>}
          {step === 'how' && <Button onClick={() => navigate('/')}>Cancel</Button>}
          <span className="spacer" />
          {step === 'words' && play && <Button disabled={busy} onClick={() => {
            setLater(true);
            setStep('password');
          }}>Back Up Later</Button>}
          <Button variant="primary" loading={busy} disabled={!n.ok} onClick={n.go}>{step === 'done' ? n.label : `${n.label}${step === 'password' ? '' : ' >'}`}</Button>
        </>
      }
    >
      {step === 'how' && (
        <>
          <h2 className="installer__h">Set up your wallet</h2>
          <p>
            A wallet holds your names, your sites and your coins. Its recovery words are its master key: with them, any
            copy of the app gets everything back.{forName ? ` Then you can claim ${forName}.` : ''}
          </p>
          <OptionList<'create' | 'import'>
            label="Wallet"
            value={mode}
            onChange={setMode}
            options={[
              {
                value: 'create', icon: <ActionIcon name="new" size={32} />, title: 'Make a new wallet',
                note: `New recovery words, shown once${play ? '; on the playground you can back them up later' : ' and checked'}.`,
              },
              { value: 'import', icon: <ActionIcon name="key" size={32} />, title: 'I have recovery words', note: '12 or 24 words from this app, the noshi command or another BIP39 wallet.' },
            ]}
          />
          <div className="installer__net">
            <p>
              On <b>{NETWORK_LABEL[network]}</b>.
              {!others && <>{' '}<button type="button" className="linklike" onClick={() => setOthers(true)}>Custom servers…</button></>}
            </p>
            {others && (
              <OptionList<Network>
                label="Network"
                value={network}
                onChange={setNetwork}
                options={NETWORKS.map((x) => ({ value: x, title: NETWORK_LABEL[x], note: ABOUT[x] }))}
              />
            )}
          </div>
          {error && <Callout tone="danger">{error}</Callout>}
        </>
      )}

      {step === 'words' && phrase && (
        <>
          <h2 className="installer__h">Write these {phrase.words.length} words down</h2>
          <p>In order, on paper. They are the master key to your wallet; this is the only time the app shows them unasked.</p>
          <SecretPhrase words={phrase.words} large />
          <Callout tone="warn">Anyone with these words has your coins and names. Never type them into a website or a chat, an agent's included.</Callout>
          <CheckRow checked={wrote} onCheckedChange={setWrote} label="I wrote them down, in order" />
          {play && <p className="hint">Back Up Later: play coins only, and the app reminds you. Mainnet waits until they are checked.</p>}
        </>
      )}

      {step === 'check' && phrase && (
        <>
          <h2 className="installer__h">Check your copy</h2>
          <p>Pick each word from what you wrote down.</p>
          <div className="quiz">
            {questions.map((q) => (
              <fieldset key={q.index} className="quiz__q">
                <legend>Word {q.index + 1}</legend>
                <div className="quiz__options">
                  {q.options.map((o) => (
                    <button
                      key={o}
                      type="button"
                      className={cn('quiz__option', answers[q.index] === o && (o === phrase.words[q.index] ? 'is-right' : 'is-wrong'))}
                      aria-pressed={answers[q.index] === o}
                      onClick={() => setAnswers({ ...answers, [q.index]: o })}
                    >
                      <span className="mono">{o}</span>
                    </button>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          {wrong && <p className="field__error">That word isn't the one at that place. Look at your copy again, or go back and rewrite it.</p>}
        </>
      )}

      {step === 'import' && (
        <>
          <h2 className="installer__h">Restore your wallet</h2>
          <p>Type or paste your 12 or 24 recovery words in order, or unlock an encrypted noshi backup file. Uses BIP-86 Taproot (m/86&apos;/2&apos;/N&apos;), matching the noshi extension.</p>
          <div className="vault-import">
            <input
              ref={vaultFileRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setVaultError(null);
                void f.text().then((content) => setVaultRaw({ name: f.name, content }));
              }}
            />
            <Button size="sm" action="key" onClick={() => vaultFileRef.current?.click()}>
              Load encrypted backup (.json)…
            </Button>
            {vaultRaw && (
              <div className="vault-import__box">
                <span className="hint">Unlock <b>{vaultRaw.name}</b>:</span>
                <div className="inline-actions">
                  <PasswordInput
                    value={vaultPass}
                    onChange={(e) => setVaultPass(e.target.value)}
                    placeholder="Backup password"
                    autoComplete="current-password"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!vaultPass}
                    onClick={() => {
                      setVaultError(null);
                      void decryptVaultBackup(vaultRaw.content, vaultPass).then(
                        (restored) => {
                          setImported(restored.words.join(' '));
                          setVaultRaw(null);
                          setVaultPass('');
                        },
                        (err: Error) => setVaultError(err.message),
                      );
                    }}
                  >
                    Unlock
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setVaultRaw(null); setVaultPass(''); setVaultError(null); }}>Cancel</Button>
                </div>
                {vaultError && <p className="field__error">{vaultError}</p>}
              </div>
            )}
          </div>
          <Field
            label="Recovery words"
            hint={`${words.length} word${words.length === 1 ? '' : 's'}${isWordCount(words.length) ? ' · valid length' : ' · 12 or 24 needed'}`}
            error={badTokens.length > 0 ? `Check word${badTokens.length === 1 ? '' : 's'} #${badTokens.slice(0, 4).join(', #')} (lowercase letters only).` : undefined}
          >
            <Textarea mono rows={4} value={imported} onChange={(e) => setImported(e.target.value)} autoFocus spellCheck={false} autoCapitalize="none" />
          </Field>
          <Field label="Account" hint="Leave it empty for account 0 (m/86'/2'/0'), unless these words used another account elsewhere." error={accountOk ? undefined : 'A whole number.'}>
            <TextInput mono inputMode="numeric" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="0" />
          </Field>
        </>
      )}

      {step === 'password' && (
        <form onSubmit={(e) => {
          e.preventDefault();
          void finish();
        }}>
          <h2 className="installer__h">Pick a password</h2>
          <p>It unlocks the wallet to spend, and shows the recovery words again. It stays on this computer, in its keychain.</p>
          <div className="form-stack installer__fields">
            <Field label="Password" hint={`At least ${PASSWORD_MIN} characters.`} error={password && password.length < PASSWORD_MIN ? `At least ${PASSWORD_MIN} characters.` : undefined}>
              <PasswordInput showStrength value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="new-password" />
            </Field>
            <Field label="Again" error={again && again !== password ? "The two don't match." : undefined}>
              <PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
            </Field>
            {error && <Callout tone="danger">{error}</Callout>}
          </div>
          <button type="submit" hidden aria-label="Save" />
        </form>
      )}

      {step === 'done' && (
        <>
          <h2 className="installer__h">Your wallet is ready</h2>
          <p>
            On {NETWORK_LABEL[network]}.{' '}
            {coins !== null ? `${formatAmount(coins)} in free play coins arrive with the next block, for a name and a homepage.`
              : play ? 'Play coins are free: Wallet, Add Coins.' : 'Send LTC to it from another wallet: Wallet, Receive.'}
          </p>
          <ul className="installer__done">
            <li><ActionIcon name={later ? 'key' : 'approve'} /> {mode === 'import' ? 'Your recovery words: yours already' : later ? 'Recovery words: back them up soon (a reminder will say so)' : 'Recovery words: checked'}</li>
            <li><ActionIcon name="lock" /> Password: set</li>
            {coins !== null && <li><ActionIcon name="receive" /> Play coins: on their way</li>}
          </ul>
        </>
      )}
    </Shell>
  );
}

/** The assistant's window: its title bar, the picture with the steps, the step, and the buttons. */
function Shell({ steps, at, foot, children }: { steps: string[]; at: number; foot: ReactNode; children: ReactNode }) {
  return (
    <div className="installer">
      <section className="installer__window" aria-labelledby="installer-title">
        <header className="installer__titlebar">
          <MarkIcon size={16} />
          <h1 id="installer-title" className="installer__title">The New Internet Setup</h1>
        </header>
        <div className="installer__body">
          <aside className="installer__art">
            <MarkIcon size={64} className="installer__mark" />
            <p className="installer__brand">The New Internet</p>
            <p className="installer__tag">Homepages that stay up.</p>
            {steps.length > 0 && (
              <ol className="installer__steps" aria-label="Steps">
                {steps.map((s, i) => (
                  <li key={`${s}${i}`} className={cn(i < at && 'is-done', i === at && 'is-current')} aria-current={i === at ? 'step' : undefined}>{s}</li>
                ))}
              </ol>
            )}
          </aside>
          <main className="installer__main">{children}</main>
        </div>
        <footer className="installer__foot">{foot}</footer>
      </section>
    </div>
  );
}
