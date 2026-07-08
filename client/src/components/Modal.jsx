import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// Dependency-free modal: portal + overlay. Closes on Escape and overlay
// click; focus moves into the panel on open. Mounts/unmounts exactly with
// `open` (callers close it the moment an action completes, e.g. right after
// a return or resolve submits, and that must take effect immediately) — the
// transition below is a fade/scale-in on open, not a delayed close.
export default function Modal({ open, onClose, title, footer, children }) {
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
        className={`flex max-h-[calc(100vh-2rem)] w-full max-w-lg flex-col rounded-lg bg-white shadow-panel outline-none transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none ${
          visible ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-1 scale-95 opacity-0'
        }`}
      >
        {title && (
          <div className="shrink-0 border-b border-gray-100 px-6 py-4">
            <h2 className="text-base font-semibold text-gray-900">{title}</h2>
          </div>
        )}
        <div className="overflow-y-auto px-6 py-4">{children}</div>
        {footer && <div className="flex shrink-0 justify-end gap-3 border-t border-gray-100 px-6 py-4">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
