// Operational landing-screen snapshot — Staff-visible (no admin-report data,
// just live counts + the two operational lists). Same lazy overdue flip
// ordering as reports.service.js (ADR-0009): always on the pool, before any
// SELECT below, never inside a transaction.

import pool from '../db/pool.js';
import * as rentalsDb from '../db/rentals.js';
import * as dashboardDb from '../db/dashboard.js';

export async function getDashboard() {
  await rentalsDb.markOverdue(pool);

  // Separately awaited, not Promise.all (ADR-0010).
  const active_rentals = await dashboardDb.countRentalsByStatus(pool, 'Active');
  const overdue_rentals = await dashboardDb.countRentalsByStatus(pool, 'Overdue');
  const available_units = await dashboardDb.countAvailableUnits(pool);
  const held_deposit_total = await dashboardDb.sumHeldDeposits(pool);
  const outstanding_balances = await dashboardDb.countOutstandingUncovered(pool);
  const due_today = await rentalsDb.listDueToday(pool);
  const overdue = await rentalsDb.listOverdue(pool);
  const active = await rentalsDb.list(pool, { status: 'Active' });
  const awaiting_settlement = await dashboardDb.listAwaitingSettlement(pool);
  const outstanding = await dashboardDb.listOutstandingBalances(pool, { limit: 8 });

  return {
    stats: { active_rentals, overdue_rentals, available_units, held_deposit_total, outstanding_balances },
    due_today,
    overdue,
    active,
    awaiting_settlement,
    outstanding,
  };
}

export default { getDashboard };
