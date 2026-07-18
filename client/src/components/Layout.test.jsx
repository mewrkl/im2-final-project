import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import Layout from './Layout.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

// qr-scanner needs a real camera/worker in the browser — stub it so opening
// the scanner in jsdom doesn't touch either.
vi.mock('qr-scanner', () => ({
  default: class MockQrScanner {
    static hasCamera = vi.fn().mockResolvedValue(false);
    start = vi.fn().mockResolvedValue(undefined);
    stop = vi.fn();
    destroy = vi.fn();
  },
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

  // Scan-unit action is temporarily hidden from the UI (Layout.jsx) — re-enable
  // this test when the button/modal render is restored.
  it.skip('the sidebar "Scan unit" action opens the scanner modal', async () => {
    const user = userEvent.setup();
    renderLayout('Staff');

    expect(screen.queryByRole('dialog', { name: 'Scan unit' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Scan unit/ }));
    expect(await screen.findByRole('dialog', { name: 'Scan unit' })).toBeInTheDocument();
    expect(screen.getByLabelText('Serial number')).toBeInTheDocument();
  });
});
