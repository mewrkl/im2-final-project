import { apiFetch } from './client.js';

export function getSettings() {
  return apiFetch('/settings');
}

export function updateSettings(data) {
  return apiFetch('/settings', { method: 'PUT', body: data });
}
