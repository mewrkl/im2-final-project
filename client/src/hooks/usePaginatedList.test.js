import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { usePaginatedList } from './usePaginatedList.js';
import { ApiError } from '../api/client.js';

const STORAGE_KEY = 'ggf.rowsPerPage';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Hands out one externally-settleable promise per call, so a test can
// finish request 2 before request 1 and reproduce the out-of-order arrival
// a real network produces when a page or filter changes mid-flight. Calls
// past `count` park forever rather than resolving undefined, which would
// trip the catch with a TypeError and look like the failure under test.
function controlledFetcher(count) {
  const pending = Array.from({ length: count }, () => deferred());
  const fetcher = vi.fn();
  pending.forEach((d) => fetcher.mockReturnValueOnce(d.promise));
  fetcher.mockReturnValue(new Promise(() => {}));
  return { fetcher, pending };
}

function renderList(fetcher) {
  return renderHook(() => usePaginatedList(fetcher, { status: 'Held' }, { pageSize: 20 }));
}

// Drives the hook to two in-flight requests: the initial fetch, then a
// second triggered by paging. Neither has settled when this returns.
async function twoInFlight() {
  const { fetcher, pending } = controlledFetcher(2);
  const { result } = renderList(fetcher);
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));

  act(() => {
    result.current.setPage(2);
  });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));

  return { result, pending };
}

describe('usePaginatedList request-id guard', () => {
  it('discards a stale response that resolves after a newer request', async () => {
    const { result, pending } = await twoInFlight();

    await act(async () => {
      pending[1].resolve({ rows: [{ id: 'fresh' }], total: 1, page: 2, pageSize: 20 });
    });
    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'fresh' }]));

    await act(async () => {
      pending[0].resolve({ rows: [{ id: 'stale' }], total: 99, page: 1, pageSize: 20 });
    });

    expect(result.current.rows).toEqual([{ id: 'fresh' }]);
    expect(result.current.total).toBe(1);
  });

  it('does not paint the error banner when a superseded request rejects after a newer one succeeded', async () => {
    const { result, pending } = await twoInFlight();

    await act(async () => {
      pending[1].resolve({ rows: [{ id: 'fresh' }], total: 1, page: 2, pageSize: 20 });
    });
    await waitFor(() => expect(result.current.rows).toEqual([{ id: 'fresh' }]));

    await act(async () => {
      pending[0].reject(new ApiError(500, 'Server exploded'));
    });

    expect(result.current.error).toBe('');
    expect(result.current.rows).toEqual([{ id: 'fresh' }]);
  });

  it('keeps loading true when a stale response lands while a newer request is still in flight', async () => {
    const { result, pending } = await twoInFlight();

    // Request 1 finishes; request 2 has not. Clearing the spinner here
    // would claim the newer request is done when it is still running.
    await act(async () => {
      pending[0].resolve({ rows: [{ id: 'stale' }], total: 99, page: 1, pageSize: 20 });
    });

    expect(result.current.loading).toBe(true);
    expect(result.current.rows).toEqual([]);
  });
});

describe('usePaginatedList rows-per-page persistence', () => {
  function renderWith(options) {
    const fetcher = vi.fn().mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 20 });
    const view = renderHook(() => usePaginatedList(fetcher, { status: 'Held' }, options));
    return { fetcher, ...view };
  }

  it('starts at a remembered page size and asks the server for it', async () => {
    window.localStorage.setItem(STORAGE_KEY, '50');
    const { result, fetcher } = renderWith({ persist: true });

    expect(result.current.pageSize).toBe(50);
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 50 })));
  });

  it('remembers a new choice for the next page that opts in', async () => {
    const { result } = renderWith({ persist: true });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setPageSize(10);
    });

    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('10');
  });

  it('falls back to its own page size when the remembered value is not one the select offers', async () => {
    window.localStorage.setItem(STORAGE_KEY, '999');
    const { result, fetcher } = renderWith({ pageSize: 20, persist: true });

    expect(result.current.pageSize).toBe(20);
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 20 })));
  });

  // Staff's sections have no rows-per-page control, so they must not inherit
  // a size the operator cannot see or change from that screen. This is the
  // test that stops `persist` being "simplified" into always-on later.
  it('ignores a remembered value when the caller did not opt in', async () => {
    window.localStorage.setItem(STORAGE_KEY, '50');
    const { result, fetcher } = renderWith({ pageSize: 20 });

    expect(result.current.pageSize).toBe(20);
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.objectContaining({ pageSize: 20 })));
  });

  it('does not write through when the caller did not opt in', async () => {
    const { result } = renderWith({ pageSize: 20 });
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      result.current.setPageSize(50);
    });

    expect(result.current.pageSize).toBe(50);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });
});
