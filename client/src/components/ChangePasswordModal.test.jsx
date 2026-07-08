import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import ChangePasswordModal from './ChangePasswordModal.jsx';
import * as authApi from '../api/auth.js';
import { ApiError } from '../api/client.js';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/auth.js', () => ({
  login: vi.fn(),
  logout: vi.fn(),
  me: vi.fn(),
  changePassword: vi.fn(),
}));

function renderModal(onClose = vi.fn()) {
  return render(
    <ToastProvider>
      <ChangePasswordModal open onClose={onClose} />
    </ToastProvider>,
  );
}

async function fillForm(user, { current = 'oldpass1', next = 'newpass123', confirm = 'newpass123' } = {}) {
  await user.type(screen.getByLabelText(/^Current password/), current);
  await user.type(screen.getByLabelText(/^New password/), next);
  await user.type(screen.getByLabelText(/^Confirm new password/), confirm);
}

describe('ChangePasswordModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows an inline error when new and confirm do not match', async () => {
    const user = userEvent.setup();
    renderModal();

    await fillForm(user, { confirm: 'somethingelse' });
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('Passwords do not match.')).toBeInTheDocument();
    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  it('shows an inline error when the new password is too short', async () => {
    const user = userEvent.setup();
    renderModal();

    await fillForm(user, { next: 'short', confirm: 'short' });
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('Password must be 8-72 characters.')).toBeInTheDocument();
    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  it('shows the server 400 message inline (never treated as a logout-triggering 401)', async () => {
    const user = userEvent.setup();
    authApi.changePassword.mockRejectedValue(new ApiError(400, 'Current password is incorrect'));
    renderModal();

    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Current password is incorrect');
  });

  it('on success calls the API, closes the modal, and fires a success toast', async () => {
    const user = userEvent.setup();
    authApi.changePassword.mockResolvedValue(null);
    const onClose = vi.fn();
    renderModal(onClose);

    await fillForm(user);
    await user.click(screen.getByRole('button', { name: 'Change password' }));

    expect(authApi.changePassword).toHaveBeenCalledWith('oldpass1', 'newpass123');
    expect(onClose).toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Password updated');
  });
});
