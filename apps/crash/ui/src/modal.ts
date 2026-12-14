// crash-ui — a native <dialog> as a modal, for Go Anywhere and the components' panels: showModal() on mount (the top
// layer, the focus kept inside, the page inert behind it), Esc closes, and so does a press beside it (it lands on the
// <dialog> itself, outside its box), as the desktop interface's dialogs do (ui/dialog.tsx).
//
// A sheet that is only looked at and decided on (`quiet`) opens with the keys on the sheet itself, not on whichever
// button comes first: nothing is ringed before anyone has pressed a key, and Tab goes to its first control from
// there. Where a field asks to be typed in at once (Go Anywhere), the field keeps the keys.

import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

export function useModal(ref: RefObject<HTMLDialogElement | null>, onClose: () => void, { quiet = false }: { quiet?: boolean } = {}): void {
  const close = useRef(onClose);
  useLayoutEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const d = ref.current;
    if (!d) return undefined;
    if (!d.open) d.showModal();
    if (quiet && !(document.activeElement instanceof HTMLInputElement)) {
      d.tabIndex = -1;
      d.focus();
    }
    const onCancel = (e: Event) => {
      e.preventDefault();
      close.current();
    };
    const onDown = (e: PointerEvent) => {
      if (e.target !== d) return;
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close.current();
    };
    d.addEventListener('cancel', onCancel);
    d.addEventListener('pointerdown', onDown);
    return () => {
      d.removeEventListener('cancel', onCancel);
      d.removeEventListener('pointerdown', onDown);
    };
  }, [ref, quiet]);
}
