import { apiFetch } from './client.js';

// start/end are always sent — the report endpoints require both and have no
// server-side default; the optional rental-history filters are appended
// only when set. Responses come back verbatim — no coercion here (that
// happens at the chart/tile boundary inside the page).
function buildQuery({ start, end, customer, category, unit } = {}) {
  const params = new URLSearchParams();
  params.set('start', start);
  params.set('end', end);
  if (customer) params.set('customer', customer);
  if (category) params.set('category', category);
  if (unit) params.set('unit', unit);
  return params.toString();
}

export function rentalHistory({ start, end, customer, category, unit } = {}) {
  return apiFetch(`/reports/rental-history?${buildQuery({ start, end, customer, category, unit })}`);
}

export function equipmentUtilization({ start, end } = {}) {
  return apiFetch(`/reports/equipment-utilization?${buildQuery({ start, end })}`);
}

export function depositSummary({ start, end } = {}) {
  return apiFetch(`/reports/deposit-summary?${buildQuery({ start, end })}`);
}

export function maintenanceCost({ start, end } = {}) {
  return apiFetch(`/reports/maintenance-cost?${buildQuery({ start, end })}`);
}

export function penaltyCollection({ start, end } = {}) {
  return apiFetch(`/reports/penalty-collection?${buildQuery({ start, end })}`);
}

export function revenueByDay({ start, end } = {}) {
  return apiFetch(`/reports/revenue-by-day?${buildQuery({ start, end })}`);
}
