import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.js';

/**
 * Fetches ONE bounded/preview section's rows independently of the shared
 * `usePaginatedList` hook — the "All" grouped views (Workstream D) mount
 * several of these in parallel (one per status/role section), each with its
 * own fixed `pageSize` (operational sections ~100, terminal preview
 * sections ~5) instead of a shared page cursor.
 *
 * A monotonic per-hook-instance request id (same pattern as Reports.jsx's
 * `requestIdRef`) discards a response that resolves after a newer fetch —
 * triggered by this section's own `deps` changing (e.g. a filter above it)
 * — has already superseded it, and an `unmounted` flag on top of that
 * guards a response landing after the section itself was removed from the
 * tree (filter switched away from "All" entirely).
 *
 * `fetcher()` must return the shared `{ rows, total, page, pageSize }`
 * shape. Re-fetches whenever `deps` changes.
 */
export function useSectionList(fetcher, deps, { pageSize = 100, enabled = true } = {}) {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const requestIdRef = useRef(0);

  useEffect(() => {
    // `enabled: false` parks the section without unmounting it — the list
    // pages keep these calls alive while a single filtered table is on
    // screen, and a section that fetched anyway would spend a request per
    // status on rows nobody is looking at. Flipping back to true refetches.
    if (!enabled) return undefined;

    let unmounted = false;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError('');

    fetcherRef
      .current({ page: 1, pageSize })
      .then((result) => {
        if (unmounted || requestIdRef.current !== requestId) return;
        setRows(result.rows);
        setTotal(result.total);
      })
      .catch((err) => {
        if (unmounted || requestIdRef.current !== requestId) return;
        setError(err instanceof ApiError ? err.message : 'Could not load. Please try again.');
      })
      .finally(() => {
        if (unmounted || requestIdRef.current !== requestId) return;
        setLoading(false);
      });

    return () => {
      unmounted = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);

  return { rows, total, loading, error };
}

export default useSectionList;
