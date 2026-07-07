import { apiFetch } from './client.js';

export function listMaintenance({ status, inventory } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (inventory) params.set('inventory', inventory);
  const query = params.toString();
  return apiFetch(`/maintenance${query ? `?${query}` : ''}`);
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
