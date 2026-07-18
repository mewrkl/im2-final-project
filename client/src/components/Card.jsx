// Shared bento-cell primitive: the `rounded-lg border border-gray-200 bg-white
// p-4 shadow-card` pattern that used to be copy-pasted onto every card-shaped
// block (Reports.jsx's CategoryBarChart, the Reports filter bar, etc). Adopted
// first on the dashboard bento grid — other pages keep their own inline
// classes until they're touched for their own reasons.
//
// `title`/`onViewAll` render the same heading row TableSection already uses
// (a count-less variant of it) so a chart cell and a table cell in the same
// grid read as one family; both are optional so a bare content card (no
// header row at all) is just `<Card>{children}</Card>`.
export default function Card({ title, onViewAll, viewAllLabel = 'View all →', className = '', children }) {
  return (
    <div className={`flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-card ${className}`}>
      {(title || onViewAll) && (
        <div className="flex items-center justify-between gap-3">
          {title && <h2 className="text-sm font-semibold text-gray-900">{title}</h2>}
          {onViewAll && (
            <button
              type="button"
              onClick={onViewAll}
              className="text-sm font-medium text-accent-600 hover:text-accent-700"
            >
              {viewAllLabel}
            </button>
          )}
        </div>
      )}
      {children}
    </div>
  );
}
