import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import Layout from './Layout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

function renderLayout(role) {
  useAuth.mockReturnValue({
    user: { staff_id: 1, username: 'user', full_name: 'Test User', role },
    logout: vi.fn(),
  });
  return render(
    <MemoryRouter>
      <ToastProvider>
        <Layout />
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Layout role-gated nav', () => {
  it('hides Reports/Staff/Settings for a Staff user', () => {
    renderLayout('Staff');
    expect(screen.queryByRole('link', { name: 'Reports' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  });

  it('shows Reports/Staff/Settings for an Administrator user', () => {
    renderLayout('Administrator');
    expect(screen.getByRole('link', { name: 'Reports' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Staff' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
  });
});
