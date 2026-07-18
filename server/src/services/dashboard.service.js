// Operational landing-screen snapshot — Staff-visible (no admin-report data,
// just live counts + the two operational lists). Same lazy overdue flip
// ordering as reports.service.js (ADR-0009): always on the pool, before any
// SELECT below, never inside a transaction.

import pool from '../db/pool.js';
import * as rentalsDb from '../db/rentals.js';
import * as dashboardDb from '../db/dashboard.js';

// Bento cell preview size — how many rows each sectioned table shows before
// "View all ->" hands off to the full paginated page. Each section pairs its
// bounded preview with a separate true-count query, same pattern the old
// awaiting/outstanding tables used. Lowered from 8 to 6 as part of the
// sectioned reshape (three sections on one screen now, not one merged feed).
const PREVIEW_LIMIT = 6;

export async function getDashboard() {
  await rentalsDb.markOverdue(pool);

  // Separately awaited, not Promise.all (ADR-0010).
  const active_rentals = await dashboardDb.countRentalsByStatus(pool, 'Active');
  const overdue_rentals = await dashboardDb.countRentalsByStatus(pool, 'Overdue');
  const available_units = await dashboardDb.countAvailableUnits(pool);
  const held_deposit_total = await dashboardDb.sumHeldDeposits(pool);
  const outstanding_balances = await dashboardDb.countOutstandingUncovered(pool);

  // Three independent sections, each with its own bounded preview + true
  // count — no shared LIMIT, so an Overdue pile can never crowd a healthy
  // Active rental out of its own section.
  const actionReturnsRows = await dashboardDb.listActionReturns(pool, { limit: PREVIEW_LIMIT });
  const actionReturnsTotal = await dashboardDb.countActionReturns(pool);

  const settlementRows = await dashboardDb.listSettlementQueue(pool, { limit: PREVIEW_LIMIT });
  const settlementTotal = await dashboardDb.countSettlementQueue(pool);

  const activeRows = await dashboardDb.listActiveRentals(pool, { limit: PREVIEW_LIMIT });
  const activeTotal = await dashboardDb.countActiveRentals(pool);

  const fleetByAvailability = await dashboardDb.fleetByAvailability(pool);

  const revenue_30d = await dashboardDb.revenueLast30Days(pool);

  return {
    stats: { active_rentals, overdue_rentals, available_units, held_deposit_total, outstanding_balances },
    action_returns: { rows: actionReturnsRows, total: actionReturnsTotal },
    action_settlements: { rows: settlementRows, total: settlementTotal },
    active: { rows: activeRows, total: activeTotal },
    fleet: { by_availability: fleetByAvailability },
    revenue_30d,
  };
}

export default { getDashboard };
