import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Settings from './Settings.jsx';
import * as settingsApi from '../api/settings.js';

vi.mock('../api/settings.js', () => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

const SETTINGS_ROW = {
  setting_id: 1,
  daily_penalty_rate: '150.00',
  updated_at: '2026-01-01T00:00:00.000Z',
};

describe('Settings page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsApi.getSettings.mockResolvedValue(SETTINGS_ROW);
  });

  it('renders the mocked rate', async () => {
    render(<Settings />);

    expect(await screen.findByDisplayValue('150.00')).toBeInTheDocument();
  });

  it('submits the update with the entered value', async () => {
    const user = userEvent.setup();
    settingsApi.updateSettings.mockResolvedValue({
      ...SETTINGS_ROW,
      daily_penalty_rate: '200.00',
      updated_at: '2026-02-01T00:00:00.000Z',
    });

    render(<Settings />);
    const input = await screen.findByDisplayValue('150.00');

    await user.clear(input);
    await user.type(input, '200');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(settingsApi.updateSettings).toHaveBeenCalledWith({ daily_penalty_rate: 200 });
    expect(await screen.findByText(/Daily penalty rate updated/)).toBeInTheDocument();
  });
});
