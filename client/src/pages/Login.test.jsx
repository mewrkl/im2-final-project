import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Login from './Login.jsx';
import { AuthProvider } from '../context/AuthContext.jsx';
import { ApiError } from '../api/client.js';
import * as authApi from '../api/auth.js';

vi.mock('../api/auth.js', () => ({
  login: vi.fn(),
  logout: vi.fn(),
  me: vi.fn(),
}));

// Reports the router's current pathname regardless of which route matched —
// lets the redirect-back tests assert on where navigate() actually landed
// without standing up the full authenticated route tree.
function LocationDisplay() {
  const location = useLocation();
  return <p data-testid="location">{location.pathname}</p>;
}

// Mirrors AppRoutes: while unauthenticated, Login renders at path "*" so the
// attempted URL survives in useLocation() — the same shape the redirect-back
// tests below rely on.
function renderLogin(initialEntries = ['/']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <AuthProvider>
        <LocationDisplay />
        <Routes>
          <Route path="*" element={<Login />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe('Login page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authApi.me.mockRejectedValue(new ApiError(401, 'Not authenticated'));
  });

  it('submits credentials via auth.login', async () => {
    authApi.login.mockResolvedValue({ staff_id: 1, username: 'admin', full_name: 'Admin', role: 'Administrator' });
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/^Username/), 'admin');
    await user.type(screen.getByLabelText(/^Password/), 'admin123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(authApi.login).toHaveBeenCalledWith('admin', 'admin123');
  });

  it('shows an inline error on a 401 ApiError', async () => {
    authApi.login.mockRejectedValue(new ApiError(401, 'Invalid username or password'));
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/^Username/), 'admin');
    await user.type(screen.getByLabelText(/^Password/), 'wrong');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password');
  });

  it('disables submit while pending', async () => {
    // Never resolves within the test — enough to observe the pending state.
    authApi.login.mockReturnValue(new Promise(() => {}));
    const user = userEvent.setup();
    renderLogin();

    await user.type(screen.getByLabelText(/^Username/), 'admin');
    await user.type(screen.getByLabelText(/^Password/), 'admin123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(screen.getByRole('button', { name: /sign in/i })).toBeDisabled();
  });

  it('redirects back to the deep-linked URL after a successful login', async () => {
    authApi.login.mockResolvedValue({ staff_id: 1, username: 'admin', full_name: 'Admin', role: 'Administrator' });
    const user = userEvent.setup();
    renderLogin(['/inventory']);

    await user.type(screen.getByLabelText(/^Username/), 'admin');
    await user.type(screen.getByLabelText(/^Password/), 'admin123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByTestId('location')).toHaveTextContent('/inventory', { exact: true });
  });

  it('lands on / after login when there was no deep-linked route', async () => {
    authApi.login.mockResolvedValue({ staff_id: 1, username: 'admin', full_name: 'Admin', role: 'Administrator' });
    const user = userEvent.setup();
    renderLogin(['/']);

    await user.type(screen.getByLabelText(/^Username/), 'admin');
    await user.type(screen.getByLabelText(/^Password/), 'admin123');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByTestId('location')).toHaveTextContent('/', { exact: true });
  });
});
