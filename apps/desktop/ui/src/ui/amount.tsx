// ni-desktop-ui — amounts on screen and in fields. An amount is shown in LTC (exact, the trailing zeros dimmed so
// columns still line up) or in litoshis, as Settings says; the other unit is in its tooltip. An amount field takes
// either unit and says what it is in the other. The fee control offers the network's estimates or a custom rate.

import { useId, useMemo, useState } from 'react';
import type { FeeEstimates, FeePreset } from '../backend/types';
import { convertAmountText, formatFeeRate, formatLit, formatLtc, parseAmount, shortDuration, splitLtc, type Unit } from '../lib/format';
import { cn } from './cn';
import { TextInput } from './primitives';
import { usePrefs } from './prefs';

export function Amount({
  lit, unit, size, sign, unitLabel = true, className,
}: {
  lit: number;
  unit?: Unit;
  size?: 'lg';
  /** Show + or − in front (activity, payments). */
  sign?: boolean;
  unitLabel?: boolean;
  className?: string;
}) {
  const prefs = usePrefs();
  const u = unit ?? prefs.unit;
  const neg = lit < 0;
  const abs = Math.abs(lit);
  const prefix = sign ? (neg ? '−' : '+') : neg ? '−' : '';
  const title = u === 'ltc' ? `${formatLit(lit)} litoshis` : `${formatLtc(lit)} LTC`;
  if (u === 'lit') {
    return (
      <span className={cn('amount', size && `amount--${size}`, className)} title={title}>
        {prefix}{formatLit(abs)}
        {unitLabel && <span className="amount__unit">lit</span>}
      </span>
    );
  }
  const { significant, zeros } = splitLtc(abs);
  return (
    <span className={cn('amount', size && `amount--${size}`, className)} title={title}>
      {prefix}{significant}
      <span className="amount__zeros">{zeros}</span>
      {unitLabel && <span className="amount__unit">LTC</span>}
    </span>
  );
}

/** The state of an amount field: what was typed, in which unit, and what it is in litoshis. */
export function useAmountField(initialUnit?: Unit, initialText = '') {
  const prefs = usePrefs();
  const [text, setText] = useState(initialText);
  const [unit, setUnitState] = useState<Unit>(initialUnit ?? prefs.unit);
  const parsed = useMemo(() => {
    if (!text.trim()) return { lit: null as number | null, error: null as string | null };
    try {
      return { lit: parseAmount(text, unit), error: null };
    } catch (e) {
      return { lit: null, error: (e as Error).message };
    }
  }, [text, unit]);
  const setUnit = (u: Unit) => {
    setText((t) => convertAmountText(t, unit, u));
    setUnitState(u);
  };
  const other = parsed.lit === null ? null : unit === 'ltc' ? `${formatLit(parsed.lit)} litoshis` : `${formatLtc(parsed.lit)} LTC`;
  return { text, setText, unit, setUnit, lit: parsed.lit, error: parsed.error, other };
}

export function AmountInput({
  field, onMax, placeholder, autoFocus, id,
}: {
  field: ReturnType<typeof useAmountField>;
  onMax?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
  /** For a label outside the field. */
  id?: string;
}) {
  return (
    <TextInput
      id={id}
      mono
      inputMode="decimal"
      value={field.text}
      onChange={(e) => field.setText(e.target.value)}
      placeholder={placeholder ?? (field.unit === 'ltc' ? '0.00' : '0')}
      autoFocus={autoFocus}
      invalid={!!field.error}
      suffix={
        <>
          {onMax && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={onMax}>
              Max
            </button>
          )}
          <span className="unit-switch">
            <button type="button" aria-label="In LTC" aria-pressed={field.unit === 'ltc'} onClick={() => field.setUnit('ltc')}>LTC</button>
            <button type="button" aria-label="In litoshis" aria-pressed={field.unit === 'lit'} onClick={() => field.setUnit('lit')}>lit</button>
          </span>
        </>
      }
    />
  );
}

export interface FeeChoice {
  preset: FeePreset;
  /** The custom rate as typed. */
  custom: string;
}

/** Blocks each preset aims for (FeeEstimates: fast is the next block, normal about 2, slow about 6). */
const TARGET: Record<Exclude<FeePreset, 'custom'>, number> = { fast: 1, normal: 2, slow: 6 };

/** The rate a choice means, or null when the custom rate isn't a number. */
export function feeRateOf(choice: FeeChoice, estimates: FeeEstimates): number | null {
  if (choice.preset !== 'custom') return estimates[choice.preset];
  const r = Number(choice.custom);
  return Number.isFinite(r) && r > 0 ? r : null;
}

export function FeeControl({
  value, onChange, estimates, blockSeconds, label = 'Fee rate',
}: {
  value: FeeChoice;
  onChange: (v: FeeChoice) => void;
  estimates: FeeEstimates;
  blockSeconds: number;
  label?: string;
}) {
  const presets: Exclude<FeePreset, 'custom'>[] = ['slow', 'normal', 'fast'];
  const names = { slow: 'Slow', normal: 'Normal', fast: 'Fast' };
  const customRate = Number(value.custom);
  const customBad = value.preset === 'custom' && !(customRate > 0);
  const name = useId();
  return (
    <div className="field">
      <fieldset className="fee">
        <legend className="sr-only">{label}</legend>
        {presets.map((p) => (
          <label key={p} className="fee__option" data-state={value.preset === p ? 'on' : 'off'}>
            <input type="radio" className="sr-only" name={name} checked={value.preset === p} onChange={() => onChange({ ...value, preset: p })} />
            <span className="fee__name">{names[p]}</span>
            <span className="fee__rate">{formatFeeRate(estimates[p])}</span>
            <span className="fee__eta">{shortDuration(TARGET[p] * blockSeconds)}</span>
          </label>
        ))}
        <label className="fee__option" data-state={value.preset === 'custom' ? 'on' : 'off'}>
          <input
            type="radio"
            className="sr-only"
            name={name}
            checked={value.preset === 'custom'}
            onChange={() => onChange({ ...value, preset: 'custom', custom: value.custom || String(estimates.normal) })}
          />
          <span className="fee__name">Custom</span>
          <span className="fee__rate">{value.preset === 'custom' && customRate > 0 ? formatFeeRate(customRate) : 'Any rate'}</span>
          <span className="fee__eta">{`min ${formatFeeRate(estimates.minimum)}`}</span>
        </label>
      </fieldset>
      {value.preset === 'custom' && (
        <TextInput
          mono
          aria-label="Custom fee rate"
          inputMode="decimal"
          value={value.custom}
          invalid={customBad}
          onChange={(e) => onChange({ ...value, custom: e.target.value })}
          suffix={<span className="input__unit">lit/vB</span>}
        />
      )}
      {customBad && <p className="field__error">Enter a rate above zero.</p>}
      {value.preset === 'custom' && customRate > 0 && customRate < estimates.minimum && (
        <p className="field__error">Under the minimum relay rate ({formatFeeRate(estimates.minimum)}): nodes won't pass it on.</p>
      )}
    </div>
  );
}
