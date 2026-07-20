import { apiFetch } from './client.js';

/**
 * Returns `{ rows, total, page, pageSize }`. `status` and `settlement`
 * are mutually exclusive filters (the server rejects the combination) —
 * settlement partitions CLOSED rentals by deposit state
 * (unsettled | balance_owed | completed).
 */
export function listRentals({ status, settlement, customer, search, condition, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (settlement) params.set('settlement', settlement);
  if (customer) params.set('customer', customer);
  if (search) params.set('search', search);
  // Return-condition facet (Good/Damaged/Lost) — AND-combines with the others.
  if (condition) params.set('condition', condition);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/rentals${query ? `?${query}` : ''}`);
}

/** Returns `{ rows, total, page, pageSize }` — paginated and searchable same as `listRentals`. */
export function listOverdueRentals({ page, pageSize, search } = {}) {
  const params = new URLSearchParams();
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  if (search) params.set('search', search);
  const query = params.toString();
  return apiFetch(`/rentals/overdue${query ? `?${query}` : ''}`);
}

/**
 * Returns `{ by_status, settlement, max_days_overdue, started_30d }` —
 * by_status zero-filled over the whole enum; settlement carries the three
 * closed-rental slices with their money figures.
 */
export function getRentalsSummary() {
  return apiFetch('/rentals/summary');
}

export function getRental(id) {
  return apiFetch(`/rentals/${id}`);
}

export function createRental(payload) {
  return apiFetch('/rentals', { method: 'POST', body: payload });
}

export function returnRental(id, payload) {
  return apiFetch(`/rentals/${id}/return`, { method: 'POST', body: payload });
}
