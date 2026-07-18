import { PAGE_SIZE_OPTIONS } from '../lib/rowsPerPage.js';

// Shared pagination control for the paginated list pages. Renders nothing
// when there is nothing to act on:
//   - no rows at all (total === 0) — the table's own empty state says so;
//   - a single page with no rows-per-page control (Staff's role sections),
//     where the range label alone would only restate the count badge
//     TableSection already renders in the heading, wrapped in an otherwise
//     empty bordered strip.
//
// When the rows-per-page select IS wired up it stays reachable even when
// the current page fits everything on one screen, or a staffer who picks
// 50 on a short list has no way back to 10 (that control living *inside*
// the thing that used to disappear was the bug). Prev/Next and the
// "Page x of y" counter are the only pieces hidden on a single page;
// whenever this renders at all, the range label shows.
//
// Prev/Next read "Previous page"/"Next page" to assistive tech while showing
// the shorter label. A bare "Next" is ambiguous on its own, and the rental
// wizard puts this control on the same screen as its own "Next" step button —
// two buttons with one name, meaning different things. The visible text stays
// short because the surrounding "Page x of y" already supplies the context a
// sighted reader needs; a screen reader gets no such glance.
// `options` overrides the rows-per-page choices for a list whose rows aren't
// the app's standard table rows — the rental wizard's pickers run denser and
// smaller. Overriding it only makes sense alongside `persist: false`, since
// the persisted value is one app-wide key validated against PAGE_SIZE_OPTIONS:
// a size outside that list could be written by one screen and then read back
// as "not set" by every other.
export default function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  options = PAGE_SIZE_OPTIONS,
}) {
  const totalPages = Math.max(Math.ceil(total / pageSize), 1);
  const showNav = totalPages > 1;

  if (total <= 0 || (!showNav && !onPageSizeChange)) {
    return null;
  }

  const rangeStart = (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(page * pageSize, total);

  return (
    <div className="flex flex-col gap-3 border-t border-gray-100 pt-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-gray-500 tabular-nums">
          {rangeStart}–{rangeEnd} of {total}
        </p>
        {onPageSizeChange && (
          <label className="flex items-center gap-1.5 text-sm text-gray-500">
            <span>Rows per page</span>
            <select
              value={pageSize}
              onChange={(event) => onPageSizeChange(Number(event.target.value))}
              aria-label="Rows per page"
              className="rounded-md border border-gray-300 bg-white py-1 pl-2 pr-6 text-sm text-gray-700 focus-visible:border-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500"
            >
              {options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {showNav && (
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400"
          >
            Prev
          </button>
          <span className="text-sm text-gray-600 tabular-nums">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            aria-label="Next page"
            className="rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
