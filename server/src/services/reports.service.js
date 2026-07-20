// Read-only module — every report runs on the pool, never inside a
// transaction (ADR-0009/ADR-0010). No server-side default date range: a
// default would silently widen the queried range on a missing param, which
// is the exact silent-failure class this module exists to catch.

import pool from '../db/pool.js';
import * as reportsDb from '../db/reports.js';
import { REVENUE_GRANULARITIES } from '../db/reports.js';
import * as rentalsDb from '../db/rentals.js';
import { required, date, positiveInt, enumOf } from '../shared/validate.js';
import { ENUMS } from '../shared/enums.js';
import { AppError } from '../shared/AppError.js';

/** start/end are both required and validated as real calendar dates, then compared as strings (YYYY-MM-DD is lexicographically ordered — ADR-0006, no JS Date parsing). */
function parseRange(query = {}) {
  const start = date(required(query.start, 'start'), 'start');
  const end = date(required(query.end, 'end'), 'end');
  if (start > end) {
    throw new AppError(400, 'start must be on or before end');
  }
  return { start, end };
}

/** Present -> validated positiveInt; absent -> undefined (filter simply not applied). */
function optionalId(value, field) {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return positiveInt(value, field);
}

export async function rentalHistory(query) {
  const { start, end } = parseRange(query);
  const customer = optionalId(query.customer, 'customer');
  const category = optionalId(query.category, 'category');
  const unit = optionalId(query.unit, 'unit');
  // Not an id — absent means skip, else it must be a real deposit status
  // (enumOf 400s on anything else), mirroring revenueByPeriod's granularity.
  const deposit =
    query.deposit === undefined || query.deposit === null || query.deposit === ''
      ? undefined
      : enumOf(query.deposit, ENUMS.depositStatus, 'deposit');

  // The only report whose row content (the `status` column) depends on the
  // lazy overdue flip (ADR-0009) — always a plain pool await, never wrapped
  // in a transaction, and always run before the SELECT below.
  await rentalsDb.markOverdue(pool);
  return reportsDb.rentalHistory(pool, { start, end, customer, category, unit, deposit });
}

/**
 * Joins the utilization and maintenance halves of one row set on `keyField`.
 *
 * Deliberately a keyed lookup rather than a positional zip. Both source
 * queries LEFT JOIN off the same base and so return the same population
 * today, but they carry different ORDER BYs (utilization sorts by
 * times_rented, maintenance by total_cost) — zipping by index would pair a
 * unit's revenue with a different unit's repair bill and produce a table
 * that looks entirely plausible while being wrong on every row.
 *
 * A unit absent from the maintenance side means "no completed repairs in
 * range", which is 0, not unknown — so the default is 0 rather than null.
 */
function mergeByKey(utilRows, maintRows, keyField) {
  const maintByKey = new Map(maintRows.map((row) => [row[keyField], row]));
  return utilRows.map((row) => {
    const maint = maintByKey.get(row[keyField]);
    const revenue = Number(row.revenue) || 0;
    const totalCost = Number(maint?.total_cost) || 0;
    return {
      ...row,
      log_count: Number(maint?.log_count) || 0,
      total_cost: totalCost,
      // Display-level subtraction of two stored sums — NOT a derived cost.
      // ADR-0026 forbids computing maintenance cost itself; this computes a
      // difference for the screen and is never written back anywhere.
      net: revenue - totalCost,
    };
  });
}

/**
 * Reports 2 + 4, merged: what each unit earned against what it cost to keep.
 *
 * CAVEAT the UI must state: the two measures are windowed on different
 * clocks. Revenue is bounded by `Rentals.rental_date`, upkeep by
 * `Maintenance_Logs.completed_at`. For one range, `net` is therefore
 * "revenue from rentals STARTED in range, minus repairs COMPLETED in range" —
 * a repair finished in January on a December rental lands in only one of the
 * two. Still the number an owner wants when deciding whether to keep a unit;
 * just not a strict per-rental profit.
 */
export async function equipmentPerformance(query) {
  const { start, end } = parseRange(query);
  // Separately awaited, not Promise.all (ADR-0010).
  const utilPerUnit = await reportsDb.utilizationPerUnit(pool, { start, end });
  const maintPerUnit = await reportsDb.maintenanceCostPerUnit(pool, { start, end });
  const utilPerCategory = await reportsDb.utilizationPerCategory(pool, { start, end });
  const maintPerCategory = await reportsDb.maintenanceCostPerCategory(pool, { start, end });

  return {
    perUnit: mergeByKey(utilPerUnit, maintPerUnit, 'inventory_id'),
    perCategory: mergeByKey(utilPerCategory, maintPerCategory, 'category_id'),
  };
}

/**
 * Reports 3 + 5, merged: money withheld from or owed by customers.
 *
 * Same two-clock caveat as above, and the UI must label each section: the
 * deposit rows are bounded by `Rentals.rental_date`, the penalty rows by
 * `Late_Penalties.assessed_at`.
 *
 * Only the penalty DETAIL is fetched. Its rollup by status +
 * resolution_method used to be a second query; it is a strict aggregate of
 * these same rows, so the client derives it instead.
 */
export async function recovery(query) {
  const { start, end } = parseRange(query);
  const deposits = await reportsDb.depositSummary(pool, { start, end });
  const penalties = await reportsDb.penaltyDetail(pool, { start, end });
  return { deposits, penalties };
}

/**
 * Absent granularity means 'day', not 400 — the dashboard's revenue tile
 * deep-links here with only a range, and that link must keep working. An
 * explicitly *wrong* value is still a 400: silently falling back to 'day'
 * would answer a question nobody asked, which is the same silent-widening
 * failure the no-default-date-range rule above exists to prevent.
 */
export async function revenueByPeriod(query) {
  const { start, end } = parseRange(query);
  const granularity =
    query.granularity === undefined || query.granularity === null || query.granularity === ''
      ? 'day'
      : enumOf(query.granularity, REVENUE_GRANULARITIES, 'granularity');
  return reportsDb.revenueByPeriod(pool, { start, end, granularity });
}

export default { rentalHistory, equipmentPerformance, recovery, revenueByPeriod };
