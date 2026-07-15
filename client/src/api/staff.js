import { apiFetch } from './client.js';

/** Returns `{ rows, total, page, pageSize }`. */
export function listStaff({ role, isActive, search, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (role) params.set('role', role);
  if (isActive !== undefined) params.set('is_active', isActive);
  if (search) params.set('search', search);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/staff${query ? `?${query}` : ''}`);
}

export function createStaff(data) {
  return apiFetch('/staff', { method: 'POST', body: data });
}

export function getStaff(id) {
  return apiFetch(`/staff/${id}`);
}

export function updateStaff(id, data) {
  return apiFetch(`/staff/${id}`, { method: 'PUT', body: data });
}

export function setStaffActive(id, isActive) {
  return apiFetch(`/staff/${id}/active`, { method: 'PATCH', body: { is_active: isActive } });
}
