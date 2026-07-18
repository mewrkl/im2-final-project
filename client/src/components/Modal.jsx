import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { XIcon } from './icons.jsx';

// Selector for elements a Tab-trap should stop on — kept in one place so the
// trap and any future focus-order tweak agree on what counts as focusable.
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Panel width by size — 'md' reproduces the original hardcoded max-w-lg
// exactly so no existing caller (which omits `size`) changes appearance.
const SIZE_CLASSES = {
  md: 'max-w-lg',
  lg: 'max-w-2xl',
};

// Dependency-free modal: portal + overlay. Closes on Escape and overlay
// click; focus moves into the panel on open. Mounts/unmounts exactly with
// `open` (callers close it the moment an action completes, e.g. right after
// a return or resolve submits, and that must take effect immediately) — the
// transition below is a fade/scale-in on open, not a delayed close.
export default function Modal({ open, onClose, title, footer, children, size = 'md' }) {
  const panelRef = useRef(null);
  const [visible, setVisible] = useState(false);
  // Callers routinely pass an inline onClose that gets a new identity on every
  // render of the page (form state lives there). Keep the latest callback in
  // a ref so the effect below can depend on `open` alone — depending on
  // onClose would refocus the panel (and steal focus from an open field) on
  // every keystroke that re-renders the caller.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      setVisible(false);
      return undefined;
    }
    const raf = requestAnimationFrame(() => setVisible(true));
    return () => cancelAnimationFrame(raf);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        onCloseRef.current?.();
        return;
      }

      if (event.key === 'Tab') {
        // Query fresh on every keydown rather than caching the list once —
        // a form's fields (and their disabled state) can change while the
        // modal is open.
        const focusable = panelRef.current?.querySelectorAll(FOCUSABLE_SELECTOR);
        if (!focusable || focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (event.shiftKey) {
          if (document.activeElement === first || !panelRef.current.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    const previouslyFocused = document.activeElement;
    panelRef.current?.focus();

    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      if (previouslyFocused instanceof HTMLElement) {
        previouslyFocused.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-gray-900/50 p-4 transition-opacity duration-150 ease-out motion-reduce:transition-none ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={`flex max-h-[calc(100vh-2rem)] w-full ${SIZE_CLASSES[size] ?? SIZE_CLASSES.md} flex-col rounded-lg bg-white shadow-panel outline-none transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none ${
          visible ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-1 scale-95 opacity-0'
        }`}
      >
        {title && (
          <div className="flex shrink-0 items-center justify-between gap-4 border-b border-gray-100 px-6 py-4">
            <h2 className="text-base font-semibold text-gray-900">{title}</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={() => onCloseRef.current?.()}
              className="rounded-md p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
            >
              <XIcon />
            </button>
          </div>
        )}
        <div className="overflow-y-auto px-6 py-4">{children}</div>
        {footer && <div className="flex shrink-0 justify-end gap-3 border-t border-gray-100 px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
