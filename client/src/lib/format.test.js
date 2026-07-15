import { describe, it, expect, afterEach, vi } from 'vitest';
import { todayIso } from './format';

afterEach(() => {
  vi.useRealTimers();
});

describe('todayIso', () => {
  // Regression guard. todayIso() previously used toISOString(), which is UTC.
  // Inventory's acquired-date field uses it as a max= bound AND blocks submit
  // on it, so a UTC-derived "today" made the form refuse a unit acquired today
  // for the first eight hours of every PHT day — on a date the server's
  // CURDATE() accepts. The two cases below straddle local midnight from both
  // sides, so between them they fail under toISOString() on any machine whose
  // UTC offset is non-zero, in either direction. (At exactly UTC+0 both pass,
  // because there the bug genuinely does not exist.)
  //
  // new Date(y, m, d, h) builds a LOCAL wall-clock instant on any machine, so
  // these are deterministic everywhere and never flake.

  it('reports the local date in the early morning, when UTC is still on yesterday', () => {
    // 03:00 local. East of UTC (e.g. PHT, UTC+8) this instant is still
    // 2026-07-14 in UTC — the window that broke the acquired-date gate.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 15, 3, 0, 0));

    expect(todayIso()).toBe('2026-07-15');
  });

  it('reports the local date late at night, when UTC has already rolled over', () => {
    // 22:00 local. West of UTC this instant is already 2026-07-16 in UTC.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 15, 22, 0, 0));

    expect(todayIso()).toBe('2026-07-15');
  });

  it('zero-pads single-digit months and days', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 5, 12, 0, 0));

    expect(todayIso()).toBe('2026-01-05');
  });
});
