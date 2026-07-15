import 'dotenv/config';
import { describe, it, expect } from 'vitest';
import { assertAdminRemains } from '../src/services/staff.service.js';

// Pure boundary-logic coverage for the last-admin invariant — no database,
// no HTTP, fully deterministic. The DB-integration behavior (the row lock
// that makes concurrent callers race-safe) is covered separately in
// staff.test.js via a rolled-back transaction; this file is only about
// getting the counting arithmetic itself right.

describe('assertAdminRemains', () => {
  it('allows reducing two active admins to one', () => {
    expect(() => assertAdminRemains([1, 2], 1, false)).not.toThrow();
  });

  it('rejects reducing the sole active admin to zero', () => {
    expect(() => assertAdminRemains([1], 1, false)).toThrow();
    try {
      assertAdminRemains([1], 1, false);
      throw new Error('expected assertAdminRemains to throw');
    } catch (err) {
      expect(err.status).toBe(422);
      expect(err.message).toMatch(/active Administrator/i);
    }
  });

  it('never decrements for a target that is not in the active-admin set (cannot false-trigger)', () => {
    // e.g. demoting/deactivating someone who is already Staff, or already
    // inactive — they were never counted, so removing them changes nothing.
    expect(() => assertAdminRemains([1], 99, false)).not.toThrow();
    expect(() => assertAdminRemains([], 99, false)).toThrow(); // already zero regardless of target
  });

  it('never decrements for a target that stays an active admin after the change', () => {
    // Promotion (Staff -> Administrator) or reactivation of an admin: the
    // target may or may not already be counted, but `staysActiveAdmin`
    // being true means the post-change state still counts it.
    expect(() => assertAdminRemains([1], 1, true)).not.toThrow();
    expect(() => assertAdminRemains([1], 2, true)).not.toThrow();
  });

  it('rejects on an empty active-admin set regardless of target', () => {
    expect(() => assertAdminRemains([], 1, false)).toThrow();
    try {
      assertAdminRemains([], 1, false);
      throw new Error('expected assertAdminRemains to throw');
    } catch (err) {
      expect(err.status).toBe(422);
    }
  });

  it('allows a larger active-admin set to shrink by one', () => {
    expect(() => assertAdminRemains([1, 2, 3], 2, false)).not.toThrow();
  });
});
