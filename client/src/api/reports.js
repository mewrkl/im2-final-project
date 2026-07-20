import { apiFetch } from './client.js';

// start/end are always sent — the report endpoints require both and have no
// server-side default; the optional rental-history filters and the revenue
// granularity are appended only when set. Responses come back verbatim — no
// coercion here (that happens at the chart/tile boundary inside the page).
function buildQuery({ start, end, customer, category, unit, deposit, granularity } = {}) {
  const params = new URLSearchParams();
  params.set('start', start);
  params.set('end', end);
  if (customer) params.set('customer', customer);
  if (category) params.set('category', category);
  if (unit) params.set('unit', unit);
  if (deposit) params.set('deposit', deposit);
  if (granularity) params.set('granularity', granularity);
  return params.toString();
}

export function rentalHistory({ start, end, customer, category, unit, deposit } = {}) {
  return apiFetch(`/reports/rental-history?${buildQuery({ start, end, customer, category, unit, deposit })}`);
}

/** Utilization and maintenance cost per unit and per category, merged server-side. */
export function equipmentPerformance({ start, end } = {}) {
  return apiFetch(`/reports/equipment-performance?${buildQuery({ start, end })}`);
}

/** Deposit rollup + penalty detail in one response. */
export function recovery({ start, end } = {}) {
  return apiFetch(`/reports/recovery?${buildQuery({ start, end })}`);
}

/** granularity is one of day|week|month|year; omitted means day (server default). */
export function revenueByPeriod({ start, end, granularity } = {}) {
  return apiFetch(`/reports/revenue?${buildQuery({ start, end, granularity })}`);
}
