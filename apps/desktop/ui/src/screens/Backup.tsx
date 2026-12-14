// ni-desktop-ui — Back Up Your Wallet, one dialog for what the name-first setup left for later: the recovery words
// (shown, then three of them checked) and a password. The playground reminds; mainnet waits for both. A wallet that
// has a password asks for it before the words show.

import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { BackendError } from '../backend/types';
import { PASSWORD_MIN, quiz } from '../lib/words';
import { useBackend } from '../app/backend';
import { qk, useWallet } from '../app/data';
import { backupNeeds } from '../app/setup';
import { cn } from '../ui/cn';
import { Dialog } from '../ui/dialog';
import { ActionIcon } from '../ui/icons/actions';
import { Button, Callout, CheckRow, Field } from '../ui/primitives';
import { PasswordInput, SecretPhrase } from '../ui/secret';
import { useToast } from '../ui/toast';

type Step = 'unlock' | 'words' | 'check' | 'password' | 'done';

export function BackupDialog({ onClose }: { onClose: () => void }) {
  const wallet = useWallet().data;
  const backend = useBackend();
  const qc = useQueryClient();
  const toast = useToast();
  const needs = backupNeeds(wallet);
  const [step, setStep] = useState<Step>(() => (!needs.words && needs.password ? 'password' : wallet?.hasPassphrase === false ? 'words' : 'unlock'));
  const [words, setWords] = useState<string[] | null>(null);
  const [wrote, setWrote] = useState(false);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const questions = words ? quiz(words) : [];
  const checked = !!words && questions.every((q) => answers[q.index] === words[q.index]);
  const wrong = !!words && questions.some((q) => answers[q.index] && answers[q.index] !== words[q.index]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(BackendError.from(e).message);
    } finally {
      setBusy(false);
    }
  };

  const reveal = (passphrase: string) => act(async () => {
    setWords(await backend.revealPhrase({ passphrase }));
    setStep('words');
  });
  // the words of a wallet with no password yet show at once; one with a password asks for it first
  const asked = useRef(false);
  useEffect(() => {
    if (step !== 'words' || asked.current || wallet?.hasPassphrase !== false) return;
    asked.current = true;
    void backend.revealPhrase({ passphrase: '' }).then(setWords, (e: unknown) => setError(BackendError.from(e).message));
  }, [step, wallet?.hasPassphrase, backend]);

  const confirmCheck = () => act(async () => {
    await backend.markBackedUp();
    void qc.invalidateQueries({ queryKey: qk.wallet });
    setStep(needs.password ? 'password' : 'done');
  });

  const savePassword = (e?: FormEvent) => {
    e?.preventDefault();
    if (password.length < PASSWORD_MIN || password !== again) return;
    void act(async () => {
      await backend.setPassphrase({ passphrase: password });
      void qc.invalidateQueries({ queryKey: qk.wallet });
      setStep('done');
    });
  };

  const finish = () => {
    toast({ title: 'Your wallet is backed up', body: 'Keep the paper somewhere safe: it is the master key to your names and sites.', tone: 'ok', icon: 'key' });
    onClose();
  };

  const lead: Record<Step, { title: string; text: string }> = {
    unlock: { title: 'Show your recovery words', text: 'Type your password, and the app shows the 12 words. Nobody else should be looking at your screen.' },
    words: { title: 'Write these 12 words down', text: 'In order, on paper. They are the master key to your coins, names and sites: with them, any copy of the app gets everything back.' },
    check: { title: 'Check your copy', text: 'Pick each word from what you wrote down.' },
    password: { title: 'Pick a password', text: 'It unlocks the wallet to spend, and shows these words again. It stays on this computer.' },
    done: { title: 'Your wallet is backed up', text: 'The words are your master key, and the password opens the wallet on this computer. Mainnet is open to you now.' },
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Back Up Your Wallet"
      titleIcon="key"
      icon={<ActionIcon name={step === 'password' ? 'lock' : 'key'} size={32} />}
      description={
        <>
          <h3>{lead[step].title}</h3>
          <p>{lead[step].text}</p>
        </>
      }
      footer={
        <>
          {step !== 'done' && <Button onClick={onClose} disabled={busy}>Later</Button>}
          {step === 'unlock' && <Button variant="primary" loading={busy} disabled={!current} onClick={() => void reveal(current)}>Show the Words</Button>}
          {step === 'words' && <Button variant="primary" disabled={!words || !wrote} onClick={() => setStep('check')}>Continue</Button>}
          {step === 'check' && <Button variant="primary" loading={busy} disabled={!checked} onClick={() => void confirmCheck()}>Check</Button>}
          {step === 'password' && <Button variant="primary" loading={busy} disabled={password.length < PASSWORD_MIN || password !== again} onClick={() => savePassword()}>Save Password</Button>}
          {step === 'done' && <Button variant="primary" onClick={finish}>Done</Button>}
        </>
      }
    >
      <div className="backup">
        {step === 'unlock' && (
          <form onSubmit={(e) => {
            e.preventDefault();
            if (current) void reveal(current);
          }}>
            <Field label="Password" error={error}>
              <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} data-autofocus="" autoComplete="current-password" />
            </Field>
          </form>
        )}
        {step === 'words' && (
          words ? (
            <>
              <SecretPhrase
                words={words}
                large
                allowExport={!!current}
                exportPassword={current || undefined}
                exportMeta={wallet ? { network: wallet.network, label: wallet.label } : undefined}
              />
              <Callout tone="warn">Anyone with these words has your coins and names. Never type them into a website or a chat, an agent's included.</Callout>
              <CheckRow checked={wrote} onCheckedChange={setWrote} label="I wrote them down, in order" />
            </>
          ) : error ? <Callout tone="danger">{error}</Callout> : <p className="hint">Opening the words…</p>
        )}
        {step === 'check' && words && (
          <>
            <div className="quiz">
              {questions.map((q) => (
                <fieldset key={q.index} className="quiz__q">
                  <legend>Word {q.index + 1}</legend>
                  <div className="quiz__options">
                    {q.options.map((o) => (
                      <button
                        key={o}
                        type="button"
                        className={cn('quiz__option', answers[q.index] === o && (o === words[q.index] ? 'is-right' : 'is-wrong'))}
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
            {error && <Callout tone="danger">{error}</Callout>}
          </>
        )}
        {step === 'password' && (
          <form className="form-stack" onSubmit={savePassword}>
            <Field label="Password" hint={`At least ${PASSWORD_MIN} characters.`} error={password && password.length < PASSWORD_MIN ? `At least ${PASSWORD_MIN} characters.` : undefined}>
              <PasswordInput showStrength value={password} onChange={(e) => setPassword(e.target.value)} data-autofocus="" autoComplete="new-password" />
            </Field>
            <Field label="Again" error={again && again !== password ? "The two don't match." : error}>
              <PasswordInput value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" />
            </Field>
            <button type="submit" hidden aria-label="Save" />
          </form>
        )}
        {step === 'done' && (
          <ul className="backup__done">
            <li><ActionIcon name="key" /> Recovery words: checked</li>
            <li><ActionIcon name="lock" /> Password: set</li>
          </ul>
        )}
      </div>
    </Dialog>
  );
}
