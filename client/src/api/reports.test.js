import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as client from './client.js';
import { rentalHistory, equipmentPerformance, recovery, revenueByPeriod } from './reports.js';

vi.mock('./client.js', () => ({
  apiFetch: vi.fn().mockResolvedValue([]),
}));

describe('reports api module', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rentalHistory always sends start/end and appends optional filters only when set', async () => {
    await rentalHistory({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/rental-history?start=2026-04-01&end=2026-07-01');

    await rentalHistory({ start: '2026-04-01', end: '2026-07-01', customer: 5, category: 2, unit: 9 });
    expect(client.apiFetch).toHaveBeenLastCalledWith(
      '/reports/rental-history?start=2026-04-01&end=2026-07-01&customer=5&category=2&unit=9',
    );
  });

  it('rentalHistory appends only the filters that are set', async () => {
    await rentalHistory({ start: '2026-04-01', end: '2026-07-01', category: 3 });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/rental-history?start=2026-04-01&end=2026-07-01&category=3');
  });

  it('equipmentPerformance sends only start/end', async () => {
    await equipmentPerformance({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/equipment-performance?start=2026-04-01&end=2026-07-01');
  });

  it('recovery sends only start/end', async () => {
    await recovery({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/recovery?start=2026-04-01&end=2026-07-01');
  });

  it('revenueByPeriod appends granularity when set', async () => {
    await revenueByPeriod({ start: '2026-04-01', end: '2026-07-01', granularity: 'month' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/revenue?start=2026-04-01&end=2026-07-01&granularity=month');
  });

  it('revenueByPeriod omits granularity when absent, letting the server default to day', async () => {
    // The dashboard's revenue tile deep-links here with a bare range; sending
    // an empty granularity= would 400 rather than falling back.
    await revenueByPeriod({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/revenue?start=2026-04-01&end=2026-07-01');
  });
});
