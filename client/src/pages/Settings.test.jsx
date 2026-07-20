import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Settings from './Settings.jsx';
import * as settingsApi from '../api/settings.js';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/settings.js', () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

const SETTINGS_ROW = {
  setting_id: 1,
  daily_penalty_rate: '150.00',
  deposit_percentage: '10.00',
  shop_name: 'GGF Rentals',
  shop_address: '210 Aguirre Ave, BF Homes, Parañaque City',
  shop_phone: '(02) 8234-5678',
  updated_at: '2026-01-01T00:00:00.000Z',
};

function renderPage() {
  return render(
    <ToastProvider>
      <Settings />
    </ToastProvider>,
  );
}

describe('Settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsApi.getSettings.mockResolvedValue(SETTINGS_ROW);
  });

  it('renders the mocked rate and shop identity fields', async () => {
    renderPage();

    expect(await screen.findByDisplayValue('150.00')).toBeInTheDocument();
    expect(screen.getByDisplayValue('10.00')).toBeInTheDocument();
    expect(screen.getByDisplayValue('GGF Rentals')).toBeInTheDocument();
    expect(screen.getByDisplayValue('210 Aguirre Ave, BF Homes, Parañaque City')).toBeInTheDocument();
    expect(screen.getByDisplayValue('(02) 8234-5678')).toBeInTheDocument();
  });

  it('keeps Save disabled until a field changes, and disables it again after a successful save', async () => {
    const user = userEvent.setup();
    settingsApi.updateSettings.mockResolvedValue({ ...SETTINGS_ROW, updated_at: '2026-02-01T00:00:00.000Z' });
    renderPage();

    // Disabled on load — nothing has changed yet.
    expect(await screen.findByRole('button', { name: 'Save' })).toBeDisabled();

    // Editing any field enables it.
    const rate = screen.getByDisplayValue('150.00');
    await user.clear(rate);
    await user.type(rate, '175');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();

    // A successful save re-disables it.
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Settings updated');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
  });

  it('submits the update with the entered values, fires a success toast, and keeps the last-updated footer', async () => {
    const user = userEvent.setup();
    settingsApi.updateSettings.mockResolvedValue({
      ...SETTINGS_ROW,
      daily_penalty_rate: '200.00',
      shop_name: 'New Shop Name',
      updated_at: '2026-02-01T00:00:00.000Z',
    });

    renderPage();
    const input = await screen.findByDisplayValue('150.00');
    const nameInput = screen.getByDisplayValue('GGF Rentals');

    await user.clear(input);
    await user.type(input, '200');
    await user.clear(nameInput);
    await user.type(nameInput, 'New Shop Name');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(settingsApi.updateSettings).toHaveBeenCalledWith({
      daily_penalty_rate: 200,
      deposit_percentage: 10,
      shop_name: 'New Shop Name',
      shop_address: '210 Aguirre Ave, BF Homes, Parañaque City',
      shop_phone: '(02) 8234-5678',
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Settings updated');
    expect(screen.getByText(/Last updated/)).toBeInTheDocument();
  });

  it('rejects an empty shop name without calling the API', async () => {
    const user = userEvent.setup();
    renderPage();
    const nameInput = await screen.findByDisplayValue('GGF Rentals');

    await user.clear(nameInput);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('Shop name is required.')).toBeInTheDocument();
    expect(settingsApi.updateSettings).not.toHaveBeenCalled();
  });
});
