import { apiFetch } from './client.js';

/**
 * `search` is the plain search string (back-compat call shape); `page`/
 * `pageSize` are optional. Returns `{ rows, total, page, pageSize }`.
 */
export function listCustomers(search, { page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/customers${query ? `?${query}` : ''}`);
}

export function getCustomer(id) {
  return apiFetch(`/customers/${id}`);
}

export function createCustomer(data) {
  return apiFetch('/customers', { method: 'POST', body: data });
}

export function updateCustomer(id, data) {
  return apiFetch(`/customers/${id}`, { method: 'PUT', body: data });
}

export function setCustomerActive(id, isActive) {
  return apiFetch(`/customers/${id}/active`, { method: 'PATCH', body: { is_active: isActive } });
}

export function listCustomerRentals(id) {
  return apiFetch(`/customers/${id}/rentals`);
}
