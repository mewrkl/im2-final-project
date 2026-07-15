import { describe, it, expect, vi, afterEach } from 'vitest';
import { readRowsPerPage, writeRowsPerPage, PAGE_SIZE_OPTIONS } from './rowsPerPage.js';

const STORAGE_KEY = 'ggf.rowsPerPage';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('rowsPerPage storage', () => {
  it('round-trips a supported page size', () => {
    writeRowsPerPage(50);
    expect(readRowsPerPage()).toBe(50);
  });

  it('reads null when nothing has been stored', () => {
    expect(readRowsPerPage()).toBeNull();
  });

  // The server 400s on a non-integer/< 1 pageSize and silently clamps above
  // 100, so an unrecognised stored value must read as "not set" rather than
  // reach the wire.
  it.each(['999', '0', '-10', 'abc', '', '20.5'])('treats the unsupported stored value %o as not set', (stored) => {
    window.localStorage.setItem(STORAGE_KEY, stored);
    expect(readRowsPerPage()).toBeNull();
  });

  it('refuses to store a page size the select cannot offer', () => {
    writeRowsPerPage(999);
    expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('stores every option the select offers', () => {
    PAGE_SIZE_OPTIONS.forEach((option) => {
      writeRowsPerPage(option);
      expect(readRowsPerPage()).toBe(option);
    });
  });

  // Safari private mode and blocked site data throw on access itself, not
  // just on write — a remembered preference must never break a list.
  it('reads null instead of throwing when storage access is denied', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError: access denied');
    });
    expect(() => readRowsPerPage()).not.toThrow();
    expect(readRowsPerPage()).toBeNull();
  });

  it('swallows a write failure rather than breaking the caller', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => writeRowsPerPage(50)).not.toThrow();
  });
});
