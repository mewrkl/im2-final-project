import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Maintenance from './Maintenance.jsx';
import * as maintenanceApi from '../api/maintenance.js';
import * as inventoryApi from '../api/inventory.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

vi.mock('../api/maintenance.js', () => ({
  listMaintenance: vi.fn(),
  getMaintenanceSummary: vi.fn(),
  getMaintenance: vi.fn(),
  createMaintenance: vi.fn(),
  updateMaintenanceStatus: vi.fn(),
}));

vi.mock('../api/inventory.js', () => ({
  listInventory: vi.fn(),
}));

const ENUMS = {
  maintenanceType: ['Preventive', 'Corrective', 'Cleaning', 'Calibration'],
  maintenanceStatus: ['Scheduled', 'Diagnosing', 'Awaiting Parts', 'In Progress', 'Testing', 'Completed', 'Cancelled'],
  // The pipeline (no 'Cancelled' — it sits off the rail) and the create-time
  // whitelist, both derived server-side and shipped over /api/enums.
  maintenanceStage: ['Scheduled', 'Diagnosing', 'Awaiting Parts', 'In Progress', 'Testing', 'Completed'],
  maintenanceCreateStatuses: ['Scheduled', 'In Progress'],
};

// Scheduled is deliberately zero: the summary must still render its card
// (muted), and clicking it must still open the (empty) filtered table.
const SUMMARY = {
  by_status: [
    { status: 'Scheduled', count: 0, estimated_total: '0.00', actual_total: '0.00' },
    { status: 'In Progress', count: 1, estimated_total: '350.00', actual_total: '0.00' },
    { status: 'Completed', count: 2, estimated_total: '1300.00', actual_total: '1450.00' },
  ],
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
  // Open work: quoted, not yet billed.
  estimated_cost: '350.00',
  actual_cost: null,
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
  // Finished on quote — estimate and bill agree.
  estimated_cost: '500.00',
  actual_cost: '500.00',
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
  // Overran its quote — both figures survive on the record.
  estimated_cost: '800.00',
  actual_cost: '950.00',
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
// issues one listMaintenance() call for whichever table is currently shown.
function mockListMaintenance(rows = [IN_PROGRESS_ROW, COMPLETED_ROW]) {
  maintenanceApi.listMaintenance.mockImplementation(({ status, inventory, page = 1, pageSize = 20 } = {}) => {
    let filtered = rows;
    if (status) filtered = filtered.filter((r) => r.status === status);
    if (inventory) filtered = filtered.filter((r) => String(r.inventory_id) === String(inventory));
    return Promise.resolve({ rows: filtered, total: filtered.length, page, pageSize });
  });
}

// Mirrors Penalties.test.jsx's probe idiom: the URL is the page's filter
// state now, so tests assert it directly; the back button stands in for the
// browser's Back control (MemoryRouter keeps a real history stack).
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function BackButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      back-probe
    </button>
  );
}

function renderPage(initialEntry = '/maintenance') {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ToastProvider>
        <EnumsContext.Provider value={ENUMS}>
          <Routes>
            <Route path="/maintenance" element={<Maintenance />} />
          </Routes>
          <LocationProbe />
          <BackButton />
        </EnumsContext.Provider>
      </ToastProvider>
    </MemoryRouter>,
  );
}

describe('Maintenance page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListMaintenance();
    maintenanceApi.getMaintenanceSummary.mockResolvedValue(SUMMARY);
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_2_DETAIL);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
  });

  it('the All state is a summary — status cards with counts, no table, and no list fetch', async () => {
    const { container } = renderPage();

    const inProgressCard = await screen.findByRole('link', { name: /In Progress/ });
    expect(inProgressCard).toHaveAttribute('href', '/maintenance?status=In%20Progress');
    expect(within(inProgressCard).getByText('1')).toBeInTheDocument();
    // Open work reports what it was QUOTED, not what it has cost — nothing has
    // been billed on an unfinished job.
    expect(within(inProgressCard).getByText('₱350.00 quoted')).toBeInTheDocument();

    const completedCard = screen.getByRole('link', { name: /Completed/ });
    expect(completedCard).toHaveAttribute('href', '/maintenance?status=Completed');
    // Finished work reports what it actually COST. The fixture's two totals
    // differ on purpose (est. 1,300 vs actual 1,450), so a card that read the
    // wrong field would show 1,300 and fail here rather than passing by luck.
    expect(within(completedCard).getByText('₱1,450.00 spent')).toBeInTheDocument();

    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(maintenanceApi.listMaintenance).not.toHaveBeenCalled();
    expect(maintenanceApi.getMaintenanceSummary).toHaveBeenCalled();
  });

  it('a zero-count status still shows its card — muted but clickable', async () => {
    renderPage();
    const scheduledCard = await screen.findByRole('link', { name: /Scheduled/ });
    expect(scheduledCard).toHaveAttribute('href', '/maintenance?status=Scheduled');
    expect(within(scheduledCard).getByText('0')).toHaveClass('text-gray-400');
  });

  it('clicking a stat card switches to the filtered table — only then is the list fetched', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /In Progress/ }));

    expect(await screen.findByText('GDSL60-009')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/maintenance?status=In%20Progress');
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ status: 'In Progress' }));
  });

  it('browser Back from a filtered table returns to the summary', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();

    await user.click(await screen.findByRole('link', { name: /In Progress/ }));
    await screen.findByText('GDSL60-009');

    await user.click(screen.getByRole('button', { name: 'back-probe' }));

    expect(await screen.findByRole('link', { name: /Completed/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(/\/maintenance$/);
  });

  it('the All pill from a filtered table returns to the summary too', async () => {
    const user = userEvent.setup();
    const { container } = renderPage('/maintenance?status=Completed');
    await screen.findByText('NK-Z6M3-003');

    await user.click(screen.getByRole('button', { name: 'All' }));

    expect(await screen.findByRole('link', { name: /In Progress/ })).toBeInTheDocument();
    expect(container.querySelector('table')).not.toBeInTheDocument();
  });

  it('a ?status= deep link renders the filtered table directly and never fetches the summary', async () => {
    const { container } = renderPage('/maintenance?status=Completed');

    expect(await screen.findByText('NK-Z6M3-003')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(maintenanceApi.getMaintenanceSummary).not.toHaveBeenCalled();
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ status: 'Completed' }));
  });

  it('an ?inventory= deep link with no status shows the full "All results" table, not the summary', async () => {
    mockListMaintenance([{ ...IN_PROGRESS_ROW, inventory_id: 9 }]);
    const { container } = renderPage('/maintenance?inventory=9');
    await screen.findByText('GDSL60-009');

    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'All results' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Scheduled/ })).not.toBeInTheDocument();
    expect(maintenanceApi.getMaintenanceSummary).not.toHaveBeenCalled();
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ inventory: '9' }));
    expect(screen.getByText('Filtered to unit #9')).toBeInTheDocument();
  });

  it('a summary fetch failure shows the banner, never a blank page', async () => {
    maintenanceApi.getMaintenanceSummary.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load the summary. Please try again.');
  });

  it('an open log offers the next stage, the completion form, and a cancel path', async () => {
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Move this job on')).toBeInTheDocument();
    // In Progress sits at index 3, so the only intermediate stage ahead of it
    // is Testing — the button names the actual next step rather than a
    // generic "Start" that stopped describing the pipeline.
    expect(within(dialog).getByRole('button', { name: 'Move to Testing' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel this job' })).toBeInTheDocument();
  });

  it('the tracker marks visited stages done, unvisited earlier ones skipped, and later ones pending', async () => {
    maintenanceApi.getMaintenance.mockResolvedValue({
      ...IN_PROGRESS_ROW,
      assessment_id: null,
      // Went straight from Scheduled to In Progress: Diagnosing and Awaiting
      // Parts were never entered, so they must NOT read as work that was done.
      events: [
        { event_id: 1, from_stage: null, to_stage: 'Scheduled', note: null, recorded_at: '2026-07-06 09:00:00', recorded_by_name: 'Juan Cruz' },
        { event_id: 2, from_stage: 'Scheduled', to_stage: 'In Progress', note: 'Bench free', recorded_at: '2026-07-06 10:00:00', recorded_by_name: 'Juan Cruz' },
      ],
    });
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Step 4 of 6')).toBeInTheDocument();
    // Two stages behind the current one were never visited.
    expect(within(dialog).getAllByText('skipped')).toHaveLength(2);
    // The event's own note and actor surface on the timeline.
    expect(within(dialog).getByText('Bench free')).toBeInTheDocument();
    expect(within(dialog).getAllByText(/Juan Cruz/).length).toBeGreaterThan(0);
  });

  it('a cancelled log shows why it stopped and offers no way to move it', async () => {
    mockListMaintenance([{ ...IN_PROGRESS_ROW, status: 'Cancelled' }]);
    maintenanceApi.getMaintenance.mockResolvedValue({
      ...IN_PROGRESS_ROW,
      status: 'Cancelled',
      assessment_id: null,
      events: [
        { event_id: 1, from_stage: null, to_stage: 'Scheduled', note: null, recorded_at: '2026-07-15 10:00:00', recorded_by_name: 'Juan Cruz' },
        { event_id: 2, from_stage: 'Scheduled', to_stage: 'Cancelled', note: 'Booked against the wrong unit', recorded_at: '2026-07-15 16:40:00', recorded_by_name: 'Juan Cruz' },
      ],
    });
    const user = userEvent.setup();
    renderPage('/maintenance?status=Cancelled');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/released without repair/)).toBeInTheDocument();
    expect(within(dialog).getByText('Booked against the wrong unit')).toBeInTheDocument();
    // Terminal: no move, no complete, no second cancel.
    expect(within(dialog).queryByText('Move this job on')).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Mark completed' })).not.toBeInTheDocument();
  });

  it('a Completed log is terminal — nothing left to move', async () => {
    maintenanceApi.getMaintenance.mockResolvedValue({ ...COMPLETED_ROW, assessment_id: null, assessment_severity: null, assessment_description: null });
    const user = userEvent.setup();
    renderPage('/maintenance?status=Completed');
    await user.click(await screen.findByText('NK-Z6M3-003'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText('Move this job on')).not.toBeInTheDocument();
  });

  it('cancelling requires a reason before the button is usable', async () => {
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel this job' }));

    // The confirm button is the one inside the opened form; it stays disabled
    // until a reason is typed, so the server's 422 is never the first the user
    // hears of the requirement.
    const confirm = within(dialog).getAllByRole('button', { name: 'Cancel this job' }).pop();
    expect(confirm).toBeDisabled();

    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Duplicate booking');
    expect(confirm).toBeEnabled();

    await user.click(confirm);
    await waitFor(() =>
      expect(maintenanceApi.updateMaintenanceStatus).toHaveBeenCalledWith(2, {
        status: 'Cancelled',
        note: 'Duplicate booking',
      })
    );
  });

  it('?log= opens that log from the summary view, where no table is mounted', async () => {
    // The damage detail links here with a specific log number. The summary
    // view renders no table at all, so a modal owned by the table could never
    // have opened for this URL — it used to link to ?inventory= and land on a
    // unit-filtered list instead of the log it named.
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_1_DAMAGE_DETAIL);
    renderPage('/maintenance?log=1');

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Maintenance #1')).toBeInTheDocument();
    await waitFor(() => expect(maintenanceApi.getMaintenance).toHaveBeenCalledWith(1));
    // Still the summary — the deep link opened a log without changing the view.
    expect(maintenanceApi.listMaintenance).not.toHaveBeenCalled();
  });

  it('closing the detail modal clears ?log= from the URL', async () => {
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_1_DAMAGE_DETAIL);
    const user = userEvent.setup();
    renderPage('/maintenance?log=1');

    const dialog = await screen.findByRole('dialog');
    // Two Close affordances — the header × and the footer button; the footer
    // one is what a reader reaches for.
    await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).pop());

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/maintenance'));
    expect(screen.getByTestId('location')).not.toHaveTextContent('log=1');
  });

  it('a damage-spawned log shows its origin line', async () => {
    mockListMaintenance([{ ...COMPLETED_ROW, maintenance_id: 1, serial_number: 'MF055-011' }]);
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_1_DAMAGE_DETAIL);
    const user = userEvent.setup();
    renderPage('/maintenance?status=Completed');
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
    renderPage('/maintenance?status=In+Progress');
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

  it('a successful create refreshes the currently visible table', async () => {
    inventoryApi.listInventory.mockResolvedValue({
      rows: [{ inventory_id: 4, serial_number: 'RF2470-004', model: 'RF 24-70mm f/2.8L IS USM', brand: 'Canon', availability: 'Available' }],
      total: 1,
      page: 1,
      pageSize: 100,
    });
    maintenanceApi.createMaintenance.mockResolvedValue({ maintenance_id: 99 });
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await screen.findByText('GDSL60-009');

    maintenanceApi.listMaintenance.mockClear();

    await user.click(screen.getByRole('button', { name: 'New Log' }));
    const dialog = await screen.findByRole('dialog');
    await user.selectOptions(await within(dialog).findByLabelText(/Unit/), '4');
    await user.selectOptions(within(dialog).getByLabelText(/Type/), 'Preventive');
    await user.click(within(dialog).getByRole('button', { name: 'Create log' }));

    await waitFor(() => expect(maintenanceApi.listMaintenance).toHaveBeenCalled());
  });
});
