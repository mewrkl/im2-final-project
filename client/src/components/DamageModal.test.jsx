import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import DamageModal from './DamageModal.jsx';
import * as damageApi from '../api/damage.js';
import { ApiError } from '../api/client.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';

vi.mock('../api/damage.js', () => ({
  createDamage: vi.fn(),
  getDamage: vi.fn(),
}));

vi.mock('../context/AuthContext.jsx', () => ({
  useAuth: vi.fn(),
}));

const ENUMS = {
  damageSeverity: ['Minor', 'Moderate', 'Severe', 'Total Loss'],
  // Feeds the maintenance-type picker that appears when a unit is sent to
  // maintenance from this form.
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
};

// Priced (replacement_cost > 0): the charge is a computed, read-only figure
// (ADR-0019/damage.service.js) — no MoneyInput for it unless an admin turns
// on the override.
const DAMAGED_LINE = {
  rental_item_id: 6,
  serial_number: 'MF055-011',
  brand: 'Manfrotto',
  model: 'MT055 Aluminum Tripod',
  return_condition: 'Damaged',
  replacement_cost: '12000.00',
};

const LOST_LINE = {
  rental_item_id: 8,
  serial_number: 'SDCF128-013',
  brand: 'SanDisk',
  model: 'Extreme Pro 128GB CFexpress',
  return_condition: 'Lost',
  replacement_cost: '9500.00',
};

// Unpriced (replacement_cost 0.00 / missing): nothing to compute from, so the
// manual MoneyInput still appears, for any role.
const LOST_LINE_UNPRICED = {
  rental_item_id: 9,
  serial_number: 'SDCF128-014',
  brand: 'SanDisk',
  model: 'Extreme Pro 128GB CFexpress',
  return_condition: 'Lost',
  replacement_cost: '0.00',
};

function renderModal(props, role = 'Staff') {
  useAuth.mockReturnValue({ user: { staff_id: 1, username: 'user', full_name: 'Test User', role } });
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

  it('submits the expected body (no charge_to_customer/charge_override — Staff cannot override a priced unit)', async () => {
    const user = userEvent.setup();
    const onCreated = vi.fn();
    damageApi.createDamage.mockResolvedValue({ assessment_id: 42 });
    renderModal({ line: DAMAGED_LINE, onCreated }, 'Staff');

    await user.selectOptions(screen.getByLabelText(/Severity/), 'Moderate');
    await user.type(screen.getByLabelText(/Description/), 'Cracked leg lock');
    await user.type(screen.getByLabelText('Repair cost'), '800');
    await user.click(screen.getByRole('checkbox', { name: 'Send unit to maintenance' }));
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    await waitFor(() =>
      expect(damageApi.createDamage).toHaveBeenCalledWith({
        rental_item_id: 6,
        severity: 'Moderate',
        description: 'Cracked leg lock',
        repair_cost: 800,
        spawnMaintenance: true,
        // Rides along whenever the box is ticked, defaulted rather than
        // hardcoded server-side, so the assessor can file a clean or a
        // recalibration instead of every damaged unit becoming a repair.
        maintenance_type: 'Corrective',
      }),
    );
    expect(onCreated).toHaveBeenCalledWith({ assessment_id: 42 });
  });

  it('the maintenance-type picker appears only once the unit is actually being sent', async () => {
    const user = userEvent.setup();
    damageApi.createDamage.mockResolvedValue({ assessment_id: 43 });
    renderModal({ line: DAMAGED_LINE }, 'Staff');

    expect(screen.queryByLabelText('Maintenance type')).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Send unit to maintenance' }));
    const picker = screen.getByLabelText('Maintenance type');
    expect(picker).toBeInTheDocument();

    await user.selectOptions(picker, 'Cleaning');
    await user.selectOptions(screen.getByLabelText(/Severity/), 'Minor');
    await user.type(screen.getByLabelText(/Description/), 'Sandy barrel');
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    await waitFor(() =>
      expect(damageApi.createDamage).toHaveBeenCalledWith(
        expect.objectContaining({ spawnMaintenance: true, maintenance_type: 'Cleaning' })
      )
    );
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

describe('DamageModal — computed charge on a priced unit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a computed, read-only figure and formula caption that updates live with severity', async () => {
    const user = userEvent.setup();
    renderModal({ line: DAMAGED_LINE });

    // No severity chosen yet.
    expect(screen.getByText('Select a severity to compute the charge.')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Severity/), 'Severe');
    // Severe = 60% of 12,000.00 -> 7,200.00
    expect(screen.getByText(/Severe — 60% of/)).toBeInTheDocument();
    expect(screen.getByText('₱7,200.00')).toBeInTheDocument();

    // No manual MoneyInput field for the charge on a priced unit.
    expect(screen.queryByLabelText('Charge to customer')).not.toBeInTheDocument();
  });

  it('Staff sees no override control', () => {
    renderModal({ line: DAMAGED_LINE }, 'Staff');
    expect(screen.queryByText(/Override computed charge/)).not.toBeInTheDocument();
  });

  it('Administrator sees the override control; enabling it reveals a MoneyInput and is sent as charge_override', async () => {
    const user = userEvent.setup();
    damageApi.createDamage.mockResolvedValue({ assessment_id: 51 });
    renderModal({ line: DAMAGED_LINE }, 'Administrator');

    await user.selectOptions(screen.getByLabelText(/Severity/), 'Minor');
    expect(screen.getByText(/Override computed charge/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Override amount')).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /Override computed charge/ }));
    const overrideInput = screen.getByLabelText('Override amount');
    await user.type(overrideInput, '333.33');
    await user.type(screen.getByLabelText(/Description/), 'Admin override applied');
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    await waitFor(() =>
      expect(damageApi.createDamage).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'Minor', charge_override: 333.33 }),
      ),
    );
  });

  it('Lost line (priced): forced Total Loss, computed charge shown, no manual input', () => {
    renderModal({ line: LOST_LINE });
    expect(screen.getByText(/Total Loss — 100% of/)).toBeInTheDocument();
    expect(screen.getByText('₱9,500.00')).toBeInTheDocument();
    expect(screen.queryByLabelText('Charge to customer')).not.toBeInTheDocument();
  });
});

