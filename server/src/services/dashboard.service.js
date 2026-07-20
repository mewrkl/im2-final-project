// Operational landing-screen snapshot — Staff-visible (no admin-report data,
// just live counts + the two operational lists: a recency feed of ordinary
// rentals, and the merged Overdue/Penalty-pending/Balance-owed attention
// queue). Same lazy overdue flip ordering as reports.service.js (ADR-0009):
// always on the pool, before any SELECT below, never inside a transaction.

import pool from '../db/pool.js';
import * as rentalsDb from '../db/rentals.js';
import * as dashboardDb from '../db/dashboard.js';

// Bento cell preview size — how many rows each table shows. Recent rentals
// has no "View all" total to pair with (a recency feed's total is
// meaningless); Needs-attention pairs its preview with a true combined count
// across its three merged classes.
const PREVIEW_LIMIT = 5;

export async function getDashboard() {
  await rentalsDb.markOverdue(pool);

  // Separately awaited, not Promise.all (ADR-0010).
  const active_rentals = await dashboardDb.countRentalsByStatus(pool, 'Active');
  const overdue_rentals = await dashboardDb.countRentalsByStatus(pool, 'Overdue');
  const available_units = await dashboardDb.countAvailableUnits(pool);
  const held_deposit_total = await dashboardDb.sumHeldDeposits(pool);
  const outstanding_balances = await dashboardDb.countOutstandingUncovered(pool);

  // Recent rentals and Needs attention are independent queries with
  // independent LIMITs — and, more importantly, Recent rentals' own WHERE
  // excludes every rental Needs-attention claims, so a pile in one can never
  // crowd a row out of the other or double-list the same rental.
  const recentRows = await dashboardDb.listRecentRentals(pool, { limit: PREVIEW_LIMIT });

  const attentionRows = await dashboardDb.listAttention(pool, { limit: PREVIEW_LIMIT });
  // { overdue, penalty_pending, balance_owed, total } — the card shows the
  // total as its badge and the three arms as links into the matching Rentals
  // filter, so every number here has a list behind it.
  const attentionCounts = await dashboardDb.countAttention(pool);

  const fleetByAvailability = await dashboardDb.fleetByAvailability(pool);

  const revenue_3m = await dashboardDb.revenueLast3Months(pool);

  return {
    stats: { active_rentals, overdue_rentals, available_units, held_deposit_total, outstanding_balances },
    recent: { rows: recentRows },
    attention: {
      rows: attentionRows,
      total: attentionCounts.total,
      by_class: {
        overdue: attentionCounts.overdue,
        penalty_pending: attentionCounts.penalty_pending,
        balance_owed: attentionCounts.balance_owed,
      },
    },
    fleet: { by_availability: fleetByAvailability },
    revenue_3m,
  };
}

export default { getDashboard };
