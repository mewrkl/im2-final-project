import { apiFetch } from './client.js';

export function login(username, password) {
  return apiFetch('/auth/login', {
    method: 'POST',
    body: { username, password },
    skipAuthRedirect: true,
  });
}

export function logout() {
  return apiFetch('/auth/logout', { method: 'POST' });
}

export function me() {
  return apiFetch('/auth/me', { skipAuthRedirect: true });
}
