import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import TermsModal from './TermsModal.jsx';
import * as settingsApi from '../api/settings.js';

vi.mock('../api/settings.js', () => ({
  getSettings: vi.fn(),
}));

// Stand-in for the two real mount points (Layout, NewRental): the modal is
// mounted once and `open`/`initialTab` are toggled from outside, exactly
// like the sidebar footer link and the wizard step-4 link do.
function Harness({ startOpen = true, initialTab = 'rental' }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      <TermsModal open={open} onClose={() => setOpen(false)} initialTab={initialTab} />
    </div>
  );
}

describe('TermsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    settingsApi.getSettings.mockResolvedValue({ daily_penalty_rate: '150.00' });
  });

  it('opens on the Rental terms tab by default', async () => {
    render(<TermsModal open onClose={() => {}} initialTab="rental" />);
    expect(screen.getByRole('tab', { name: 'Rental terms' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Equipment is billed per item, per day/)).toBeInTheDocument();
  });

  it('opens on the Penalties & damage tab when initialTab is penalties', async () => {
    render(<TermsModal open onClose={() => {}} initialTab="penalties" />);
    expect(screen.getByRole('tab', { name: 'Penalties & damage' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText(/The current rate is ₱150.00 per day/)).toBeInTheDocument();
  });

  it('switches tabs and renders the other panel content', async () => {
    const user = userEvent.setup();
    render(<TermsModal open onClose={() => {}} initialTab="rental" />);

    expect(screen.getByText(/Equipment is billed per item, per day/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Penalties & damage' }));

    expect(screen.getByRole('tab', { name: 'Penalties & damage' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/A late fee is charged for each day/)).toBeInTheDocument();
    expect(screen.queryByText(/Equipment is billed per item, per day/)).not.toBeInTheDocument();
  });

  it('re-applies initialTab on reopen even after the user switched tabs', async () => {
    const user = userEvent.setup();
    render(<Harness startOpen initialTab="rental" />);

    await user.click(screen.getByRole('tab', { name: 'Penalties & damage' }));
    expect(screen.getByRole('tab', { name: 'Penalties & damage' })).toHaveAttribute('aria-selected', 'true');

    await user.click(screen.getAllByRole('button', { name: 'Close' })[0]);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'reopen' }));
    expect(screen.getByRole('tab', { name: 'Rental terms' })).toHaveAttribute('aria-selected', 'true');
  });

  it('renders the live daily rate when getSettings resolves', async () => {
    render(<TermsModal open onClose={() => {}} initialTab="penalties" />);
    expect(await screen.findByText(/The current rate is ₱150.00 per day/)).toBeInTheDocument();
  });

  it('renders the fallback sentence and no error when getSettings rejects', async () => {
    settingsApi.getSettings.mockRejectedValue(new Error('network down'));
    render(<TermsModal open onClose={() => {}} initialTab="penalties" />);

    // The fallback sentence is also what renders synchronously before the
    // fetch settles, so asserting on it alone would pass even if the reject
    // handler set a wrong value — wait for the fetch to actually be called
    // and its rejection handler to run before asserting the settled state.
    await waitFor(() => expect(settingsApi.getSettings).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      screen.getByText(/The current rate is set by the shop and shown on the rental’s penalty record/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/^The current rate is ₱/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('moves between tabs with Left/Right arrows and keeps one Tab stop', async () => {
    const user = userEvent.setup();
    render(<TermsModal open onClose={() => {}} initialTab="rental" />);

    const rental = screen.getByRole('tab', { name: 'Rental terms' });
    const penalties = screen.getByRole('tab', { name: 'Penalties & damage' });
    expect(rental).toHaveAttribute('tabindex', '0');
    expect(penalties).toHaveAttribute('tabindex', '-1');

    rental.focus();
    await user.keyboard('{ArrowRight}');
    expect(penalties).toHaveAttribute('aria-selected', 'true');
    expect(penalties).toHaveFocus();
    expect(penalties).toHaveAttribute('tabindex', '0');
    expect(rental).toHaveAttribute('tabindex', '-1');

    // Wraps back around rather than dead-ending at the last tab.
    await user.keyboard('{ArrowRight}');
    expect(rental).toHaveAttribute('aria-selected', 'true');
  });

  it('links each tab to its panel for screen readers', async () => {
    render(<TermsModal open onClose={() => {}} initialTab="penalties" />);

    const tab = screen.getByRole('tab', { name: 'Penalties & damage' });
    const panel = screen.getByRole('tabpanel');
    expect(tab).toHaveAttribute('aria-controls', panel.id);
    expect(panel).toHaveAttribute('aria-labelledby', tab.id);
  });

  it('closes on Escape', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<TermsModal open onClose={onClose} initialTab="rental" />);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
