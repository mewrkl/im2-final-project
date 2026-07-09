// Shared server-side pagination contract (Workstream C). Every paginated
// list endpoint parses page/pageSize through this one function so defaults,
// clamping, and validation errors are identical across modules.

import { AppError } from './AppError.js';

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

/**
 * Parses `{ page, pageSize }` (raw, possibly-undefined query-string values).
 * Omitted -> page 1 / DEFAULT_PAGE_SIZE. Junk (non-integer, <= 0) -> 400.
 * pageSize is silently clamped to MAX_PAGE_SIZE rather than rejected — a
 * caller asking for "too much" is not a malformed request.
 * Returns `{ page, pageSize, limit, offset }` — `limit`/`pageSize` are
 * always equal; `limit`/`offset` are the pair the db layer binds directly
 * into `LIMIT ? OFFSET ?`.
 */
export function parsePagination({ page, pageSize } = {}) {
  let parsedPage = 1;
  if (page !== undefined && page !== null && page !== '') {
    const n = Number(page);
    if (!Number.isInteger(n) || n < 1) {
      throw new AppError(400, 'page must be a positive integer');
    }
    parsedPage = n;
  }

  let parsedPageSize = DEFAULT_PAGE_SIZE;
  if (pageSize !== undefined && pageSize !== null && pageSize !== '') {
    const n = Number(pageSize);
    if (!Number.isInteger(n) || n < 1) {
      throw new AppError(400, 'pageSize must be a positive integer');
    }
    parsedPageSize = Math.min(n, MAX_PAGE_SIZE);
  }

  return {
    page: parsedPage,
    pageSize: parsedPageSize,
    limit: parsedPageSize,
    offset: (parsedPage - 1) * parsedPageSize,
  };
}

export default { parsePagination, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE };
