import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import Maintenance from './Maintenance.jsx';
import * as maintenanceApi from '../api/maintenance.js';
import * as inventoryApi from '../api/inventory.js';
import { EnumsContext } from '../context/EnumsContext.jsx';
import { ToastProvider } from '../context/ToastContext.jsx';

// getMaintenanceSummary is deliberately NOT mocked here: the page no longer
// imports or calls it (the summary/bento landing was reverted back to the
// stage-grouped table view), so a stray call would blow up with "is not a
// function" instead of silently passing.
vi.mock('../api/maintenance.js', () => ({
  listMaintenance: vi.fn(),
  getMaintenance: vi.fn(),
  createMaintenance: vi.fn(),
  updateMaintenanceStatus: vi.fn(),
  updateMaintenanceEstimate: vi.fn(),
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

// One row per pipeline stage, so the grouped "All" view has something to show
// in every section. Cost fields are varied on purpose: SCHEDULED has neither
// figure (nothing quoted yet), DIAGNOSING has only an estimate, COMPLETED has
// both (billed on quote) — exercising all three branches of the Cost column.
const SCHEDULED_ROW = {
  maintenance_id: 10,
  inventory_id: 20,
  serial_number: 'CN-EOSR5-020',
  model: 'EOS R5',
  brand: 'Canon',
  maintenance_type: 'Preventive',
  status: 'Scheduled',
  description: 'Firmware check',
  estimated_cost: null,
  actual_cost: null,
  performed_by: null,
  started_at: null,
  completed_at: null,
  created_at: '2026-07-18 08:00:00',
};

const DIAGNOSING_ROW = {
  maintenance_id: 11,
  inventory_id: 21,
  serial_number: 'SN-A7IV-021',
  model: 'A7 IV',
  brand: 'Sony',
  maintenance_type: 'Corrective',
  status: 'Diagnosing',
  description: 'Shutter fault',
  estimated_cost: '375.00',
  actual_cost: null,
  performed_by: 'Juan Cruz',
  started_at: '2026-07-17 09:00:00',
  completed_at: null,
  created_at: '2026-07-17 08:30:00',
};

const AWAITING_PARTS_ROW = {
  maintenance_id: 12,
  inventory_id: 22,
  serial_number: 'GD-AD200-022',
  model: 'AD200Pro',
  brand: 'Godox',
  maintenance_type: 'Corrective',
  status: 'Awaiting Parts',
  description: 'Battery door replacement',
  estimated_cost: '220.00',
  actual_cost: null,
  performed_by: 'Juan Cruz',
  started_at: '2026-07-16 09:00:00',
  completed_at: null,
  created_at: '2026-07-16 08:30:00',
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

const TESTING_ROW = {
  maintenance_id: 13,
  inventory_id: 23,
  serial_number: 'NK-D850-023',
  model: 'D850',
  brand: 'Nikon',
  maintenance_type: 'Calibration',
  status: 'Testing',
  description: 'AF calibration check',
  estimated_cost: '150.00',
  actual_cost: null,
  performed_by: 'Juan Cruz',
  started_at: '2026-07-15 09:00:00',
  completed_at: null,
  created_at: '2026-07-15 08:30:00',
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

const CANCELLED_ROW = {
  maintenance_id: 14,
  inventory_id: 24,
  serial_number: 'MF055-024',
  model: 'MT055 Aluminum Tripod',
  brand: 'Manfrotto',
  maintenance_type: 'Corrective',
  status: 'Cancelled',
  description: 'Booked in error',
  estimated_cost: null,
  actual_cost: null,
  performed_by: null,
  started_at: null,
  completed_at: null,
  created_at: '2026-07-14 08:00:00',
};

const ALL_STAGE_ROWS = [
  SCHEDULED_ROW,
  DIAGNOSING_ROW,
  AWAITING_PARTS_ROW,
  IN_PROGRESS_ROW,
  TESTING_ROW,
  COMPLETED_ROW,
  CANCELLED_ROW,
];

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

// The real server filters by `status` (+ optional `inventory`); each
// StageSection/paginated view issues its own listMaintenance() call scoped
// to what it's showing.
function mockListMaintenance(rows = ALL_STAGE_ROWS) {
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

// Each grouped section's disclosure is an `<h2><button aria-expanded
// aria-controls>…</button></h2>` — the button's own text includes the
// title, count, and summary, so it can't be matched by an exact role name.
// The plain-text filter pill for the same word has no `aria-expanded`
// attribute, which is what disambiguates the two.
function sectionToggle(title) {
  return screen
    .getAllByRole('button')
    .find((btn) => btn.hasAttribute('aria-expanded') && within(btn).queryByText(title));
}

function sectionEl(title) {
  return sectionToggle(title).closest('section');
}

async function openSection(user, title) {
  await user.click(sectionToggle(title));
  return sectionEl(title);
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
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_2_DETAIL);
    inventoryApi.listInventory.mockResolvedValue({ rows: [], total: 0, page: 1, pageSize: 100 });
  });

  it('the All view lands as seven collapsed bars, in enum order — counts and summaries fetched, no rows in the DOM', async () => {
    const { container } = renderPage();

    // Counts arrive asynchronously; the bars themselves are on screen at
    // once, closed.
    expect(await within(sectionToggle('Scheduled')).findByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Diagnosing')).getByText('1')).toBeInTheDocument();
    expect(within(sectionToggle('Cancelled')).getByText('1')).toBeInTheDocument();

    const headings = screen.getAllByRole('heading', { level: 2 });
    expect(headings).toHaveLength(7);
    ENUMS.maintenanceStatus.forEach((status, i) => {
      expect(within(headings[i]).getByText(status)).toBeInTheDocument();
    });

    expect(screen.getByText('Booked, not yet started')).toBeInTheDocument();
    expect(screen.getByText('Being inspected to find the fault')).toBeInTheDocument();
    expect(screen.getByText('Fault known — waiting on a part or supplier')).toBeInTheDocument();
    expect(screen.getByText('On the bench, being repaired or serviced')).toBeInTheDocument();
    expect(screen.getByText('Repair complete — verifying before release')).toBeInTheDocument();
    expect(screen.getByText('Released back to inventory')).toBeInTheDocument();
    expect(screen.getByText('Booked, then withdrawn without repair')).toBeInTheDocument();

    for (const title of ENUMS.maintenanceStatus) {
      expect(sectionToggle(title)).toHaveAttribute('aria-expanded', 'false');
    }
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(screen.queryByText('CN-EOSR5-020')).not.toBeInTheDocument();
    expect(screen.queryByText('MF055-024')).not.toBeInTheDocument();

    // Every section fetches on landing regardless of its closed state — the
    // closed bar's own count still has to be true.
    for (const status of ENUMS.maintenanceStatus) {
      expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ status }));
    }
  });

  it('an open (non-terminal) stage only offers "View all" once its rows are actually truncated', async () => {
    maintenanceApi.listMaintenance.mockImplementation(({ status, page = 1, pageSize = 20 } = {}) => {
      if (status === 'Scheduled') return Promise.resolve({ rows: [SCHEDULED_ROW], total: 1, page, pageSize });
      if (status === 'Diagnosing') return Promise.resolve({ rows: [DIAGNOSING_ROW], total: 150, page, pageSize });
      return Promise.resolve({ rows: [], total: 0, page, pageSize });
    });
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Scheduled')).findByText('1');

    const scheduledSection = await openSection(user, 'Scheduled');
    expect(within(scheduledSection).queryByRole('button', { name: 'View all →' })).not.toBeInTheDocument();

    const diagnosingSection = await openSection(user, 'Diagnosing');
    expect(within(diagnosingSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();
  });

  it('a terminal stage (Completed/Cancelled) offers "View all" whenever it has any rows, even untruncated', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Completed')).findByText('1');

    const completedSection = await openSection(user, 'Completed');
    expect(within(completedSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();

    const cancelledSection = await openSection(user, 'Cancelled');
    expect(within(cancelledSection).getByRole('button', { name: 'View all →' })).toBeInTheDocument();
  });

  it('clicking "View all" on a stage section switches to that stage\'s single paginated table', async () => {
    const user = userEvent.setup();
    const { container } = renderPage();
    await within(sectionToggle('Completed')).findByText('1');

    const completedSection = await openSection(user, 'Completed');
    await user.click(within(completedSection).getByRole('button', { name: 'View all →' }));

    expect(await screen.findByRole('heading', { name: 'Completed' })).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.queryByText('CN-EOSR5-020')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/maintenance?status=Completed');
  });

  it('the Cost column shows actual cost, else an estimate tagged "est.", else "Awaiting quote"', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Scheduled')).findByText('1');

    const scheduledSection = await openSection(user, 'Scheduled');
    const scheduledRow = within(scheduledSection).getByText('CN-EOSR5-020').closest('tr');
    expect(within(scheduledRow).getByText('Awaiting quote')).toBeInTheDocument();

    // MoneyCell splits the peso sign and amount into separate spans (same
    // idiom as Deposits.test.jsx), so the amount is checked without the ₱.
    const diagnosingSection = await openSection(user, 'Diagnosing');
    const diagnosingRow = within(diagnosingSection).getByText('SN-A7IV-021').closest('tr');
    expect(within(diagnosingRow).getByText('375.00')).toBeInTheDocument();
    expect(within(diagnosingRow).getByText('est.')).toBeInTheDocument();

    const completedSection = await openSection(user, 'Completed');
    const completedRow = within(completedSection).getByText('NK-Z6M3-003').closest('tr');
    expect(within(completedRow).getByText('500.00')).toBeInTheDocument();
    expect(within(completedRow).queryByText('est.')).not.toBeInTheDocument();
  });

  it('the Stage column pairs the badge with a pipeline position, and a Cancelled row gets no counter', async () => {
    const user = userEvent.setup();
    renderPage();
    await within(sectionToggle('Scheduled')).findByText('1');

    const scheduledSection = await openSection(user, 'Scheduled');
    const scheduledRow = within(scheduledSection).getByText('CN-EOSR5-020').closest('tr');
    expect(within(scheduledRow).getByText('1 of 6')).toBeInTheDocument();

    const completedSection = await openSection(user, 'Completed');
    const completedRow = within(completedSection).getByText('NK-Z6M3-003').closest('tr');
    expect(within(completedRow).getByText('6 of 6')).toBeInTheDocument();

    const cancelledSection = await openSection(user, 'Cancelled');
    const cancelledRow = within(cancelledSection).getByText('MF055-024').closest('tr');
    expect(within(cancelledRow).queryByText(/of 6/)).not.toBeInTheDocument();
  });

  it('a ?status= deep link renders only the filtered table, never the grouped stage sections', async () => {
    const { container } = renderPage('/maintenance?status=Completed');

    expect(await screen.findByText('NK-Z6M3-003')).toBeInTheDocument();
    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Scheduled' })).not.toBeInTheDocument();
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledTimes(1);
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ status: 'Completed' }));
  });

  it('an ?inventory= deep link with no status shows every stage for that unit in one "All results" table', async () => {
    mockListMaintenance([{ ...IN_PROGRESS_ROW, inventory_id: 9 }]);
    const { container } = renderPage('/maintenance?inventory=9');
    await screen.findByText('GDSL60-009');

    expect(container.querySelector('table')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'All results' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Scheduled' })).not.toBeInTheDocument();
    expect(maintenanceApi.listMaintenance).toHaveBeenCalledWith(expect.objectContaining({ inventory: '9' }));
    expect(screen.getByText('Filtered to unit #9')).toBeInTheDocument();
  });

  it('clearing the ?inventory= chip returns to the grouped stage view', async () => {
    mockListMaintenance([{ ...IN_PROGRESS_ROW, inventory_id: 9 }]);
    const user = userEvent.setup();
    renderPage('/maintenance?inventory=9');
    await screen.findByText('GDSL60-009');

    await user.click(screen.getByRole('button', { name: 'Clear' }));

    expect(await within(sectionToggle('Scheduled')).findByText('Scheduled')).toBeInTheDocument();
    expect(screen.getByTestId('location')).not.toHaveTextContent('inventory=9');
  });

  it('an open mid-pipeline log leads with the next-stage move, tucks completion away, and offers a cancel path', async () => {
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Move this job on')).toBeInTheDocument();
    // In Progress sits at index 3, so the only stage ahead of it is Testing —
    // the primary button names that single step.
    expect(within(dialog).getByRole('button', { name: 'Move to Testing' })).toBeInTheDocument();
    // Completing before the last stage is possible but deliberately quiet: the
    // "Mark completed" button is behind a "Complete this job now" disclosure,
    // so a reflex click on the primary button can't end a repair mid-flight.
    expect(within(dialog).queryByRole('button', { name: 'Mark completed' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Complete this job now' }));
    expect(within(dialog).getByRole('button', { name: 'Mark completed' })).toBeInTheDocument();

    expect(within(dialog).getByRole('button', { name: 'Cancel this job' })).toBeInTheDocument();
  });

  it('a log at the last working stage completes directly — the completion form is the primary action', async () => {
    mockListMaintenance([TESTING_ROW]);
    maintenanceApi.getMaintenance.mockResolvedValue({
      ...TESTING_ROW,
      assessment_id: null,
      assessment_severity: null,
      assessment_description: null,
      events: [],
    });
    maintenanceApi.updateMaintenanceStatus.mockResolvedValue({ ...TESTING_ROW, status: 'Completed', actual_cost: '150.00' });
    const user = userEvent.setup();
    renderPage('/maintenance?status=Testing');
    await user.click(await screen.findByText('NK-D850-023'));

    const dialog = await screen.findByRole('dialog');
    // Nothing left to move to — no "Move this job on"; completion is front and
    // centre (its own primary button), not a tucked-away secondary action.
    expect(within(dialog).queryByText('Move this job on')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Finish this job')).toBeInTheDocument();
    // Actual cost pre-fills from the estimate (150), so completing is one click.
    await user.click(within(dialog).getByRole('button', { name: 'Mark completed' }));
    await waitFor(() =>
      expect(maintenanceApi.updateMaintenanceStatus).toHaveBeenCalledWith(13, { status: 'Completed', actual_cost: 150 })
    );
  });

  it('a Scheduled log leads with the next step and offers an explicit skip to a later stage', async () => {
    mockListMaintenance([SCHEDULED_ROW]);
    maintenanceApi.getMaintenance.mockResolvedValue({
      ...SCHEDULED_ROW,
      assessment_id: null,
      assessment_severity: null,
      assessment_description: null,
      events: [],
    });
    maintenanceApi.updateMaintenanceStatus.mockResolvedValue({ ...SCHEDULED_ROW, status: 'In Progress' });
    const user = userEvent.setup();
    renderPage('/maintenance?status=Scheduled');
    await user.click(await screen.findByText('CN-EOSR5-020'));

    const dialog = await screen.findByRole('dialog');
    // Default: advance one step to Diagnosing.
    expect(within(dialog).getByRole('button', { name: 'Move to Diagnosing' })).toBeInTheDocument();
    // Skipping is an explicit, secondary choice — a Scheduled job with several
    // stages ahead can jump straight to, say, In Progress.
    await user.click(within(dialog).getByRole('button', { name: 'Skip to a later stage' }));
    const picker = within(dialog).getByRole('combobox');
    await user.selectOptions(picker, 'In Progress');
    await user.click(within(dialog).getByRole('button', { name: 'Move to In Progress' }));
    await waitFor(() =>
      expect(maintenanceApi.updateMaintenanceStatus).toHaveBeenCalledWith(10, { status: 'In Progress' })
    );
  });

  it('an open log offers the estimate editor via a Revise link, seeded from the current estimate, and saves it without closing', async () => {
    maintenanceApi.updateMaintenanceEstimate.mockResolvedValue({ ...IN_PROGRESS_ROW, estimated_cost: '425.00' });
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    // Collapsed by default (the #1 length complaint) — revealed by the Revise
    // link that sits on the Estimated cost row.
    await user.click(within(dialog).getByRole('button', { name: 'Revise' }));
    const estimateInput = within(dialog).getByPlaceholderText('What the job is expected to cost');
    expect(estimateInput).toHaveValue(350);

    await user.clear(estimateInput);
    await user.type(estimateInput, '425');
    await user.click(within(dialog).getByRole('button', { name: 'Save estimate' }));

    await waitFor(() =>
      expect(maintenanceApi.updateMaintenanceEstimate).toHaveBeenCalledWith(2, { estimated_cost: 425 })
    );
    // Exercises the FULL page, not the modal in isolation: onUpdated wiring
    // (Maintenance.jsx) refreshes the grouped list and fires a toast, and
    // that re-render must not carry the modal down with it. A render-timing
    // coincidence would pass an immediate assertion, so wait for the toast
    // (the visible sign the refresh actually ran) before checking the
    // dialog is still there and showing the value the server sent back.
    await screen.findByText('Log updated');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(await within(screen.getByRole('dialog')).findByText('₱425.00')).toBeInTheDocument();
  });

  it('a stage move (unlike an estimate revision) closes the modal, refreshes the list, and toasts', async () => {
    maintenanceApi.updateMaintenanceStatus.mockResolvedValue({ ...IN_PROGRESS_ROW, status: 'Testing' });
    const user = userEvent.setup();
    renderPage('/maintenance?status=In+Progress');
    await user.click(await screen.findByText('GDSL60-009'));

    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Move to Testing' }));

    await waitFor(() => expect(maintenanceApi.updateMaintenanceStatus).toHaveBeenCalledWith(2, { status: 'Testing' }));
    await screen.findByText('Log updated');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('a terminal (Completed) log offers no estimate editor', async () => {
    maintenanceApi.getMaintenance.mockResolvedValue({ ...COMPLETED_ROW, assessment_id: null, assessment_severity: null, assessment_description: null });
    const user = userEvent.setup();
    renderPage('/maintenance?status=Completed');
    await user.click(await screen.findByText('NK-Z6M3-003'));

    const dialog = await screen.findByRole('dialog');
    // No Revise link on the Estimated cost row once the job is closed.
    expect(within(dialog).queryByRole('button', { name: 'Revise' })).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Revise the estimate')).not.toBeInTheDocument();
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

  it('?log= opens that log from the grouped stage view, which stays mounted underneath', async () => {
    // The damage detail links here with a specific log number. The modal is
    // page-level (not owned by any one table), so it has to open over the
    // grouped "All" view too — it used to only work by linking to
    // ?inventory= and landing on a unit-filtered list instead of the log
    // it named.
    maintenanceApi.getMaintenance.mockResolvedValue(LOG_1_DAMAGE_DETAIL);
    renderPage('/maintenance?log=1');

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Maintenance #1')).toBeInTheDocument();
    await waitFor(() => expect(maintenanceApi.getMaintenance).toHaveBeenCalledWith(1));
    // The grouped stage sections are still there underneath — ?log= didn't
    // switch the view to a filtered table.
    expect(sectionToggle('Scheduled')).toBeInTheDocument();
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

    // Unit is a search combobox now: focus opens the list, then pick the row.
    const unitInput = await within(dialog).findByRole('combobox', { name: /Unit/ });
    await user.click(unitInput);
    await user.click(within(dialog).getByRole('option', { name: /RF2470-004/ }));
    // Type is a radio-card group; the card's accessible name starts with the
    // enum word, so match on it rather than the whole label+description.
    await user.click(within(dialog).getByRole('radio', { name: /Preventive/ }));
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
    const unitInput = await within(dialog).findByRole('combobox', { name: /Unit/ });
    await user.click(unitInput);
    await user.click(within(dialog).getByRole('option', { name: /RF2470-004/ }));
    await user.click(within(dialog).getByRole('radio', { name: /Preventive/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Create log' }));

    await waitFor(() => expect(maintenanceApi.listMaintenance).toHaveBeenCalled());
  });
});
