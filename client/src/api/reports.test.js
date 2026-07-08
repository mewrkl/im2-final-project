import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as client from './client.js';
import {
  rentalHistory,
  equipmentUtilization,
  depositSummary,
  maintenanceCost,
  penaltyCollection,
} from './reports.js';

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

  it('equipmentUtilization sends only start/end', async () => {
    await equipmentUtilization({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/equipment-utilization?start=2026-04-01&end=2026-07-01');
  });

  it('depositSummary sends only start/end', async () => {
    await depositSummary({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/deposit-summary?start=2026-04-01&end=2026-07-01');
  });

  it('maintenanceCost sends only start/end', async () => {
    await maintenanceCost({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/maintenance-cost?start=2026-04-01&end=2026-07-01');
  });

  it('penaltyCollection sends only start/end', async () => {
    await penaltyCollection({ start: '2026-04-01', end: '2026-07-01' });
    expect(client.apiFetch).toHaveBeenCalledWith('/reports/penalty-collection?start=2026-04-01&end=2026-07-01');
  });
});
