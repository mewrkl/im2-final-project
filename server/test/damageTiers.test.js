import { describe, it, expect } from 'vitest';
import { DAMAGE_CHARGE_PERCENT, computeDamageCharge } from '../src/shared/damageTiers.js';

// Pure unit tests, no DB round trip — damage.test.js's integration coverage
// sends these figures through a real INSERT into a DECIMAL(10,2) column,
// which rounds on its own regardless of what this function returns. These
// tests isolate computeDamageCharge itself so a rounding regression here is
// caught even though the DB column would quietly mask it end to end.

describe('DAMAGE_CHARGE_PERCENT', () => {
  it('matches the four tiers stated in the Terms & Conditions (client/src/content/terms.jsx)', () => {
    expect(DAMAGE_CHARGE_PERCENT).toEqual({
      Minor: 10,
      Moderate: 30,
      Severe: 60,
      'Total Loss': 100,
    });
  });
});

describe('computeDamageCharge', () => {
  it('exact tier math against a clean replacement cost', () => {
    expect(computeDamageCharge(2500, 'Minor')).toBe(250);
    expect(computeDamageCharge(2500, 'Moderate')).toBe(750);
    expect(computeDamageCharge(2500, 'Severe')).toBe(1500);
    expect(computeDamageCharge(2500, 'Total Loss')).toBe(2500);
  });

  it('rounds to 2dp on a cost that does not divide evenly', () => {
    // 10.01 * 0.60 = 6.006 -> nearest cent is 6.01, not 6.00 or the raw 6.006.
    expect(computeDamageCharge(10.01, 'Severe')).toBe(6.01);
  });

  it('rounds a .xx5 boundary up, not down (classic float trap)', () => {
    // 10.05 * 10% = 1.005 exactly on paper, but 1.005 * 100 evaluates in IEEE
    // 754 to 100.49999999999999 — Math.round on that floors to 1.00 instead
    // of the correct 1.01. computeDamageCharge's `+ Number.EPSILON` guard
    // nudges it back over the boundary.
    expect(computeDamageCharge(10.05, 'Minor')).toBe(1.01);
  });

  it('a 0.00 replacement cost computes to 0 (the unpriced case is handled by the caller, not this function)', () => {
    expect(computeDamageCharge(0, 'Severe')).toBe(0);
  });
});
