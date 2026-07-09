import { apiFetch } from './client.js';

/** Returns `{ rows, total, page, pageSize }`. */
export function listRentals({ status, customer, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (customer) params.set('customer', customer);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/rentals${query ? `?${query}` : ''}`);
}

export function listOverdueRentals() {
  return apiFetch('/rentals/overdue');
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
