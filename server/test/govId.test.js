import 'dotenv/config';
import { describe, it, expect, vi } from 'vitest';
import { normalizeGovId, hashGovId, last4 } from '../src/shared/govId.js';

describe('normalizeGovId', () => {
  it('collapses case, spacing, and dashes to the same value', () => {
    expect(normalizeGovId('x99-887766')).toBe('X99887766');
    expect(normalizeGovId('X-99 887766')).toBe('X99887766');
    expect(normalizeGovId('x 99 887766')).toBe('X99887766');
  });
});

describe('last4', () => {
  it('returns the last 4 characters of the normalized number', () => {
    expect(last4('X-99 887766')).toBe('7766');
  });
});

describe('hashGovId', () => {
  it('is deterministic: same input + key -> same hash', () => {
    expect(hashGovId('X-99 887766')).toBe(hashGovId('x99887766'));
  });

  it('produces a 64-char hex string', () => {
    expect(hashGovId('12345678')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes when the key changes', async () => {
    const original = process.env.GOV_ID_HASH_KEY;
    const baseline = hashGovId('12345678');
    try {
      process.env.GOV_ID_HASH_KEY = 'a-completely-different-key';
      // Full module registry reset so config.js re-reads process.env fresh.
      vi.resetModules();
      const { hashGovId: hashWithDifferentKey } = await import('../src/shared/govId.js');
      expect(hashWithDifferentKey('12345678')).not.toBe(baseline);
    } finally {
      process.env.GOV_ID_HASH_KEY = original;
      vi.resetModules();
    }
  });
});
