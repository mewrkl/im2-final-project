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

/**
 * Accepts a non-empty string, trims it, and enforces a max length. Shared by
 * every module that needs "required, trimmed, bounded" (customers, staff)
 * instead of each controller copy-pasting the same three lines.
 */
export function requiredString(value, field, maxLength) {
  const v = string(value, field).trim();
  if (v.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return v;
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

// Largest value a DECIMAL(10,2) column can hold — every money column in the
// schema uses that type, so values past this bound would error at the DB.
// Exported so a caller needing a different status code than money()'s 400
// (e.g. damage.service.js's 422 business-rule validation) can still share
// this one boundary value instead of re-declaring it.
export const MONEY_MAX = 99999999.99;

/** Accepts a non-negative decimal that fits a DECIMAL(10,2) money column. */
export function money(value, field) {
  const n = decimal(value, field);
  if (n < 0) {
    throw new AppError(400, `${field} must be a non-negative decimal number`);
  }
  if (n > MONEY_MAX) {
    throw new AppError(400, `${field} must be at most ${MONEY_MAX}`);
  }
  return n;
}

/**
 * Accepts a strictly-positive money value (> 0) that fits a DECIMAL(10,2)
 * column. `money()` allows 0; this is for anchors that must not be zero —
 * `replacement_cost` (ADR-0035) drives the derived deposit and the loss/damage
 * charges, so a 0 there silently zeroes all three.
 */
export function positiveMoney(value, field) {
  const n = money(value, field);
  if (n <= 0) {
    throw new AppError(400, `${field} must be greater than 0`);
  }
  return n;
}

/**
 * Accepts a percentage in [0, 100] that fits a DECIMAL(5,2) column (ADR-0013).
 * money() cannot stand in: its bound is the DECIMAL(10,2) money max, so it
 * would accept a 5000% deposit rate.
 */
export function percent(value, field) {
  const n = decimal(value, field);
  if (n < 0 || n > 100) {
    throw new AppError(400, `${field} must be a percentage between 0 and 100`);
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

// Requires a dot-bearing TLD (`x@y.z`) so `a@b` is rejected, without chasing
// full RFC 5322 (ADR-0004: hand-rolled, no regex library).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Accepts an `x@y.z` shape (ADR-0004: hand-rolled, no regex library). */
export function email(value, field) {
  if (typeof value !== 'string' || !EMAIL_RE.test(value.trim())) {
    throw new AppError(400, `${field} must be a valid email address`);
  }
  return value.trim();
}

// Allows digits, spaces, +, -, and parentheses only — the punctuation a PH
// customer might reasonably type around a phone number.
const PHONE_ALLOWED_RE = /^[\d\s+()-]+$/;

/**
 * Accepts a phone number in loose PH-friendly formats (e.g. 09171234567,
 * +63 917 123 4567, (02) 8123-4567): digits, spaces, +, -, and parentheses
 * only, with 7-15 digits once punctuation is stripped (15 = E.164's max).
 * Optionality is the caller's job — call this only when a value is present.
 */
export function phone(value, field) {
  if (typeof value !== 'string' || !PHONE_ALLOWED_RE.test(value.trim())) {
    throw new AppError(400, `${field} must contain only digits, spaces, +, -, and parentheses`);
  }
  const digits = value.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) {
    throw new AppError(400, `${field} must have 7-15 digits`);
  }
  return value.trim();
}

/**
 * Accepts a password string 8-72 chars (72 = bcrypt's input-length limit).
 * Never echoes the value in the thrown message (ADR-0004 / staff module).
 */
export function password(value, field) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 72) {
    throw new AppError(400, `${field} must be 8-72 characters`);
  }
  return value;
}

/**
 * Reference number tied to a Cash/GCash payment method: required (trimmed,
 * <= maxLength) when method is 'GCash'; optional (trimmed, or null) when
 * 'Cash'. Shared by every money-in capture point (checkout deposit, balance
 * settlement, penalty separate payment) so the rule can't drift between them.
 */
export function referenceNo(value, method, field, maxLength = 50) {
  const hasValue = typeof value === 'string' ? value.trim() !== '' : value !== undefined && value !== null;
  if (!hasValue) {
    if (method === 'GCash') {
      throw new AppError(400, `${field} is required when method is GCash`);
    }
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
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
