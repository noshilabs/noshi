// ni-desktop-ui — dialogs on the native <dialog>: showModal() gives the top layer, a focus trap, inert background and
// Esc for free, with no script-injected styles (the CSP stays strict). Each is a small window: a title bar (navy in
// Classic, pinstriped on the Mac) with its close box, the body on the gray face, and the buttons at the bottom right
// with "Details >>" at the left. ⌘↵ presses the default button (the primary one); Esc cancels. A sheet is the same
// element covering the screen on phones. Menus and tooltips inside render into the dialog (PortalContainer).
//
// First focus: the field marked data-autofocus, else the dialog itself (so no tooltip pops on the close button).
// React's autoFocus can't do it: the content mounts while the dialog is still closed.

import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from './cn';
import { ActionIcon, type ActionName } from './icons/actions';
import { Glyph } from './icons/glyphs';
import { matches } from './keys';
import { PortalContainer } from './primitives';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  /** The plain words under the title, beside the icon. */
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** At the footer's left, apart from the buttons: "Details >>". */
  footerStart?: ReactNode;
  /** A large icon beside the description, as in the alerts of the time. */
  icon?: ReactNode;
  /** The action's icon in the title bar. */
  titleIcon?: ActionName;
  variant?: 'dialog' | 'sheet' | 'palette';
  wide?: boolean;
  /** Hide the title visually (it still names the dialog). */
  hideHeader?: boolean;
  className?: string;
}

let openCount = 0;

/** Presses the enabled default button inside `root` (not in a dialog nested in it). True when there was one. */
export function pressDefault(root: Element): boolean {
  const own = root.closest('dialog') ?? null;
  const button = [...root.querySelectorAll<HTMLButtonElement>('button[data-default]')].find(
    (b) => !b.disabled && b.closest('dialog') === own && b.getClientRects().length > 0,
  );
  if (!button) return false;
  button.click();
  return true;
}

export function Dialog({
  open, onClose, title, description, children, footer, footerStart, icon, titleIcon, variant = 'dialog', wide, hideHeader, className,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [el, setEl] = useState<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descId = useId();
  const closeRef = useRef(onClose);
  useLayoutEffect(() => {
    closeRef.current = onClose;
  });

  // A click on the backdrop lands on the <dialog> itself, outside its box
  useEffect(() => {
    const d = ref.current;
    if (!d) return undefined;
    const onDown = (e: MouseEvent) => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) closeRef.current();
    };
    // ⌘↵ presses the default button, wherever the focus is inside
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !matches(e, 'mod+enter')) return;
      if (pressDefault(d)) e.preventDefault();
    };
    d.addEventListener('mousedown', onDown);
    d.addEventListener('keydown', onKey);
    return () => {
      d.removeEventListener('mousedown', onDown);
      d.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    const d = ref.current;
    if (!d) return undefined;
    if (open && !d.open) {
      d.showModal();
      const first = d.querySelector<HTMLElement>('[data-autofocus]');
      (first ?? d).focus({ preventScroll: true });
      openCount++;
      document.documentElement.classList.add('modal-open');
      return () => {
        if (d.open) d.close();
        openCount = Math.max(0, openCount - 1);
        if (!openCount) document.documentElement.classList.remove('modal-open');
      };
    }
    return undefined;
  }, [open]);

  return (
    <dialog
      ref={(node) => {
        ref.current = node;
        setEl(node);
      }}
      className={cn('dialog', variant === 'sheet' && 'sheet', variant === 'palette' && 'dialog--palette', wide && 'dialog--wide', className)}
      tabIndex={-1}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        closeRef.current();
      }}
    >
      {open && (
        <PortalContainer.Provider value={el}>
          <header className={cn('dialog__header', hideHeader && 'sr-only')}>
            <h2 className="dialog__title" id={titleId}>
              {titleIcon && <ActionIcon name={titleIcon} />}
              <span className="dialog__title-text">{title}</span>
            </h2>
            {!hideHeader && (
              <button type="button" className="dialog__close" aria-label="Close" onClick={() => closeRef.current()}>
                <Glyph name="close" />
              </button>
            )}
          </header>
          {variant === 'palette' ? children : (
            <div className="dialog__body">
              {(icon || description) && (
                <div className="dialog__lead">
                  {icon && <span className="dialog__icon">{icon}</span>}
                  {description && <div className="dialog__description" id={descId}>{description}</div>}
                </div>
              )}
              {children}
            </div>
          )}
          {footer && (
            <footer className="dialog__footer">
              {footerStart && <div className="dialog__footer-start">{footerStart}</div>}
              {footer}
            </footer>
          )}
        </PortalContainer.Provider>
      )}
    </dialog>
  );
}

/** A dialog that covers the screen on phones: the inspector there. */
export const Sheet = (props: Omit<DialogProps, 'variant'>) => <Dialog {...props} variant="sheet" />;
