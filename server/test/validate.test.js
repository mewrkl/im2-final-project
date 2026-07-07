import { describe, it, expect } from 'vitest';
import {
  required,
  string,
  int,
  positiveInt,
  decimal,
  money,
  date,
  dateString,
  enumOf,
  boolean,
  password,
} from '../src/shared/validate.js';
import { AppError } from '../src/shared/AppError.js';

function expectAppError400(fn) {
  try {
    fn();
    throw new Error('expected fn to throw');
  } catch (err) {
    expect(err).toBeInstanceOf(AppError);
    expect(err.status).toBe(400);
  }
}

describe('validate.required', () => {
  it('passes a non-empty value through', () => {
    expect(required('x', 'field')).toBe('x');
  });
  it('rejects undefined', () => {
    expectAppError400(() => required(undefined, 'field'));
  });
});

describe('validate.string', () => {
  it('passes a non-empty string through', () => {
    expect(string('hello', 'field')).toBe('hello');
  });
  it('rejects a number', () => {
    expectAppError400(() => string(42, 'field'));
  });
});

describe('validate.int', () => {
  it('coerces a numeric string to an integer', () => {
    expect(int('42', 'field')).toBe(42);
  });
  it('rejects a non-integer', () => {
    expectAppError400(() => int('4.5', 'field'));
  });
});

describe('validate.positiveInt', () => {
  it('passes a positive integer through', () => {
    expect(positiveInt('5', 'field')).toBe(5);
  });
  it('rejects zero', () => {
    expectAppError400(() => positiveInt(0, 'field'));
  });
});

describe('validate.decimal', () => {
  it('coerces a numeric string to a number', () => {
    expect(decimal('12.50', 'field')).toBe(12.5);
  });
  it('rejects a non-numeric string', () => {
    expectAppError400(() => decimal('abc', 'field'));
  });
});

describe('validate.money', () => {
  it('passes a non-negative amount through', () => {
    expect(money('150.00', 'field')).toBe(150);
  });
  it('rejects a negative amount', () => {
    expectAppError400(() => money(-1, 'field'));
  });
  it('rejects an amount past the DECIMAL(10,2) bound', () => {
    expectAppError400(() => money(100000000, 'field'));
  });
});

describe('validate.date', () => {
  it('accepts a valid YYYY-MM-DD date', () => {
    expect(date('2026-07-07', 'field')).toBe('2026-07-07');
  });
  it('rejects an invalid calendar date', () => {
    expectAppError400(() => date('2026-02-30', 'field'));
  });
});

describe('validate.dateString', () => {
  it('accepts a valid YYYY-MM-DD date', () => {
    expect(dateString('2026-01-01', 'field')).toBe('2026-01-01');
  });
  it('rejects a malformed string', () => {
    expectAppError400(() => dateString('01/01/2026', 'field'));
  });
  it('rejects an impossible calendar date', () => {
    expectAppError400(() => dateString('2024-02-30', 'field'));
  });
});

describe('validate.enumOf', () => {
  it('accepts a value in the allowed list', () => {
    expect(enumOf('Cash', ['Cash', 'GCash'], 'field')).toBe('Cash');
  });
  it('rejects a value not in the allowed list', () => {
    expectAppError400(() => enumOf('Bitcoin', ['Cash', 'GCash'], 'field'));
  });
});

describe('validate.boolean', () => {
  it('accepts a real boolean', () => {
    expect(boolean(true, 'field')).toBe(true);
  });
  it('rejects a non-boolean-like string', () => {
    expectAppError400(() => boolean('yes', 'field'));
  });
});

describe('validate.password', () => {
  it('accepts a valid 8-72 char password', () => {
    expect(password('password1', 'password')).toBe('password1');
  });
  it('rejects a 7-char password', () => {
    expectAppError400(() => password('short12', 'password'));
  });
  it('rejects a 73-char password (over bcrypt\'s input limit)', () => {
    expectAppError400(() => password('a'.repeat(73), 'password'));
  });
  it('rejects an empty string', () => {
    expectAppError400(() => password('', 'password'));
  });
  it('never echoes the value in the thrown message', () => {
    try {
      password('short12', 'password');
      throw new Error('expected fn to throw');
    } catch (err) {
      expect(err.message).not.toContain('short12');
    }
  });
});
