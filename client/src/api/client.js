// Single fetch wrapper used by every module client.
// Same-origin only — the Vite dev proxy forwards /api/* to Express; no CORS.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let onUnauthorized = null;

/**
 * Register a handler invoked whenever apiFetch receives a 401, unless the
 * call opted out with { skipAuthRedirect: true }. AuthProvider registers a
 * handler that clears the user so the router renders the login route —
 * no window.location redirect, no reload loop (Decision #5).
 */
export function setOnUnauthorized(fn) {
  onUnauthorized = fn;
}

export async function apiFetch(path, options = {}) {
  const { skipAuthRedirect, body, headers, ...rest } = options;

  const init = {
    credentials: 'include',
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...rest,
  };

  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }

  const res = await fetch(`/api${path}`, init);

  if (res.status === 204) {
    return null;
  }

  let data = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    if (res.status === 401 && !skipAuthRedirect && onUnauthorized) {
      onUnauthorized();
    }
    const message = (data && data.error) || 'Request failed';
    throw new ApiError(res.status, message);
  }

  return data;
}
