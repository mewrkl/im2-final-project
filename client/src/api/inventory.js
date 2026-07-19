import { apiFetch } from './client.js';

/** Returns `{ rows, total, page, pageSize }`. */
export function listInventory({ availability, category, search, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (availability) params.set('availability', availability);
  if (category) params.set('category', category);
  if (search) params.set('search', search);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/inventory${query ? `?${query}` : ''}`);
}

/** Returns `{ by_availability: [{ availability, count }] }` — every enum availability, zero-filled. */
export function getInventorySummary() {
  return apiFetch('/inventory/summary');
}

export function getUnit(id) {
  return apiFetch(`/inventory/${id}`);
}

/** Exact-match serial lookup for the QR/USB-scanner workflow. */
export function getInventoryBySerial(serial) {
  return apiFetch(`/inventory/by-serial/${encodeURIComponent(serial)}`);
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
