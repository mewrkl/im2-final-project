import { useEffect, useId, useRef, useState } from 'react';
import { SearchIcon } from '../icons.jsx';

const INPUT_CLASSES =
  'w-full rounded-md border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-500 focus-visible:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500 disabled:bg-gray-100 disabled:text-gray-400 aria-invalid:border-red-400 aria-invalid:focus-visible:border-red-500 aria-invalid:focus-visible:outline-red-500';

// A type-to-filter select over a client-provided option list. Replaces a plain
// <select> when the list is long enough that scrolling for one item is painful
// (e.g. picking one equipment unit out of the whole fleet).
//
// The matches render as an absolutely-positioned overlay (top-full) rather than
// in normal flow, so opening the list doesn't grow the containing modal or push
// the fields below it down — it floats over them and disappears on close. This
// is safe here because the field sits near the top of the modal, so a short
// (max-h-56) panel stays within the modal body's visible area rather than being
// clipped by its `overflow-y-auto` (Modal.jsx).
//
// Options are `{ value, label }`; selecting one emits its `value`. Filtering is
// a case-insensitive substring match on `label`. Integrates with Field, which
// clones id/aria-* onto this component's input.
export default function Combobox({
  options = [],
  value,
  onChange,
  placeholder = 'Search…',
  noMatchLabel = 'No matches',
  disabled = false,
  id,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedby,
}) {
  const autoId = useId();
  const listId = `${id ?? autoId}-list`;
  const optionId = (i) => `${id ?? autoId}-opt-${i}`;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const containerRef = useRef(null);
  const listRef = useRef(null);

  const selectedOption = options.find((opt) => String(opt.value) === String(value)) ?? null;

  // When closed, the input reads back the chosen option; when open, it holds
  // the raw filter text. Focusing clears the text so the full list shows and
  // the first keystroke starts a fresh search rather than editing the label.
  const inputValue = open ? query : selectedOption?.label ?? '';

  const q = query.trim().toLowerCase();
  const filtered = q ? options.filter((opt) => opt.label.toLowerCase().includes(q)) : options;

  // Close on any click outside the widget, reverting the in-progress query so
  // the input snaps back to the current selection.
  useEffect(() => {
    if (!open) return undefined;
    function onDocMouseDown(event) {
      if (containerRef.current && !containerRef.current.contains(event.target)) {
        setOpen(false);
        setQuery('');
      }
    }
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [open]);

  // Keep the highlighted row scrolled into view during keyboard navigation.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const active = listRef.current.children[activeIndex];
    // Guarded: jsdom (test env) doesn't implement scrollIntoView.
    active?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, open]);

  function openList() {
    if (disabled) return;
    setOpen(true);
    setQuery('');
    setActiveIndex(0);
  }

  function select(opt) {
    onChange?.(opt.value);
    setOpen(false);
    setQuery('');
  }

  function handleKeyDown(event) {
    if (disabled) return;
    if (!open && (event.key === 'ArrowDown' || event.key === 'Enter')) {
      openList();
      return;
    }
    if (!open) return;

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, filtered.length - 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
        break;
      case 'Enter':
        event.preventDefault();
        if (filtered[activeIndex]) select(filtered[activeIndex]);
        break;
      case 'Escape':
        event.preventDefault();
        setOpen(false);
        setQuery('');
        break;
      default:
        break;
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-gray-400">
          <SearchIcon />
        </span>
        <input
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && filtered[activeIndex] ? optionId(activeIndex) : undefined}
          aria-invalid={ariaInvalid}
          aria-describedby={ariaDescribedby}
          className={INPUT_CLASSES}
          placeholder={placeholder}
          value={inputValue}
          disabled={disabled}
          onFocus={openList}
          onClick={openList}
          onChange={(e) => {
            setQuery(e.target.value);
            setActiveIndex(0);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
      </div>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-md border border-gray-200 bg-white py-1 shadow-lg"
        >
          {filtered.length === 0 ? (
            <li className="px-3 py-2 text-sm text-gray-500">{noMatchLabel}</li>
          ) : (
            filtered.map((opt, i) => {
              const isSelected = String(opt.value) === String(value);
              const isActive = i === activeIndex;
              return (
                <li
                  key={opt.value}
                  id={optionId(i)}
                  role="option"
                  aria-selected={isSelected}
                  // Select before the input can blur — a plain onClick would
                  // fire after the outside-mousedown handler closed the list.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    select(opt);
                  }}
                  onMouseEnter={() => setActiveIndex(i)}
                  className={`cursor-pointer px-3 py-2 text-sm ${
                    isActive ? 'bg-accent-50' : ''
                  } ${isSelected ? 'font-medium text-accent-700' : 'text-gray-900'}`}
                >
                  {opt.label}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
