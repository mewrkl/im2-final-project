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

  it('rounds a half-cent boundary up, not down (classic float trap)', () => {
    // Every one of these is a .xx5 boundary on paper. Multiplying the decimal
    // value directly rounds the first three DOWN a cent, because the costs are
    // stored just under their written value (21.35 -> 21.349999999999998).
    // Computing in integer cents is what keeps them honest.
    expect(computeDamageCharge(21.35, 'Minor')).toBe(2.14); // 2.135
    expect(computeDamageCharge(7.25, 'Moderate')).toBe(2.18); // 2.175
    expect(computeDamageCharge(16.65, 'Moderate')).toBe(5.0); // 4.995
    expect(computeDamageCharge(10.05, 'Minor')).toBe(1.01); // 1.005
  });

  it('a 0.00 replacement cost computes to 0 (the unpriced case is handled by the caller, not this function)', () => {
    expect(computeDamageCharge(0, 'Severe')).toBe(0);
  });
});
