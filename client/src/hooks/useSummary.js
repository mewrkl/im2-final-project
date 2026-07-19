import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.js';

/**
 * Fetches ONE summary payload (the /api/<resource>/summary endpoints) for a
 * list page's overview state. `useSectionList` minus the
 * `{ rows, total, page, pageSize }` shape assumption — the fetcher may
 * resolve to any object, exposed verbatim as `data`.
 *
 * Same stale-response discipline as useSectionList: a monotonic
 * per-hook-instance request id discards a response superseded by a newer
 * fetch (deps changed), and an `unmounted` flag guards a response landing
 * after the summary view was switched away entirely.
 */
export function useSummary(fetcher, deps = []) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const requestIdRef = useRef(0);

  useEffect(() => {
    let unmounted = false;
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError('');

    fetcherRef
      .current()
      .then((result) => {
        if (unmounted || requestIdRef.current !== requestId) return;
        setData(result);
      })
      .catch((err) => {
        if (unmounted || requestIdRef.current !== requestId) return;
        setError(err instanceof ApiError ? err.message : 'Could not load the summary. Please try again.');
      })
      .finally(() => {
        if (unmounted || requestIdRef.current !== requestId) return;
        setLoading(false);
      });

    return () => {
      unmounted = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, loading, error };
}

export default useSummary;
