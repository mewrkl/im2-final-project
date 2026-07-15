// Shared data table. columns: [{ key, header, render?, align?, nowrap?, width?, truncate? }]
// rowClassName?: (row) => string — optional per-row class hook (e.g. muting a
// terminal-state row); omit and every row renders identically, as before.
// nowrap keeps a short fixed-format value (a date, an id) on one line even in
// a dense, many-column table; omit it and cells wrap as before. Only meaningful
// on width-less columns — a width+truncate column is already one line.
// width (rem, usually a COL token from lib/tableWidths.js): opts the column
// into a fixed track. As soon as ANY column declares a width, the whole table
// switches to table-fixed with a <colgroup> and a computed minWidth (sum of
// widths + FLEX_MIN per width-less column) so narrow viewports horizontal-
// scroll inside the existing wrapper instead of crushing flexible columns.
// truncate defaults to true whenever width is set (false to opt out, e.g. an
// actions column full of buttons that must not be clipped or ellipsized).
// minWidth (rem) overrides the computed table min-width outright.
// No sorting/pagination yet — add it only if a feature actually needs it.
import { FLEX_MIN } from '../lib/tableWidths.js';

export default function Table({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowClassName,
  emptyMessage = 'No records found.',
  minWidth,
}) {
  const hasWidths = columns.some((col) => col.width != null);
  const computedMinWidth = minWidth ?? columns.reduce((sum, col) => sum + (col.width ?? FLEX_MIN), 0);

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white shadow-card">
      <table
        className={hasWidths ? 'w-full table-fixed divide-y divide-gray-200 text-sm' : 'min-w-full divide-y divide-gray-200 text-sm'}
        style={hasWidths ? { minWidth: `${computedMinWidth}rem` } : undefined}
      >
        {hasWidths && (
          <colgroup>
            {columns.map((col) => (
              <col key={col.key} style={col.width != null ? { width: `${col.width}rem` } : undefined} />
            ))}
          </colgroup>
        )}
        <thead className="bg-gray-50">
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className={`px-4 py-3 text-xs font-semibold uppercase tracking-wide text-gray-500 ${
                  col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                }`}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 bg-white">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-10 text-center text-gray-500">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row[rowKey]}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                onKeyDown={
                  onRowClick
                    ? (event) => {
                        if (event.key === 'Enter') {
                          onRowClick(row);
                        } else if (event.key === ' ') {
                          // Prevent the page from scrolling on Space, matching
                          // native button/link behavior.
                          event.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                tabIndex={onRowClick ? 0 : undefined}
                role={onRowClick ? 'button' : undefined}
                className={`${onRowClick ? 'cursor-pointer transition-colors hover:bg-gray-50' : ''} ${rowClassName ? rowClassName(row) : ''}`}
              >
                {columns.map((col) => {
                  const raw = row[col.key];
                  const content = col.render ? col.render(row) : raw;
                  const shouldTruncate = col.truncate ?? col.width != null;
                  // title always derives from the RAW value, never the render
                  // output, and only for string/number raws (never stringify a
                  // React element, never title an undefined/null/object) — so
                  // e.g. a rendered date cell tooltips the raw ISO string.
                  const title = shouldTruncate && (typeof raw === 'string' || typeof raw === 'number') ? String(raw) : undefined;
                  return (
                    <td
                      key={col.key}
                      className={`px-4 py-3 text-gray-800 ${
                        col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                      } ${col.nowrap ? 'whitespace-nowrap' : ''}`}
                    >
                      {shouldTruncate ? (
                        <div className="truncate" title={title}>
                          {content}
                        </div>
                      ) : (
                        content
                      )}
                    </td>
                  );
                })}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
