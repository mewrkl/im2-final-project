import { apiFetch } from './client.js';

/** Returns `{ rows, total, page, pageSize }`. */
export function listDeposits({ status, uncovered, page, pageSize } = {}) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (uncovered) params.set('uncovered', uncovered);
  if (page) params.set('page', page);
  if (pageSize) params.set('pageSize', pageSize);
  const query = params.toString();
  return apiFetch(`/deposits${query ? `?${query}` : ''}`);
}

/** Returns `{ by_status: [{ status, count, amount_total, refund_total, retained_total }], by_collection_method: [{ method, count }] }` — every enum status/method, zero-filled. No uncovered/balance figure — that presentation lives on the dashboard. */
export function getDepositsSummary() {
  return apiFetch('/deposits/summary');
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

/** Settle a resolved deposit's uncovered balance: { uncovered_status: 'Paid' | 'Written Off' }. */
export function settleBalance(id, payload) {
  return apiFetch(`/deposits/${id}/settle-balance`, { method: 'POST', body: payload });
}
