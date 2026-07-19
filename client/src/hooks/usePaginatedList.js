import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.js';
import { DEFAULT_PAGE_SIZE, readRowsPerPage, writeRowsPerPage } from '../lib/rowsPerPage.js';

/**
 * Encapsulates a server-paginated list fetch against the shared
 * `{ rows, total, page, pageSize }` response shape.
 *
 * `fetcher(params)` is called with `{ ...filters, page, pageSize }` and must
 * return that shape — every `client/src/api/*.js` list function does after
 * Workstream C. `fetcher` is read through a ref, so an inline (unmemoized)
 * arrow function passed by the caller is safe and won't cause extra fetches.
 *
 * `filters` is a plain object (status/search/etc.) — changing any value in
 * it resets the page back to 1, mirroring how every list page already reset
 * implicitly by refetching on filter change.
 *
 * `pageSize` is the initial rows-per-page; the returned `setPageSize` lets a
 * caller wire up Pagination's rows-per-page control — changing it resets
 * back to page 1 too (the same "the filter changed under you" reasoning:
 * whatever page 3 meant at 20/page is meaningless at 50/page).
 *
 * `persist` remembers that choice app-wide, across navigation and reload.
 * It is opt-in rather than automatic because it is only coherent for a list
 * that actually renders the control: Staff's sections dropped their select,
 * so they must stay at the page size they ask for instead of inheriting one
 * the operator can neither see nor change from that screen.
 *
 * A monotonic request id (the same pattern as `useSectionList`) discards a
 * response that a newer fetch has already superseded — without it the last
 * response to *arrive* wins rather than the last one *requested*, so
 * switching from a slow filter to a fast one paints the slow one's rows
 * under the fast one's label. All three state writes are guarded: a stale
 * rejection must not paint the error banner over rows that loaded fine,
 * and a stale settle must not clear the spinner a newer request is still
 * showing.
 *
 * Deliberately no "is mounted" ref alongside it. `useSectionList` carries
 * an effect-local `unmounted` flag, but this hook cannot copy that — its
 * `reload` is also called directly by pages after a mutation, outside any
 * effect closure — and the instance-level ref that would replace it is a
 * trap: StrictMode dev-mounts, cleans up, then remounts, so a ref cleared
 * by that cleanup stays false forever and silently discards every
 * response, leaving every list page spinning in dev while the suite stays
 * green. It would also buy nothing, since React no-ops a setState on an
 * unmounted component and the request id already drops stale responses.
 */
export function usePaginatedList(
  fetcher,
  filters = {},
  { pageSize: initialPageSize = DEFAULT_PAGE_SIZE, persist = false, enabled = true } = {}
) {
  const [page, setPage] = useState(1);
  // Lazy initializer: reads storage once on mount, not on every render.
  const [pageSize, setPageSizeState] = useState(() =>
    persist ? readRowsPerPage() ?? initialPageSize : initialPageSize
  );
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  function setPageSize(nextPageSize) {
    setPageSizeState(nextPageSize);
    setPage(1);
    if (persist) writeRowsPerPage(nextPageSize);
  }

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const requestIdRef = useRef(0);

  const filtersKey = JSON.stringify(filters);
  const prevFiltersKeyRef = useRef(filtersKey);

  // Filters changed since the last render -> reset to page 1. Doesn't fetch
  // itself; the effect below reacts to the resulting `page` change.
  useEffect(() => {
    if (prevFiltersKeyRef.current !== filtersKey) {
      prevFiltersKeyRef.current = filtersKey;
      setPage(1);
    }
  }, [filtersKey]);

  const reload = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError('');
    try {
      const result = await fetcherRef.current({ ...JSON.parse(filtersKey), page, pageSize });
      if (requestIdRef.current !== requestId) return;
      setRows(result.rows);
      setTotal(result.total);
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      setError(err instanceof ApiError ? err.message : 'Could not load. Please try again.');
    } finally {
      // An early `return` above still runs this block, so re-check rather
      // than clearing outright: a superseded response must not switch off
      // the spinner the newer request is still showing.
      if (requestIdRef.current === requestId) {
        setLoading(false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, page, pageSize]);

  // `enabled: false` parks the hook without unmounting it — the list pages
  // keep this call alive while their grouped "All" view is on screen, and a
  // hook that fetched anyway would issue an UNFILTERED full-list query on
  // every landing whose rows are never rendered. Flipping back to true
  // refetches, because `reload`'s identity is already keyed to the filters.
  // Defaults to true, so every other caller is unaffected.
  useEffect(() => {
    if (enabled) reload();
  }, [reload, enabled]);

  return { page, pageSize, total, rows, loading, error, setPage, setPageSize, reload };
}

export default usePaginatedList;
