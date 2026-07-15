import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.js';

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
 */
export function usePaginatedList(fetcher, filters = {}, { pageSize: initialPageSize = 20 } = {}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState(initialPageSize);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  function setPageSize(nextPageSize) {
    setPageSizeState(nextPageSize);
    setPage(1);
  }

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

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
    setLoading(true);
    setError('');
    try {
      const result = await fetcherRef.current({ ...JSON.parse(filtersKey), page, pageSize });
      setRows(result.rows);
      setTotal(result.total);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load. Please try again.');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersKey, page, pageSize]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { page, pageSize, total, rows, loading, error, setPage, setPageSize, reload };
}

export default usePaginatedList;
