import { useId } from 'react';

// A radio group rendered as selectable cards, each carrying an optional
// one-line description under its label. Use in place of a <select> when the
// choice needs explaining at the point it's made (e.g. maintenance type, or an
// initial status whose meaning isn't obvious from the word alone).
//
// A real <input type="radio"> backs every card, so keyboard arrow-key
// navigation, focus, and form semantics come from the platform rather than
// being re-implemented. An option with no `description` renders just its label
// (degrades quietly, same discipline as the caption maps that feed it).
//
// Integrates with Field: Field clones id/aria-* onto its single child, and this
// component forwards them onto the role="radiogroup" wrapper.
export default function RadioCardGroup({
  options = [],
  value,
  onChange,
  name,
  disabled = false,
  columns = 1,
  id,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedby,
}) {
  // Radios only share a selection when they share a `name`. Callers rarely pass
  // one, so fall back to a stable generated name unique to this group.
  const autoName = useId();
  const groupName = name ?? autoName;

  return (
    <div
      id={id}
      role="radiogroup"
      aria-invalid={ariaInvalid}
      aria-describedby={ariaDescribedby}
      className={`grid gap-2 ${columns === 2 ? 'sm:grid-cols-2' : ''}`}
    >
      {options.map((opt) => {
        const selected = String(opt.value) === String(value);
        return (
          <label
            key={opt.value}
            className={`flex flex-col gap-0.5 rounded-md border px-3 py-2.5 text-sm transition-colors ${
              disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'
            } ${
              selected
                ? 'border-accent-500 bg-accent-50 ring-1 ring-accent-500'
                : 'border-gray-300 hover:bg-gray-50'
            }`}
          >
            <span className="flex items-center gap-2">
              <input
                type="radio"
                name={groupName}
                value={opt.value}
                checked={selected}
                onChange={() => onChange?.(opt.value)}
                disabled={disabled}
                className="h-4 w-4 shrink-0 accent-accent-600"
              />
              <span className="font-medium text-gray-900">{opt.label}</span>
            </span>
            {opt.description && <span className="pl-6 text-xs text-gray-500">{opt.description}</span>}
          </label>
        );
      })}
    </div>
  );
}
