// ni-desktop-ui — the small components: buttons, keys, fields and inputs, toggles, radios, badges, tooltips, menus,
// boxes (panels) and group boxes, property lists, callouts, meters, empty states, skeletons and the Details
// disclosure. Radix where a primitive needs focus management (tooltip, menu, popover, toggles); plain elements
// everywhere else. A primary button is the default button of its box or dialog: ⌘↵ presses it (data-default).

import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import * as Menu from '@radix-ui/react-dropdown-menu';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as ToggleGroup from '@radix-ui/react-toggle-group';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import {
  type ButtonHTMLAttributes, createContext, forwardRef, type InputHTMLAttributes, type ReactNode,
  type SelectHTMLAttributes, type TextareaHTMLAttributes, useContext, useId, useMemo, useState,
} from 'react';
import type { Network, OperationState } from '../backend/types';
import { NETWORK_LABEL } from '../lib/allowance';
import { STATE_WORDS, stateTone } from '../lib/plan';
import { cn } from './cn';
import { ActionIcon, type ActionName } from './icons/actions';
import { Glyph, InfoIcon, OkIcon, StopIcon, WarnIcon } from './icons/glyphs';
import { comboKeys } from './keys';

// ---------------------------------------------------------------- portals inside dialogs

/**
 * Where menus, tooltips and popovers render. A modal <dialog> sits in the top layer, above anything portaled to
 * <body>, so a dialog provides itself as the container for what opens inside it.
 */
export const PortalContainer = createContext<HTMLElement | null>(null);
const usePortal = () => useContext(PortalContainer) ?? undefined;

// ---------------------------------------------------------------- button

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-outline';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  icon?: ReactNode;
  /** The action's own icon (icons/actions.tsx), the same wherever the action appears. */
  action?: ActionName;
  iconRight?: ReactNode;
  /** A shortcut shown in the button, e.g. "mod+enter". */
  kbd?: string;
  loading?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', icon, action, iconRight, kbd, loading, block, className, children, disabled, type, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type ?? 'button'}
      className={cn('btn', `btn--${variant}`, size !== 'md' && `btn--${size}`, block && 'btn--block', className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      data-default={variant === 'primary' ? '' : undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden="true" /> : icon ?? (action && <ActionIcon name={action} />)}
      {children}
      {iconRight}
      {kbd && <Kbd combo={kbd} />}
    </button>
  );
});

export interface IconButtonProps extends Omit<ButtonProps, 'children' | 'icon'> {
  label: string;
  icon: ReactNode;
  /** Shown in the tooltip next to the label. */
  shortcut?: string;
  tooltip?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, icon, shortcut, tooltip = true, variant = 'ghost', className, ...rest },
  ref,
) {
  const button = (
    <Button ref={ref} variant={variant} className={cn('btn--icon', className)} aria-label={label} icon={icon} {...rest} />
  );
  if (!tooltip) return button;
  return (
    <Tooltip content={label} shortcut={shortcut}>
      {button}
    </Tooltip>
  );
});

// ---------------------------------------------------------------- kbd, spinner

export function Kbd({ combo, className }: { combo: string; className?: string }) {
  return (
    <span className={cn('kbd', className)} aria-hidden="true">
      {comboKeys(combo).map((k, i) => (
        <kbd key={i}>{k}</kbd>
      ))}
    </span>
  );
}

export const Spinner = ({ label = 'Loading' }: { label?: string }) => (
  <output className="spinner" aria-label={label} />
);

// ---------------------------------------------------------------- tooltip

export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={200}>
      {children}
    </TooltipPrimitive.Provider>
  );
}

