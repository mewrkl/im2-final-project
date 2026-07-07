import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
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

function renderLogin() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <Login />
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
});
