import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import DamageModal from './DamageModal.jsx';
import * as damageApi from '../api/damage.js';
import { ApiError } from '../api/client.js';
import { EnumsContext } from '../context/EnumsContext.jsx';

vi.mock('../api/damage.js', () => ({
  createDamage: vi.fn(),
  getDamage: vi.fn(),
}));

const ENUMS = {
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
};

const DAMAGED_LINE = {
  rental_item_id: 6,
  serial_number: 'MF055-011',
  brand: 'Manfrotto',
  model: 'MT055 Aluminum Tripod',
  return_condition: 'Damaged',
};

const LOST_LINE = {
  rental_item_id: 8,
  serial_number: 'SDCF128-013',
  brand: 'SanDisk',
  model: 'Extreme Pro 128GB CFexpress',
  return_condition: 'Lost',
  replacement_cost: '9500.00',
};

const LOST_LINE_UNPRICED = {
  rental_item_id: 9,
  serial_number: 'SDCF128-014',
  brand: 'SanDisk',
  model: 'Extreme Pro 128GB CFexpress',
  return_condition: 'Lost',
  replacement_cost: '0.00',
};

function renderModal(props) {
  return render(
    <MemoryRouter>
      <EnumsContext.Provider value={ENUMS}>
        <DamageModal open onClose={() => {}} {...props} />
      </EnumsContext.Provider>
    </MemoryRouter>,
  );
}

describe('DamageModal — record damage (create mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('severity options come from the mocked enums provider', () => {
    renderModal({ line: DAMAGED_LINE });
    const select = screen.getByLabelText(/Severity/);
    const options = Array.from(select.querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['Minor', 'Moderate', 'Severe', 'Total Loss']));
  });

  it('shows the "Send unit to maintenance" checkbox for a Damaged line', () => {
    renderModal({ line: DAMAGED_LINE });
    expect(screen.getByRole('checkbox', { name: 'Send unit to maintenance' })).toBeInTheDocument();
  });

  it('hides the spawn checkbox for a Lost line and shows a hint instead', () => {
    renderModal({ line: LOST_LINE });
    expect(screen.queryByRole('checkbox', { name: 'Send unit to maintenance' })).not.toBeInTheDocument();
    expect(screen.getByText(/already Retired/)).toBeInTheDocument();
  });

  it('submits the expected body, including spawnMaintenance when checked', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    damageApi.createDamage.mockResolvedValue({ assessment_id: 42 });
    renderModal({ line: DAMAGED_LINE, onCreated });

    await user.selectOptions(screen.getByLabelText(/Severity/), 'Moderate');
    await user.type(screen.getByLabelText(/Description/), 'Cracked leg lock');
    await user.type(screen.getByLabelText('Repair cost'), '800');
    await user.type(screen.getByLabelText('Charge to customer'), '500');
    await user.click(screen.getByRole('checkbox', { name: 'Send unit to maintenance' }));
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    await waitFor(() =>
      expect(damageApi.createDamage).toHaveBeenCalledWith({
        rental_item_id: 6,
        severity: 'Moderate',
        description: 'Cracked leg lock',
        repair_cost: 800,
        charge_to_customer: 500,
        spawnMaintenance: true,
      }),
    );
    expect(onCreated).toHaveBeenCalledWith({ assessment_id: 42 });
  });

  it('a server 409 surfaces inline in the modal', async () => {
    const user = userEvent.setup();
    damageApi.createDamage.mockRejectedValue(new ApiError(409, 'This line already has a damage assessment'));
    renderModal({ line: DAMAGED_LINE });

    await user.selectOptions(screen.getByLabelText(/Severity/), 'Minor');
    await user.type(screen.getByLabelText(/Description/), 'Second attempt');
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    expect(await screen.findByText('This line already has a damage assessment')).toBeInTheDocument();
  });
});

describe('DamageModal — Total Loss forcing and replacement-cost prefill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('a Lost line has no Severity dropdown — it is fixed to Total Loss', () => {
    renderModal({ line: LOST_LINE });
    expect(screen.queryByLabelText(/Severity/)).not.toBeInTheDocument();
    // Two "Total Loss" occurrences would be ambiguous; scope to the fixed badge.
    expect(screen.getByText(/Fixed — a Lost unit/)).toBeInTheDocument();
  });

  it('prefills Charge to customer from the line\'s replacement_cost on a Lost line', () => {
    renderModal({ line: LOST_LINE });
    expect(screen.getByLabelText('Charge to customer')).toHaveValue(9500);
  });

  it('does NOT prefill a 0.00 replacement_cost — leaves the charge blank', () => {
    renderModal({ line: LOST_LINE_UNPRICED });
    expect(screen.getByLabelText('Charge to customer')).toHaveValue(null);
  });

  it('submits severity Total Loss for a Lost line without any manual selection', async () => {
    const user = userEvent.setup();
    damageApi.createDamage.mockResolvedValue({ assessment_id: 50 });
    renderModal({ line: LOST_LINE });

    await user.type(screen.getByLabelText(/Description/), 'Never returned');
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    await waitFor(() =>
      expect(damageApi.createDamage).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'Total Loss', charge_to_customer: 9500 }),
      ),
    );
  });

  it('switching a Damaged line\'s severity to Total Loss prefills the charge and swaps the maintenance checkbox for a hint', async () => {
    const user = userEvent.setup();
    renderModal({ line: { ...DAMAGED_LINE, replacement_cost: '12000.00' } });

    expect(screen.getByRole('checkbox', { name: 'Send unit to maintenance' })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Severity/), 'Total Loss');

    expect(screen.getByLabelText('Charge to customer')).toHaveValue(12000);
    expect(screen.queryByRole('checkbox', { name: 'Send unit to maintenance' })).not.toBeInTheDocument();
    expect(screen.getByText(/written off, not repaired/)).toBeInTheDocument();
  });

  it('a hand-typed charge survives switching severity to Total Loss', async () => {
    const user = userEvent.setup();
    renderModal({ line: { ...DAMAGED_LINE, replacement_cost: '12000.00' } });

    await user.type(screen.getByLabelText('Charge to customer'), '750');
    await user.selectOptions(screen.getByLabelText(/Severity/), 'Total Loss');

    expect(screen.getByLabelText('Charge to customer')).toHaveValue(750);
  });
});

describe('DamageModal — assessment detail (view mode)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches and renders the assessment by id, with a maintenance link when spawned', async () => {
    damageApi.getDamage.mockResolvedValue({
      assessment_id: 1,
      serial_number: 'MF055-011',
      brand: 'Manfrotto',
      model: 'MT055 Aluminum Tripod',
      severity: 'Moderate',
      description: 'Cracked leg-lock mechanism',
      repair_cost: '800.00',
      charge_to_customer: '500.00',
      assessed_by_name: 'Juan Cruz',
      assessed_at: '2026-06-13 16:30:00',
      inventory_id: 11,
      maintenance_id: 1,
      maintenance_status: 'Completed',
    });
    renderModal({ assessmentId: 1 });

    expect(await screen.findByText('Damage assessment #1')).toBeInTheDocument();
    expect(screen.getByText('View maintenance log #1')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View maintenance log #1/ })).toHaveAttribute(
      'href',
      '/maintenance?inventory=11',
    );
  });
});
