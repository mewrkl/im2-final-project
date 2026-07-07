import { apiFetch } from './client.js';

export function listPenalties({ status } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  const query = params.toString();
  return apiFetch(`/penalties${query ? `?${query}` : ''}`);
}

export function getPenalty(id) {
  return apiFetch(`/penalties/${id}`);
}

export function resolvePenalty(id, payload) {
  return apiFetch(`/penalties/${id}/resolve`, { method: 'POST', body: payload });
}
