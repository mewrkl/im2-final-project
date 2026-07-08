import { apiFetch } from './client.js';

export function getDashboard() {
  return apiFetch('/dashboard');
}
