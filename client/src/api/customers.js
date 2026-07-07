import { apiFetch } from './client.js';

export function listCustomers(search) {
  const query = search ? `?search=${encodeURIComponent(search)}` : '';
  return apiFetch(`/customers${query}`);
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
