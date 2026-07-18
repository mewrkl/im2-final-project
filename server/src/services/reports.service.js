// Read-only module — every report runs on the pool, never inside a
// transaction (ADR-0009/ADR-0010). No server-side default date range: a
// default would silently widen the queried range on a missing param, which
// is the exact silent-failure class this module exists to catch.

import pool from '../db/pool.js';
import * as reportsDb from '../db/reports.js';
import * as rentalsDb from '../db/rentals.js';
import { required, date, positiveInt } from '../shared/validate.js';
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

  // The only report whose row content (the `status` column) depends on the
  // lazy overdue flip (ADR-0009) — always a plain pool await, never wrapped
  // in a transaction, and always run before the SELECT below.
  await rentalsDb.markOverdue(pool);
  return reportsDb.rentalHistory(pool, { start, end, customer, category, unit });
}

export async function equipmentUtilization(query) {
  const { start, end } = parseRange(query);
  // Two separately awaited queries, not Promise.all (ADR-0010).
  const perUnit = await reportsDb.utilizationPerUnit(pool, { start, end });
  const perCategory = await reportsDb.utilizationPerCategory(pool, { start, end });
  return { perUnit, perCategory };
}

export async function depositSummary(query) {
  const { start, end } = parseRange(query);
  return reportsDb.depositSummary(pool, { start, end });
}

export async function maintenanceCost(query) {
  const { start, end } = parseRange(query);
  const perUnit = await reportsDb.maintenanceCostPerUnit(pool, { start, end });
  const perCategory = await reportsDb.maintenanceCostPerCategory(pool, { start, end });
  return { perUnit, perCategory };
}

export async function penaltyCollection(query) {
  const { start, end } = parseRange(query);
  const detail = await reportsDb.penaltyDetail(pool, { start, end });
  const rollup = await reportsDb.penaltyRollup(pool, { start, end });
  return { detail, rollup };
}

export async function revenueByDay(query) {
  const { start, end } = parseRange(query);
  return reportsDb.revenueByDay(pool, { start, end });
}

export default { rentalHistory, equipmentUtilization, depositSummary, maintenanceCost, penaltyCollection, revenueByDay };
