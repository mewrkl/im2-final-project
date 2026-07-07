import { apiFetch } from './client.js';

export function listStaff() {
  return apiFetch('/staff');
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
