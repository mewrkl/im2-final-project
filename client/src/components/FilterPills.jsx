// Segmented pill filter control shared by the six status/role-grouped list
// pages (Rentals, Inventory, Deposits, Penalties, Maintenance, Staff) so the
// "All | Active | Overdue | …" control reads identically everywhere.
// `options`: [{ value, label }]. `value` is the currently active option's
// value (compared with ===) — pass '' for the "All" sentinel.
export default function FilterPills({ options, value, onChange }) {
  return (
    <div className="inline-flex w-fit flex-wrap gap-1 rounded-md border border-gray-200 bg-white p-1 shadow-card">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          aria-pressed={value === opt.value}
          className={`rounded px-4 py-1.5 text-sm font-medium transition-colors ${
            value === opt.value ? 'bg-accent-600 text-white shadow-card' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