describe('DamageModal — unpriced unit (replacement_cost 0.00)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a manual charge input with an explanatory note, for any role', () => {
    renderModal({ line: LOST_LINE_UNPRICED }, 'Staff');
    // Regex, not an exact string — this field is `required` here (unlike the
    // priced computed display), so its label text includes the "*" marker.
    expect(screen.getByLabelText(/Charge to customer/)).toBeInTheDocument();
    expect(screen.getByText(/no replacement cost on file/i)).toBeInTheDocument();
  });

  it('submits the manual charge_to_customer value', async () => {
    const user = userEvent.setup();
    damageApi.createDamage.mockResolvedValue({ assessment_id: 52 });
    renderModal({ line: LOST_LINE_UNPRICED });

    await user.type(screen.getByLabelText(/Charge to customer/), '750');
    await user.type(screen.getByLabelText(/Description/), 'Never returned, unpriced unit');
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    await waitFor(() =>
      expect(damageApi.createDamage).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'Total Loss', charge_to_customer: 750 }),
      ),
    );
  });

  it('blocks submit inline when the manual charge is left blank', async () => {
    const user = userEvent.setup();
    renderModal({ line: LOST_LINE_UNPRICED });

    await user.type(screen.getByLabelText(/Description/), 'Never returned');
    await user.click(screen.getByRole('button', { name: 'Record damage' }));

    expect(
      await screen.findByText(/enter the charge to the customer manually/i),
    ).toBeInTheDocument();
    expect(damageApi.createDamage).not.toHaveBeenCalled();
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
    // The link names log #1, so it must open log #1. It used to point at
    // ?inventory=11 — a filter on the UNIT — which landed the reader on every
    // log that unit had ever had and left them to find #1 by eye.
    expect(screen.getByRole('link', { name: /View maintenance log #1/ })).toHaveAttribute(
      'href',
      '/maintenance?log=1',
    );
  });
});
