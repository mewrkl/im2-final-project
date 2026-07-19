import { apiFetch } from './client.js';

/** Returns `{ rows, total, page, pageSize }`. */
export function listPenalties({ status, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/penalties${query ? `?${query}` : ''}`);
}

/** Returns `{ by_status: [{ status, count, amount_total }] }` — every enum status, zero-filled. */
export function getPenaltiesSummary() {
  return apiFetch('/penalties/summary');
}

export function getPenalty(id) {
  return apiFetch(`/penalties/${id}`);
}

export function resolvePenalty(id, payload) {
  return apiFetch(`/penalties/${id}/resolve`, { method: 'POST', body: payload });
}
