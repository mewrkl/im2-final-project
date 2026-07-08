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

// A wrong current_password is a 400, never a 401 (server never treats a
// self-service password check as a session-auth failure) — no
// skipAuthRedirect needed here.
export function changePassword(currentPassword, newPassword) {
  return apiFetch('/auth/password', {
    method: 'POST',
    body: { current_password: currentPassword, new_password: newPassword },
  });
}
