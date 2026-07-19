// Segmented pill filter control shared by the six status/role-grouped list
// pages (Rentals, Inventory, Deposits, Penalties, Maintenance, Staff) so the
// "Overview | All | Active | …" control reads identically everywhere.
// `options`: [{ value, label, count? }]. `value` is the currently active
// option's value (compared with ===) — pass '' for the "Overview"/"All"
// sentinel. `count` is optional; when present it renders as a small
// tabular-nums badge inside the pill and MUST come from the same summary
// payload the page's stat cards read, so a tab can never disagree with the
// card or the table it opens.
export default function FilterPills({ options, value, onChange }) {
  return (
    <div className="inline-flex w-fit flex-wrap gap-1 rounded-md border border-gray-200 bg-white p-1 shadow-card">
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            className={`inline-flex items-center rounded px-4 py-1.5 text-sm font-medium transition-colors ${
              active ? 'bg-accent-600 text-white shadow-card' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            {opt.label}
            {opt.count !== undefined && (
              <span className={`ml-1.5 text-xs tabular-nums ${active ? 'text-white/75' : 'text-gray-400'}`}>
                {opt.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
