import { apiFetch } from './client.js';

export function listCategories() {
  return apiFetch('/categories');
}

export function createCategory(data) {
  return apiFetch('/categories', { method: 'POST', body: data });
}

export function updateCategory(id, data) {
  return apiFetch(`/categories/${id}`, { method: 'PUT', body: data });
}

export function deleteCategory(id) {
  return apiFetch(`/categories/${id}`, { method: 'DELETE' });
}
