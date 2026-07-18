import { useMemo, useState } from 'react';
import { DEFAULT_PAGE_SIZE, readRowsPerPage, writeRowsPerPage } from '../lib/rowsPerPage.js';

/**
 * Pages through an array the caller already holds, for a list the server hands
 * over whole.
 *
 * The counterpart to `usePaginatedList`, which owns the fetch and asks the
 * server for one page at a time. The report endpoints have no page/pageSize
 * params and return the entire range in one response, deliberately: the CSV
 * export and the printed report both need every row, so a paged fetch would
 * mean a second, unpaged request to build either of them. Slicing on the
 * client keeps one response as the single source of truth for all three
 * consumers.
 *
 * `persist` defaults to true — the opposite of `usePaginatedList`, whose
 * callers include the rental wizard's two pickers, where persistence is
 * incoherent (one app-wide key, two controls on one screen, each overwriting
 * the other). Here only one paginated table is ever on screen at a time, so
 * the rows-per-page choice behaves as it does on every list page: app-wide.
 *
 * `page` is returned clamped, not stored clamped. A caller can hold page 30 of
 * a 300-row report and re-render against 12 rows without a rendered empty page
 * or a corrective effect that flashes one first. In this page's actual flow
 * the question is moot — Reports nulls `data` on every load, so the view (and
 * this hook with it) unmounts and remounts with fresh state whenever the tab or
 * the filters change — but a derived clamp costs one Math.min and holds even if
 * that stops being true.
 */
export function useClientPagination(rows, { pageSize: initialPageSize = DEFAULT_PAGE_SIZE, persist = true } = {}) {
  const [page, setPage] = useState(1);
  // Lazy initializer: reads storage once on mount, not on every render.
  const [pageSize, setPageSizeState] = useState(() =>
    persist ? readRowsPerPage() ?? initialPageSize : initialPageSize,
  );

  function setPageSize(nextPageSize) {
    setPageSizeState(nextPageSize);
    // Whatever page 3 pointed at under 20/page means nothing under 50/page.
    setPage(1);
    if (persist) writeRowsPerPage(nextPageSize);
  }

  const total = rows.length;
  const totalPages = Math.max(Math.ceil(total / pageSize), 1);
  const safePage = Math.min(page, totalPages);

  const pageRows = useMemo(
    () => rows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [rows, safePage, pageSize],
  );

  return { page: safePage, pageSize, total, pageRows, setPage, setPageSize };
}

export default useClientPagination;
