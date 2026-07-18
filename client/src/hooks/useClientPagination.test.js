import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, beforeEach } from 'vitest';
import { useClientPagination } from './useClientPagination.js';

const STORAGE_KEY = 'ggf.rowsPerPage';

function makeRows(count) {
  return Array.from({ length: count }, (_, i) => ({ id: i + 1 }));
}

describe('useClientPagination', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('slices the rows the caller holds down to the current page', () => {
    const rows = makeRows(25);
    const { result } = renderHook(() => useClientPagination(rows));

    expect(result.current.total).toBe(25);
    expect(result.current.pageRows).toHaveLength(10);
    expect(result.current.pageRows[0]).toEqual({ id: 1 });

    act(() => result.current.setPage(3));
    // Last page is the remainder, not a padded 10.
    expect(result.current.pageRows).toEqual([{ id: 21 }, { id: 22 }, { id: 23 }, { id: 24 }, { id: 25 }]);
  });

  it('changing rows-per-page returns to page 1', () => {
    const { result } = renderHook(() => useClientPagination(makeRows(60)));

    act(() => result.current.setPage(4));
    expect(result.current.page).toBe(4);

    act(() => result.current.setPageSize(50));
    expect(result.current.page).toBe(1);
    expect(result.current.pageRows).toHaveLength(50);
  });

  it('persists the rows-per-page choice app-wide, and reads it back on the next mount', () => {
    const first = renderHook(() => useClientPagination(makeRows(60)));
    act(() => first.result.current.setPageSize(20));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('20');

    // Every load of a report unmounts the view and mounts it again; the choice
    // has to survive that, which is the whole reason it lives in storage.
    const second = renderHook(() => useClientPagination(makeRows(60)));
    expect(second.result.current.pageSize).toBe(20);
  });

  it('honours persist: false, leaving the shared key untouched', () => {
    window.localStorage.setItem(STORAGE_KEY, '50');
    const { result } = renderHook(() => useClientPagination(makeRows(60), { pageSize: 10, persist: false }));

    expect(result.current.pageSize).toBe(10);
    act(() => result.current.setPageSize(20));
    expect(window.localStorage.getItem(STORAGE_KEY)).toBe('50');
  });

  it('clamps a page that the current row count can no longer reach', () => {
    const { result, rerender } = renderHook(({ rows }) => useClientPagination(rows), {
      initialProps: { rows: makeRows(300) },
    });

    act(() => result.current.setPage(30));
    expect(result.current.page).toBe(30);

    // A narrower filter lands: page 30 no longer exists. The hook reports the
    // last real page rather than an empty one.
    rerender({ rows: makeRows(12) });
    expect(result.current.page).toBe(2);
    expect(result.current.pageRows).toEqual([{ id: 11 }, { id: 12 }]);
  });

  it('reports page 1 of an empty list rather than page 0', () => {
    const { result } = renderHook(() => useClientPagination([]));

    expect(result.current.page).toBe(1);
    expect(result.current.total).toBe(0);
    expect(result.current.pageRows).toEqual([]);
  });
});
