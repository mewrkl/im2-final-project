import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import App from './App.jsx';
import { ApiError } from './api/client.js';
import * as authApi from './api/auth.js';

vi.mock('./api/auth.js', () => ({
  login: vi.fn(),
  logout: vi.fn(),
  me: vi.fn(),
}));

vi.mock('./api/enums.js', () => ({
  getEnums: vi.fn().mockResolvedValue({}),
}));

// Dashboard is the index route, so the rehydrate test below mounts it.
vi.mock('./api/dashboard.js', () => ({
  getDashboard: vi.fn().mockResolvedValue({
    stats: { active_rentals: 0, overdue_rentals: 0, available_units: 0, held_deposit_total: '0.00' },
    due_today: [],
    overdue: [],
  }),
}));

describe('App auth gate', () => {
  it('shows the login screen when me() resolves 401', async () => {
    authApi.me.mockRejectedValue(new ApiError(401, 'Not authenticated'));
    render(<App />);

    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  it('rehydrates the shell with the user name when me() resolves a session', async () => {
    authApi.me.mockResolvedValue({
      staff_id: 2,
      username: 'jdoe',
      full_name: 'Jane Doe',
      role: 'Staff',
    });
    render(<App />);

    expect(await screen.findAllByText('Jane Doe')).not.toHaveLength(0);
  });
});
