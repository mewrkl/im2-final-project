import { apiFetch } from './client.js';

export function listDamage({ rentalItem } = {}) {
  const params = new URLSearchParams();
  if (rentalItem) params.set('rental_item', rentalItem);
  const query = params.toString();
  return apiFetch(`/damage${query ? `?${query}` : ''}`);
}

export function getDamage(id) {
  return apiFetch(`/damage/${id}`);
}

export function createDamage(body) {
  return apiFetch('/damage', { method: 'POST', body });
}
