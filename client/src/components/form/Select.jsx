import { useEnums } from '../../context/EnumsContext.jsx';

// Native <select>. `enumKey` pulls its option list from useEnums() (the
// single source of truth for enum values, ADR-0004) — or pass explicit
// `options` for non-enum lists (e.g. category names from the DB).
// Enum values must never be hard-coded as an option source anywhere else.
export default function Select({ enumKey, options, placeholder, className = '', ...rest }) {
  const enums = useEnums();

  let items = options;
  let loading = false;

  if (enumKey) {
    if (!enums) {
      items = [];
      loading = true;
    } else {
      items = enums[enumKey] ?? [];
    }
  }

  items = items ?? [];

  return (
    <select
      className={`w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus-visible:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500 disabled:bg-gray-100 disabled:text-gray-400 aria-invalid:border-red-400 aria-invalid:focus-visible:border-red-500 aria-invalid:focus-visible:outline-red-500 ${className}`}
      {...rest}
      // After the spread, not before: a caller's own `disabled={false}` (e.g.
      // a not-currently-submitting form) must not un-disable a select whose
      // options haven't loaded yet.
      disabled={loading || rest.disabled}
    >
      {placeholder && <option value="">{placeholder}</option>}
      {items.map((item) => {
        const value = typeof item === 'object' ? item.value : item;
        const label = typeof item === 'object' ? item.label : item;
        return (
          <option key={value} value={value}>
            {label}
          </option>
        );
      })}
    </select>
  );
}
