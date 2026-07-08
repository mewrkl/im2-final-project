// tone='alert' reddens the value for an attention-worthy count (e.g.
// overdue > 0) — default tone renders exactly as before this prop existed.
export default function StatTile({ label, value, tone = 'default' }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-card">
      <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-lg font-semibold ${tone === 'alert' ? 'text-red-600' : 'text-gray-900'}`}>{value}</p>
    </div>
  );
}
