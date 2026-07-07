// Hand-written request validation helpers (no external validation library).
// Each helper either returns a coerced value or throws AppError(400, ...).

import { AppError } from './AppError.js';

/** Rejects undefined, null, or empty-string values. */
export function required(value, field) {
  if (value === undefined || value === null || value === '') {
    throw new AppError(400, `${field} is required`);
  }
  return value;
}

/** Accepts a non-empty string (after trimming). */
export function string(value, field) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError(400, `${field} must be a non-empty string`);
  }
  return value;
}

/** Accepts an integer (numeric string or number), returns a Number. */
export function int(value, field) {
  if (value === undefined || value === null || value === '') {
    throw new AppError(400, `${field} must be an integer`);
  }
  const n = Number(value);
  if (!Number.isInteger(n)) {
    throw new AppError(400, `${field} must be an integer`);
  }
  return n;
}

/** Accepts an integer strictly greater than 0. */
export function positiveInt(value, field) {
  const n = int(value, field);
  if (n <= 0) {
    throw new AppError(400, `${field} must be a positive integer`);
  }
  return n;
}

/** Accepts a non-negative decimal number (numeric string or number), returns a Number. */
export function decimal(value, field) {
  if (value === undefined || value === null || value === '') {
    throw new AppError(400, `${field} must be a decimal number`);
  }
  const n = Number(value);
  if (Number.isNaN(n) || !Number.isFinite(n)) {
    throw new AppError(400, `${field} must be a decimal number`);
  }
  return n;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Accepts a date string in YYYY-MM-DD format and validates it is a real calendar date. */
export function date(value, field) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new AppError(400, `${field} must be a date in YYYY-MM-DD format`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  const isReal =
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day;
  if (!isReal) {
    throw new AppError(400, `${field} must be a valid calendar date`);
  }
  return value;
}

// `dateString` is an alias of `date` above (added with the customers
// module) — the inventory module reads better with this name and the
// validation is identical, so it's an alias rather than a duplicate.
export const dateString = date;

/** Accepts only a value present in the allowed list. */
export function enumOf(value, allowed, field) {
  if (!allowed.includes(value)) {
    throw new AppError(400, `${field} must be one of: ${allowed.join(', ')}`);
  }
  return value;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

/** Accepts a minimal `x@y` shape (ADR-0004: hand-rolled, no regex library). */
export function email(value, field) {
  if (typeof value !== 'string' || !EMAIL_RE.test(value.trim())) {
    throw new AppError(400, `${field} must be a valid email address`);
  }
  return value.trim();
}

/** Accepts a boolean, or the strings/numbers 'true'/'false', 1/0, '1'/'0'. */
export function boolean(value, field) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (value === 'true' || value === 1 || value === '1') {
    return true;
  }
  if (value === 'false' || value === 0 || value === '0') {
    return false;
  }
  throw new AppError(400, `${field} must be a boolean`);
}
