// Gov-ID handling helpers (decision D1 — see docs/prd/project.md).
// Pure functions, no DB access: the full number is accepted in-flight only
// and must never be persisted or logged by any caller of this module.

import { createHmac } from 'crypto';
import config from '../config.js';

/**
 * Normalizes a gov-ID number for comparison/hashing: uppercase, strip every
 * non-alphanumeric character. Lets "123-456 789" and "123456789" collapse to
 * the same identity for duplicate detection and search.
 */
export function normalizeGovId(number) {
  return String(number).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Keyed HMAC-SHA-256 (hex, 64 chars) of the normalized number, keyed with
 * GOV_ID_HASH_KEY (a pepper). Keyed rather than a plain hash because a gov-ID
 * number space is small and structured — an unkeyed hash would be
 * brute-forceable offline.
 */
export function hashGovId(number) {
  const normalized = normalizeGovId(number);
  return createHmac('sha256', config.govIdHashKey).update(normalized).digest('hex');
}

/** Last 4 characters of the normalized number, for masked display. */
export function last4(number) {
  const normalized = normalizeGovId(number);
  return normalized.slice(-4);
}

export default { normalizeGovId, hashGovId, last4 };
