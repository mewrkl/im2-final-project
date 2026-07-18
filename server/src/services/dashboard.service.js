// Operational landing-screen snapshot — Staff-visible (no admin-report data,
// just live counts + the two operational lists). Same lazy overdue flip
// ordering as reports.service.js (ADR-0009): always on the pool, before any
// SELECT below, never inside a transaction.

import pool from '../db/pool.js';
import * as rentalsDb from '../db/rentals.js';
import * as dashboardDb from '../db/dashboard.js';

// Bento cell preview size — how many rows each table shows before
// "View all ->" hands off to the full paginated page. Each table pairs its
// bounded preview with a separate true-count query, same pattern the old
// awaiting/outstanding tables used.
const PREVIEW_LIMIT = 8;

export async function getDashboard() {
  await rentalsDb.markOverdue(pool);

  // Separately awaited, not Promise.all (ADR-0010).
  const active_rentals = await dashboardDb.countRentalsByStatus(pool, 'Active');
  const overdue_rentals = await dashboardDb.countRentalsByStatus(pool, 'Overdue');
  const available_units = await dashboardDb.countAvailableUnits(pool);
  const held_deposit_total = await dashboardDb.sumHeldDeposits(pool);
  const outstanding_balances = await dashboardDb.countOutstandingUncovered(pool);

  // Two independent tables, each with its own bounded preview + true count —
  // no shared LIMIT, so a pile in one can never crowd a row out of the other.
  const openRows = await dashboardDb.listOpenRentals(pool, { limit: PREVIEW_LIMIT });
  const openTotal = await dashboardDb.countOpenRentals(pool);

  const overdueRows = await dashboardDb.listOverdueReturns(pool, { limit: PREVIEW_LIMIT });
  const overdueTotal = await dashboardDb.countOverdueReturns(pool);

  const fleetByAvailability = await dashboardDb.fleetByAvailability(pool);

  const revenue_30d = await dashboardDb.revenueLast30Days(pool);

  return {
    stats: { active_rentals, overdue_rentals, available_units, held_deposit_total, outstanding_balances },
    open: { rows: openRows, total: openTotal },
    overdue: { rows: overdueRows, total: overdueTotal },
    fleet: { by_availability: fleetByAvailability },
    revenue_30d,
  };
}

export default { getDashboard };