export function Tooltip({
  content, shortcut, children, side = 'top',
}: { content: ReactNode; shortcut?: string | undefined; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  const container = usePortal();
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal container={container}>
        <TooltipPrimitive.Content className="tooltip" side={side} sideOffset={6} collisionPadding={8}>
          <span>{content}</span>
          {shortcut && <Kbd combo={shortcut} className="tooltip__kbd" />}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

// ---------------------------------------------------------------- menu

export function DropdownMenu({
  trigger, children, align = 'start', label,
}: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'end'; label?: string }) {
  const container = usePortal();
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger asChild aria-label={label}>{trigger}</Menu.Trigger>
      <Menu.Portal container={container}>
        <Menu.Content className="menu" align={align} sideOffset={4} collisionPadding={8}>
          {children}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

export function MenuItem({
  icon, action, children, hint, onSelect, danger, disabled,
}: { icon?: ReactNode; action?: ActionName; children: ReactNode; hint?: string; onSelect?: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <Menu.Item className={cn('menu__item', danger && 'menu__item--danger')} onSelect={onSelect} disabled={disabled}>
      {icon ?? (action && <ActionIcon name={action} />)}
      <span>{children}</span>
      {hint && <span className="menu__hint">{hint}</span>}
    </Menu.Item>
  );
}

/** A menu inside a menu: a folder of bookmarks, the neighborhoods. */
export function MenuSub({ label, icon, children }: { label: ReactNode; icon?: ReactNode; children: ReactNode }) {
  const container = usePortal();
  return (
    <Menu.Sub>
      <Menu.SubTrigger className="menu__item">
        {icon}
        <span>{label}</span>
        <span className="menu__hint" aria-hidden="true">▸</span>
      </Menu.SubTrigger>
      <Menu.Portal container={container}>
        <Menu.SubContent className="menu" sideOffset={-1} alignOffset={-3} collisionPadding={4}>{children}</Menu.SubContent>
      </Menu.Portal>
    </Menu.Sub>
  );
}

export const MenuLabel = ({ children }: { children: ReactNode }) => <Menu.Label className="menu__label">{children}</Menu.Label>;
export const MenuSeparator = () => <Menu.Separator className="menu__sep" />;

// ---------------------------------------------------------------- popover

export function Popover({
  trigger, children, align = 'start', open, onOpenChange,
}: { trigger: ReactNode; children: ReactNode; align?: 'start' | 'center' | 'end'; open?: boolean; onOpenChange?: (o: boolean) => void }) {
  const container = usePortal();
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal container={container}>
        <PopoverPrimitive.Content className="popover" align={align} sideOffset={6} collisionPadding={8}>
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

// ---------------------------------------------------------------- field and inputs

const FieldId = createContext<{ id: string; describedBy?: string | undefined; invalid: boolean } | null>(null);

export function Field({
  label, hint, error, aside, children, className, htmlFor,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  htmlFor?: string;
}) {
  const auto = useId();
  const id = htmlFor ?? auto;
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-error` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(' ') || undefined;
  const invalid = !!error;
  const value = useMemo(() => ({ id, describedBy, invalid }), [id, describedBy, invalid]);
  return (
    <FieldId.Provider value={value}>
      <div className={cn('field', className)}>
        <div className="field__top">
          <label className="field__label" htmlFor={id}>{label}</label>
          {aside && <span className="field__aside">{aside}</span>}
        </div>
        {children}
        {error ? <p className="field__error" id={errId} role="alert">{error}</p> : null}
        {hint && !error ? <p className="field__hint" id={hintId}>{hint}</p> : null}
      </div>
    </FieldId.Provider>
  );
}

/** The id and description of the enclosing Field, for custom controls. */
export const useField = () => useContext(FieldId);

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> {
  prefix?: ReactNode;
  suffix?: ReactNode;
  mono?: boolean;
  size?: 'sm' | 'md' | 'lg';
  invalid?: boolean;
  wrapperClassName?: string;
}

export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { prefix, suffix, mono, size = 'md', invalid, wrapperClassName, id, disabled, ...rest },
  ref,
) {
  const field = useField();
  const bad = invalid ?? field?.invalid;
  return (
    <div
      className={cn('input', mono && 'input--mono', size !== 'md' && `input--${size}`, bad && 'input--invalid',
        disabled && 'input--disabled', wrapperClassName)}
    >
      {prefix && <span className="input__affix">{prefix}</span>}
      <input
        ref={ref}
        id={id ?? field?.id}
        aria-invalid={bad || undefined}
        aria-describedby={field?.describedBy}
        disabled={disabled}
        spellCheck={mono ? false : undefined}
        autoComplete="off"
        {...rest}
      />
      {suffix && <span className="input__affix">{suffix}</span>}
    </div>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }>(
  function Textarea({ mono, className, id, ...rest }, ref) {
    const field = useField();
    return (
      <textarea
        ref={ref}
        id={id ?? field?.id}
        aria-describedby={field?.describedBy}
        aria-invalid={field?.invalid || undefined}
        className={cn('textarea', mono && 'textarea--mono', className)}
        spellCheck={mono ? false : undefined}
        {...rest}
      />
    );
  },
);

export function Select({
  options, size = 'md', className, id, ...rest
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { options: { value: string; label: string }[]; size?: 'sm' | 'md' }) {
  const field = useField();
  return (
    <span className={cn('select', size === 'sm' && 'select--sm', className)}>
      <select id={id ?? field?.id} aria-describedby={field?.describedBy} {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
      <span className="select__arrow" aria-hidden="true"><Glyph name="down" /></span>
    </span>
  );
}

// ---------------------------------------------------------------- switch, checkbox

export function Switch({
  checked, onCheckedChange, label, id, disabled,
}: { checked: boolean; onCheckedChange: (v: boolean) => void; label?: string; id?: string; disabled?: boolean }) {
  return (
    <SwitchPrimitive.Root className="switch" checked={checked} onCheckedChange={onCheckedChange} aria-label={label} id={id} disabled={disabled}>
      <SwitchPrimitive.Thumb className="switch__thumb" />
    </SwitchPrimitive.Root>
  );
}

export function Checkbox({
  checked, onCheckedChange, label, id, disabled,
}: { checked: boolean | 'indeterminate'; onCheckedChange: (v: boolean) => void; label?: string; id?: string; disabled?: boolean }) {
  return (
    <CheckboxPrimitive.Root
      className="checkbox"
      checked={checked}
      onCheckedChange={(v) => onCheckedChange(v === true)}
      aria-label={label}
      id={id}
      disabled={disabled}
    >
      <CheckboxPrimitive.Indicator>{checked === 'indeterminate' ? <Glyph name="minus" /> : <Glyph name="tick" />}</CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** A checkbox or switch with its label and an optional hint, clickable as a whole. */
export function CheckRow({
  control = 'checkbox', checked, onCheckedChange, label, hint, disabled,
}: { control?: 'checkbox' | 'switch'; checked: boolean; onCheckedChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="check-row">
      {control === 'switch' ? (
        <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      ) : (
        <Checkbox id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      )}
      <label className="check-row__text" htmlFor={id}>
        <span>{label}</span>
        {hint && <span className="check-row__hint">{hint}</span>}
      </label>
    </div>
  );
}

// ---------------------------------------------------------------- segmented control

export function Segmented<T extends string>({
  value, onChange, options, size = 'md', block, label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; icon?: ReactNode; title?: string }[];
  size?: 'sm' | 'md';
  block?: boolean;
  label: string;
}) {
  return (
    <ToggleGroup.Root
      type="single"
      value={value}
      onValueChange={(v) => v && onChange(v as T)}
      className={cn('seg', size === 'sm' && 'seg--sm', block && 'seg--block')}
      aria-label={label}
    >
      {options.map((o) => (
        <ToggleGroup.Item key={o.value} value={o.value} className="seg__item" title={o.title}>
          {o.icon}
          {o.label}
        </ToggleGroup.Item>
      ))}
    </ToggleGroup.Root>
  );
}

// ---------------------------------------------------------------- badges

export type Tone = 'final' | 'pending' | 'failed' | 'neutral' | 'accent' | 'outline';

export function Badge({
  tone = 'neutral', dot, live, children, size, title,
}: { tone?: Tone; dot?: boolean; live?: boolean; children: ReactNode; size?: 'sm'; title?: string }) {
  return (
    <span className={cn('badge', `badge--${tone}`, live && 'badge--live', size && `badge--${size}`)} title={title}>
      {dot && <span className="badge__dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function StateBadge({ state }: { state: OperationState }) {
  const tone = stateTone(state);
  return (
    <Badge tone={tone === 'neutral' ? 'neutral' : tone} dot live={tone === 'pending'}>
      {STATE_WORDS[state]}
    </Badge>
  );
}

export function NetworkBadge({ network, note }: { network: Network; note?: boolean }) {
  const mainnet = network === 'mainnet';
  return (
    <span className={cn('net', mainnet ? 'net--mainnet' : network === 'playground' && 'net--play')}>
      <span className="net__dot" aria-hidden="true" />
      {NETWORK_LABEL[network]}
      {note && mainnet && <span className="net__note">· Litecoin</span>}
    </span>
  );
}

// ---------------------------------------------------------------- panel, props, stat

/** A box: a frame on the page under a title bar (navy in Classic, platinum on the Mac), with an optional footer. */
export function Panel({
  title, icon, meta, actions, children, footer, flush, className, id,
}: {
  title?: ReactNode;
  /** A small icon in the title bar. */
  icon?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  flush?: boolean;
  className?: string;
  id?: string;
}) {
  const titleId = useId();
  return (
    <section className={cn('panel', className)} aria-labelledby={title ? titleId : undefined} id={id}>
      {(title || actions) && (
        <header className="panel__header">
          {icon}
          {title && <h2 className="panel__title" id={titleId}>{title}</h2>}
          {meta && <span className="panel__meta">{meta}</span>}
          {actions && <div className="panel__actions">{actions}</div>}
        </header>
      )}
      {flush ? children : <div className="panel__body">{children}</div>}
      {footer && <footer className="panel__footer">{footer}</footer>}
    </section>
  );
}

export function PropertyList({ items }: { items: ([ReactNode, ReactNode] | false | null | undefined | '' | 0)[] }) {
  return (
    <dl className="props">
      {items.filter((x): x is [ReactNode, ReactNode] => !!x).map(([k, v], i) => (
        <div key={i} className="props__row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Stat({ label, value, sub }: { label: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="stat">
      <span className="stat__label">{label}</span>
      <span className="stat__value">{value}</span>
      {sub && <span className="stat__sub">{sub}</span>}
    </div>
  );
}

// ---------------------------------------------------------------- callout, meter

const CALLOUT_ICONS = { info: InfoIcon, warn: WarnIcon, danger: StopIcon, ok: OkIcon, neutral: InfoIcon };

export function Callout({
  tone = 'neutral', title, children, actions, icon,
}: { tone?: keyof typeof CALLOUT_ICONS; title?: ReactNode; children?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  const Icon = CALLOUT_ICONS[tone];
  return (
    <div className={cn('callout', `callout--${tone}`)} role={tone === 'danger' || tone === 'warn' ? 'alert' : undefined}>
      {icon ?? <Icon size={16} />}
      <div className="callout__main">
        {title && <div className="callout__title">{title}</div>}
        {children && <div className="callout__body">{children}</div>}
        {actions && <div className="callout__actions">{actions}</div>}
      </div>
    </div>
  );
}

export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 100;
  const tone = value > max ? 'danger' : pct >= 80 ? 'warn' : '';
  // A native <meter> can't be styled the same in every engine, so this is the ARIA meter pattern
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <div className={cn('meter', tone && `meter--${tone}`)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.min(value, max)}>
      <div className="meter__fill" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** A progress meter in blocks, as the status bars of the time drew it: `part` from 0 to 1, or null for none. */
export function Segments({ part, count = 10, label, className }: { part: number | null; count?: number; label: string; className?: string }) {
  const lit = part === null ? 0 : Math.max(part > 0 ? 1 : 0, Math.round(Math.min(1, part) * count));
  return (
    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
    <span className={cn('segments', className)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={part === null ? 0 : Math.round(part * 100)}>
      {Array.from({ length: count }, (_, i) => <i key={i} className={i < lit ? 'is-on' : undefined} />)}
    </span>
  );
}

// ---------------------------------------------------------------- empty state, skeleton

export function EmptyState({
  icon, title, children, actions, compact,
}: { icon?: ReactNode; title: ReactNode; children?: ReactNode; actions?: ReactNode; compact?: boolean }) {
  return (
    <div className={cn('empty', compact && 'empty--compact')}>
      {icon && <div className="empty__icon" aria-hidden="true">{icon}</div>}
      <div className="empty__title">{title}</div>
      {children && <p className="empty__body">{children}</p>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  );
}

export function Skeleton({ width, height, text }: { width?: number | string; height?: number; text?: boolean }) {
  return <span className={cn('skeleton', text && 'skeleton--text')} style={{ width: width ?? '100%', height }} aria-hidden="true" />;
}

/** Lines of placeholder text while something loads. */
export function SkeletonLines({ lines = 3 }: { lines?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} text width={`${[92, 76, 84, 60, 88][i % 5]}%`} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- details

/** "Details >>": the precise controls behind the plain path, open by default in Advanced mode. */
export function Details({
  label = 'Details', aside, defaultOpen = false, children,
}: { label?: ReactNode; aside?: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="details">
      <div className="details__head">
        <button type="button" className="btn btn--secondary details__toggle" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {open ? <>&lt;&lt; {label}</> : <>{label} &gt;&gt;</>}
        </button>
        {aside && <span className="details__aside">{aside}</span>}
      </div>
      {open && <div className="details__body" id={id}>{children}</div>}
    </div>
  );
}

/** The "Details >>" button of a dialog: it opens the precise controls, and "<< Details" folds them away. */
export function DetailsButton({ open, onToggle, controls }: { open: boolean; onToggle: () => void; controls?: string }) {
  return (
    <Button className="details-btn" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
      {open ? '<< Details' : 'Details >>'}
    </Button>
  );
}

// ---------------------------------------------------------------- group box, radios

/** A group box: a frame with its label set into the top edge, as in the dialogs of the time. */
export function Group({ label, children, className, id }: { label: ReactNode; children: ReactNode; className?: string; id?: string }) {
  const labelId = useId();
  return (
    <section className={cn('group', className)} aria-labelledby={labelId} id={id}>
      <h3 className="group__label" id={labelId}>{label}</h3>
      {children}
    </section>
  );
}

/**
 * Choices as a list box of the time: each row a radio, an optional icon, a bold title and a note under it. Native
 * radios underneath, so a row's name is its title then its note.
 */
export function OptionList<T extends string>({
  label, value, onChange, options, className,
}: {
  label: string;
  value: T | null;
  onChange: (v: T) => void;
  options: { value: T; title: ReactNode; note?: ReactNode; icon?: ReactNode; aside?: ReactNode; danger?: boolean; disabled?: boolean }[];
  className?: string;
}) {
  const name = useId();
  return (
    <fieldset className={cn('options', className)}>
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label key={o.value} className={cn('option', value === o.value && 'is-on', o.danger && 'option--danger', o.disabled && 'is-disabled')}>
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} disabled={o.disabled} />
          <span className="radio__mark" aria-hidden="true" />
          {o.icon}
          <span className="option__text">
            <span className="option__title">{o.title}</span>
            {o.note && <>{' '}<span className="option__note">{o.note}</span></>}
          </span>
          {o.aside && <span className="option__aside">{o.aside}</span>}
        </label>
      ))}
    </fieldset>
  );
}

/** Round radio buttons in a row (or a column), native underneath. */
export function Radios<T extends string>({
  label, value, onChange, options, disabled, column,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode; hint?: ReactNode }[];
  disabled?: boolean;
  column?: boolean;
}) {
  const name = useId();
  return (
    <div className={cn('radios', column && 'radios--column')} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className="radio">
          <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} disabled={disabled} />
          <span className="radio__mark" aria-hidden="true" />
          <span className="radio__text">
            {o.label}
            {o.hint && <span className="radio__hint">{o.hint}</span>}
          </span>
        </label>
      ))}
    </div>
  );
}
