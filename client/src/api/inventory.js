import { apiFetch } from './client.js';

export function listInventory({ availability, category, search } = {}) {
  const params = new URLSearchParams();
  if (availability) params.set('availability', availability);
  if (category) params.set('category', category);
  if (search) params.set('search', search);
  const query = params.toString();
  return apiFetch(`/inventory${query ? `?${query}` : ''}`);
}

export function getUnit(id) {
  return apiFetch(`/inventory/${id}`);
}

export function createUnit(data) {
  return apiFetch('/inventory', { method: 'POST', body: data });
}

export function updateUnit(id, data) {
  return apiFetch(`/inventory/${id}`, { method: 'PUT', body: data });
}

export function setUnitAvailability(id, availability) {
  return apiFetch(`/inventory/${id}/availability`, { method: 'PATCH', body: { availability } });
}

export function getUnitHistory(id) {
  return apiFetch(`/inventory/${id}/history`);
}
