import Table from './Table.jsx';
import Spinner from './Spinner.jsx';

/**
 * One titled, self-contained block in a stacked status/role-grouped page
 * (Workstream D — Rentals/Inventory/Deposits/Penalties/Maintenance/Staff).
 * Wraps the shared `Table` with a heading, a count badge, and an optional
 * right-aligned "View all →" affordance (terminal/unbounded sections use
 * this to switch the page's top filter to their own status, per the
 * preview->drill model). Each section owns its own loading/error/empty
 * state so one slow or failed section never blocks its siblings.
 *
 * `count` is the section's own total (not the page grand total) — omit it
 * to hide the badge (e.g. while still loading).
 */
export default function TableSection({
  title,
  count,
  onViewAll,
  viewAllLabel = 'View all →',
  loading,
  error,
  children,
  ...tableProps
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
          {typeof count === 'number' && (
            <span className="inline-flex min-w-[1.5rem] items-center justify-center rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium tabular-nums text-gray-600 ring-1 ring-inset ring-gray-500/15">
              {count}
            </span>
          )}
        </div>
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

      {error && (
        <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center rounded-lg border border-gray-200 bg-white py-8 shadow-card">
          <Spinner size="md" />
        </div>
      ) : (
        children ?? <Table {...tableProps} />
      )}
    </section>
  );
}
