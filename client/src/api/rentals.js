import { apiFetch } from './client.js';

export function listRentals({ status, customer } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (customer) params.set('customer', customer);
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
