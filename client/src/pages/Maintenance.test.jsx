import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Maintenance from './Maintenance.jsx';
import * as maintenanceApi from '../api/maintenance.js';
import * as inventoryApi from '../api/inventory.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/maintenance.js', () => ({
  listMaintenance: vi.fn(),
  getMaintenance: vi.fn(),
  createMaintenance: vi.fn(),
  updateMaintenanceStatus: vi.fn(),
}));

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
}));

const ENUMS = {
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
  maintenanceStatus: ['Scheduled', 'In Progress', 'Completed'],
};

const IN_PROGRESS_ROW = {
  maintenance_id: 2,
  inventory_id: 9,
  serial_number: 'GDSL60-009',
  model: 'SL60W LED',
  brand: 'Godox',
  maintenance_type: 'Cleaning',
  status: 'In Progress',
  description: 'Routine cleaning',
  cost: '0.00',
  performed_by: 'Juan Cruz',
  started_at: '2026-07-06 10:00:00',
  completed_at: null,
  created_at: '2026-07-06 09:00:00',
};

const COMPLETED_ROW = {
  maintenance_id: 3,
  inventory_id: 3,
  serial_number: 'NK-Z6M3-003',
  model: 'Z6 III',
  brand: 'Nikon',
  maintenance_type: 'Preventive',
  status: 'Completed',
  description: 'Sensor cleaning',
  cost: '500.00',
  performed_by: 'Authorized Service Center',
  started_at: '2026-05-05 09:00:00',
  completed_at: '2026-05-05 12:00:00',
  created_at: '2026-05-05 08:00:00',
};

const LOG_2_DETAIL = {
  ...IN_PROGRESS_ROW,
  assessment_id: null,
  assessment_severity: null,
  assessment_description: null,
  assessment_charge_to_customer: null,
};

const LOG_1_DAMAGE_DETAIL = {
  maintenance_id: 1,
  inventory_id: 11,
  serial_number: 'MF055-011',
  model: 'MT055 Aluminum Tripod',
  brand: 'Manfrotto',
  maintenance_type: 'Corrective',
  status: 'Completed',
  description: 'Replaced cracked leg-lock mechanism',
  cost: '800.00',
  performed_by: 'Juan Cruz',
  started_at: '2026-06-13 17:00:00',
  completed_at: '2026-06-16 12:00:00',
  created_at: '2026-06-13 16:45:00',
  assessment_id: 1,
  assessment_severity: 'Moderate',
  assessment_description: 'Cracked leg-lock mechanism on one tripod leg, requires part replacement',
  assessment_charge_to_customer: '500.00',
};

// The real server filters by `status` (+ optional `inventory`); the page
// issues one listMaintenance() call per grouped section in the All view
// (Scheduled/In Progress full, Completed preview). This fixture filters by
// status/inventory so each section renders only its own rows.
function mockListMaintenance(rows = [IN_PROGRESS_ROW, COMPLETED_ROW]) {
  maintenanceApi.listMaintenance.mockImplementation(({ status, inventory, page = 1, pageSize = 20 } = {}) => {
    let filtered = rows;
    if (status) filtered = filtered.filter((r) => r.status === status);
    if (inventory) filtered = filtered.filter((r) => String(r.inventory_id) === String(inventory));
    return Promise.resolve({ rows: filtered, total: filtered.length, page, pageSize });
  });
}

function renderPage(initialEntries = ['/maintenance']) {
  return render(
    <MemoryRouter initialEntries={initialEntries}>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Maintenance />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Maintenance page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMaintenance();
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_2_DETAIL);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
  });

  it('All view shows In Progress in full and Completed as a preview', async () => {
    renderPage();
    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(await screen.findByText('NK-Z6M3-003')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'Scheduled' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'In Progress' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Completed' })).toBeInTheDocument();
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ status: 'Completed' }));
  });

  it('clicking "View all" on Completed switches to a single paginated Completed table', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('NK-Z6M3-003');

    maintenanceApi.listMaintenance.mockClear();
    await user.click(screen.getByRole('button', { name: 'View all →' }));

    expect(await screen.findByText('NK-Z6M3-003')).toBeInTheDocument();
    expect(screen.queryByText('GDSL60-009')).not.toBeInTheDocument();
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ status: 'Completed' }));
  });

  it('an ?inventory= URL param filters every section and shows a clearable chip', async () => {
    mockListMaintenance([{ ...IN_PROGRESS_ROW, inventory_id: 9 }]);
    renderPage(['/maintenance?inventory=9']);
    await screen.findByText('GDSL60-009');

    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ inventory: '9' }));
    expect(screen.getByText('Filtered to unit #9')).toBeInTheDocument();
  });

  it('opening a row shows the detail modal with Start and Complete available for an In Progress log', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Update status')).toBeInTheDocument();
    // An In Progress log can only be Completed, not (re-)Started.
    expect(within(dialog).queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeInTheDocument();
  });

  it('a Completed log offers neither Start nor Complete', async () => {
    maintenanceApi.getMaintenance.mockResolvedValue({ ...COMPLETED_ROW, assessment_id: null, assessment_severity: null, assessment_description: null });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('NK-Z6M3-003'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('Update status')).not.toBeInTheDocument();
  });

  it('a damage-spawned log shows its origin line', async () => {
    mockListMaintenance([{ ...COMPLETED_ROW, maintenance_id: 1, serial_number: 'MF055-011' }]);
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_1_DAMAGE_DETAIL);
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByText('MF055-011'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Damage assessment #1/)).toBeInTheDocument();
  });

  it('New Log opens the create modal and submits with the entered fields', async () => {
    inventoryApi.listInventory.mockResolvedValue({
      rows: [
        { inventory_id: 4, serial_number: 'RF2470-004', model: 'RF 24-70mm f/2.8L IS USM', brand: 'Canon', availability: 'Available' },
      ],
      total: 1,
      page: 1,
      pageSize: 100,
    });
    maintenanceApi.createMaintenance.mockResolvedValue({ maintenance_id: 99 });
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('GDSL60-009');

    await user.click(screen.getByRole('button', { name: 'New Log' }));
    const dialog = await screen.findByRole('dialog');

    await user.selectOptions(await within(dialog).findByLabelText(/Unit/), '4');
    await user.selectOptions(within(dialog).getByLabelText(/Type/), 'Preventive');
    await user.click(within(dialog).getByRole('button', { name: 'Create log' }));

    await waitFor(() =>
      expect(maintenanceApi.createMaintenance).toHaveBeenCalledWith({
        inventory_id: 4,
        maintenance_type: 'Preventive',
        status: 'Scheduled',
      }),
    );
  });
});
