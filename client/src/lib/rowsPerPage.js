// Single source of truth for the rows-per-page choice: the options
// Pagination's select renders, and the persistence usePaginatedList reads.
//
// One app-wide key, not one per page: a staffer who picks 50 means "show me
// more rows", not "…on this screen only".
//
// Every read is validated against PAGE_SIZE_OPTIONS. A hand-edited or
// corrupted value must never reach the server: parsePagination() answers a
// non-integer or < 1 pageSize with a 400 and silently clamps anything above
// 100, so an unvalidated read is either a dead list page or a quietly wrong
// one. Anything unrecognised is treated as "not set". Number() + the
// allowlist is the whole validator — '' becomes 0 and 'abc' becomes NaN,
// and neither is in the list.
//
// Every access is try/catch-wrapped, reads included: localStorage throws on
// *access*, not just on write, in Safari private mode and wherever site
// data is blocked. Remembering a preference must never break a list.

export const PAGE_SIZE_OPTIONS = [10, 20, 50];
export const DEFAULT_PAGE_SIZE = 10;

const STORAGE_KEY = 'ggf.rowsPerPage';

export function readRowsPerPage() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === null) return null;
    const parsed = Number(stored);
    return PAGE_SIZE_OPTIONS.includes(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeRowsPerPage(pageSize) {
  if (!PAGE_SIZE_OPTIONS.includes(pageSize)) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, String(pageSize));
  } catch {
    // Storage unavailable or full. The choice still applies for this
    // session; only "remembered next time" is lost.
  }
}

export default { PAGE_SIZE_OPTIONS, DEFAULT_PAGE_SIZE, readRowsPerPage, writeRowsPerPage };
