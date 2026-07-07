import { apiFetch } from './client.js';

export function listDeposits({ status } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  const query = params.toString();
  return apiFetch(`/deposits${query ? `?${query}` : ''}`);
}

export function getDeposit(id) {
  return apiFetch(`/deposits/${id}`);
}

export function getDepositSuggestion(id) {
  return apiFetch(`/deposits/${id}/suggestion`);
}

export function resolveDeposit(id, payload) {
  return apiFetch(`/deposits/${id}/resolve`, { method: 'POST', body: payload });
}
