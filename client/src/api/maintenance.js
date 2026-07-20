import { apiFetch } from './client.js';

/** Returns `{ rows, total, page, pageSize }`. */
export function listMaintenance({ status, inventory, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (inventory) params.set('inventory', inventory);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/maintenance${query ? `?${query}` : ''}`);
}

/** Returns `{ by_status: [{ status, count, estimated_total, actual_total }] }` — every enum status, zero-filled. */
export function getMaintenanceSummary() {
  return apiFetch('/maintenance/summary');
}

export function getMaintenance(id) {
  return apiFetch(`/maintenance/${id}`);
}

export function createMaintenance(body) {
  return apiFetch('/maintenance', { method: 'POST', body });
}

export function updateMaintenanceStatus(id, body) {
  return apiFetch(`/maintenance/${id}/status`, { method: 'PATCH', body });
}

export function updateMaintenanceEstimate(id, body) {
  return apiFetch(`/maintenance/${id}`, { method: 'PATCH', body });
}
