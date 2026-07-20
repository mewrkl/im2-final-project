import { SETTLEMENT_STATE_COLUMN } from './rentalPredicates.js';

// Executor-first (ADR-0005), read-only. ADR-0010: each function here
// re-encodes its `db/queries/*.sql` twin with positional `?` placeholders —
// the two dates always bind as `col >= ?` / `col < DATE_ADD(?, INTERVAL 1
// DAY)` (inclusive end), placed exactly where the canonical file puts them.
// Every current call site passes `pool` — reports are a snapshot read, never
// part of a transaction.

/**
 * Report 1 twin (rental-history.sql). The canonical file has no filter
 * beyond the date range; `customer`/`category`/`unit`/`deposit` are optional
 * API additions (PRD 5.12), built with the conditions-array pattern so the
 * unfiltered SQL text stays byte-identical to the canonical file's WHERE.
 * `category`/`unit` are appended EXISTS subqueries (not a JOIN) so a rental
 * spanning several matching lines can't fan out into duplicate header rows.
 */
export async function rentalHistory(executor, { start, end, customer, category, unit, deposit }) {
  const conditions = ['r.rental_date >= ?', 'r.rental_date < DATE_ADD(?, INTERVAL 1 DAY)'];
  const params = [start, end];

  if (customer) {
    conditions.push('r.customer_id = ?');
    params.push(customer);
  }
  if (category) {
    conditions.push(
      `EXISTS (SELECT 1 FROM Rental_Items ri JOIN Inventory i ON i.inventory_id = ri.inventory_id
                WHERE ri.rental_id = r.rental_id AND i.category_id = ?)`
    );
    params.push(category);
  }
  if (unit) {
    conditions.push('EXISTS (SELECT 1 FROM Rental_Items ri2 WHERE ri2.rental_id = r.rental_id AND ri2.inventory_id = ?)');
    params.push(unit);
  }
  // Deposits is a LEFT JOIN, so `d.status = ?` intentionally drops rentals
  // that never took a deposit (NULL status) — filtering by a concrete deposit
  // state means "rentals whose deposit is in that state", nothing else.
  if (deposit) {
    conditions.push('d.status = ?');
    params.push(deposit);
  }

  const [rows] = await executor.query(
    `SELECT
       r.rental_id,
       CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
       s.full_name                            AS staff_name,
       r.rental_date,
       r.expected_return_date,
       r.actual_return_date,
       DATEDIFF(r.expected_return_date, DATE(r.rental_date)) AS expected_duration_days,
       r.status,
       ${SETTLEMENT_STATE_COLUMN},
       r.total_amount,
       d.status        AS deposit_status,
       d.amount        AS deposit_amount,
       d.refund_amount AS deposit_refund_amount
     FROM Rentals r
     JOIN Customers  c ON c.customer_id = r.customer_id
     JOIN Staff_Users s ON s.staff_id   = r.staff_id
     LEFT JOIN Deposits d ON d.rental_id = r.rental_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY r.rental_date`,
    params
  );
  return rows;
}

/**
 * Report 2 twin (equipment-utilization.sql), per-unit half. The date `?`s
 * sit inside the parenthesized LEFT JOIN's ON clause, not the WHERE — moving
 * them to WHERE would turn the LEFT JOIN into an inner join and drop every
 * zero-activity unit.
 */
export async function utilizationPerUnit(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       i.inventory_id,
       i.serial_number,
       i.model,
       ec.name AS category,
       COUNT(ri.rental_item_id)          AS times_rented,
       COALESCE(SUM(ri.line_subtotal),0) AS revenue
     FROM Inventory i
     JOIN Equipment_Categories ec ON ec.category_id = i.category_id
     LEFT JOIN (
       Rental_Items ri
       JOIN Rentals r
         ON r.rental_id = ri.rental_id
        AND r.rental_date >= ?
        AND r.rental_date <  DATE_ADD(?, INTERVAL 1 DAY)
     ) ON ri.inventory_id = i.inventory_id
     GROUP BY i.inventory_id, i.serial_number, i.model, ec.name
     ORDER BY times_rented DESC, i.inventory_id`,
    [start, end]
  );
  return rows;
}

/** Report 2 twin, per-category half — same LEFT JOIN shape as utilizationPerUnit. */
export async function utilizationPerCategory(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       ec.category_id,
       ec.name AS category,
       COUNT(ri.rental_item_id)          AS times_rented,
       COALESCE(SUM(ri.line_subtotal),0) AS revenue
     FROM Equipment_Categories ec
     LEFT JOIN Inventory i ON i.category_id = ec.category_id
     LEFT JOIN (
       Rental_Items ri
       JOIN Rentals r
         ON r.rental_id = ri.rental_id
        AND r.rental_date >= ?
        AND r.rental_date <  DATE_ADD(?, INTERVAL 1 DAY)
     ) ON ri.inventory_id = i.inventory_id
     GROUP BY ec.category_id, ec.name
     ORDER BY times_rented DESC`,
    [start, end]
  );
  return rows;
}

/** Report 3 twin (deposit-summary.sql). */
export async function depositSummary(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       d.status,
       COUNT(*)                            AS deposit_count,
       SUM(d.amount)                       AS total_held_amount,
       SUM(COALESCE(d.refund_amount, 0))   AS total_refunded_amount,
       SUM(d.amount - COALESCE(d.refund_amount, 0)) AS total_retained_amount,
       SUM(COALESCE(d.uncovered_amount, 0)) AS total_uncovered_amount,
       SUM(CASE WHEN d.uncovered_status = 'Outstanding'
                THEN d.uncovered_amount ELSE 0 END) AS still_outstanding_amount
     FROM Deposits d
     JOIN Rentals r ON r.rental_id = d.rental_id
     WHERE r.rental_date >= ?
       AND r.rental_date <  DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY d.status
     ORDER BY d.status`,
    [start, end]
  );
  return rows;
}

/**
 * Report 4 twin (maintenance-cost.sql), per-unit half. The date `?`s sit in
 * the flat LEFT JOIN's ON clause (same zero-activity rationale as report 2).
 *
 * Completed logs only, summing actual_cost — this is a spend report, and an
 * open job's estimate is a forecast, not money out the door. Restricting in
 * the ON clause rather than a WHERE keeps that rationale intact: a WHERE
 * would drop the zero-activity units the flat LEFT JOIN exists to preserve.
 * The date bucket is plain completed_at for the same reason the status
 * filter is safe — a Completed row always has one (updateStage sets it).
 */
export async function maintenanceCostPerUnit(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       i.inventory_id,
       i.serial_number,
       i.model,
       ec.name AS category,
       COUNT(ml.maintenance_id)          AS log_count,
       COALESCE(SUM(ml.actual_cost), 0)  AS total_cost
     FROM Inventory i
     JOIN Equipment_Categories ec ON ec.category_id = i.category_id
     LEFT JOIN Maintenance_Logs ml ON ml.inventory_id = i.inventory_id
       AND ml.status = 'Completed'
       AND ml.completed_at >= ?
       AND ml.completed_at <  DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY i.inventory_id, i.serial_number, i.model, ec.name
     ORDER BY total_cost DESC, i.inventory_id`,
    [start, end]
  );
  return rows;
}

/** Report 4 twin, per-category half — same LEFT JOIN shape as maintenanceCostPerUnit. */
export async function maintenanceCostPerCategory(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       ec.category_id,
       ec.name AS category,
       COUNT(ml.maintenance_id)         AS log_count,
       COALESCE(SUM(ml.actual_cost), 0) AS total_cost
     FROM Equipment_Categories ec
     LEFT JOIN Inventory i ON i.category_id = ec.category_id
     LEFT JOIN Maintenance_Logs ml ON ml.inventory_id = i.inventory_id
       AND ml.status = 'Completed'
       AND ml.completed_at >= ?
       AND ml.completed_at <  DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY ec.category_id, ec.name
     ORDER BY total_cost DESC`,
    [start, end]
  );
  return rows;
}

/** Report 5 twin (penalty-collection.sql), detail half. */
export async function penaltyDetail(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       lp.penalty_id,
       r.rental_id,
       CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
       lp.days_overdue,
       lp.daily_penalty_rate,
       lp.penalty_amount,
       lp.status,
       lp.resolution_method,
       lp.assessed_at
     FROM Late_Penalties lp
     JOIN Rentals r   ON r.rental_id = lp.rental_id
     JOIN Customers c ON c.customer_id = r.customer_id
     WHERE lp.assessed_at >= ?
       AND lp.assessed_at <  DATE_ADD(?, INTERVAL 1 DAY)
     ORDER BY lp.assessed_at`,
    [start, end]
  );
  return rows;
}

// The rollup half of report 5 used to live here as its own query, grouped by
// status + resolution_method. It was deleted: every row it returned was a
// strict aggregate of rows `penaltyDetail` above already returns in the same
// request, so it bought a second round trip for data the caller was holding.
// The Recovery tab now folds the detail rows into the same grouping in the
// browser. Nothing is lost — including the NULL-resolution_method group,
// which is a real bucket (an assessed, unresolved penalty) and must survive
// the client-side reduce as its own row rather than being dropped as falsy.

/**
 * Bucket expression per granularity. Every one of these evaluates to the
 * START DATE of the period the rental falls in, never a display label — so
 * `period` comes back as a plain YYYY-MM-DD at all four settings and the
 * client keeps one sort, one date formatter, and one zero-fill walk instead
 * of four. `WEEKDAY()` is 0 on Monday, so the week bucket lands on the ISO
 * Monday; switching the shop to Sunday-start weeks is a change here alone.
 *
 * This object is the ONLY place a granularity becomes SQL. A `?` placeholder
 * binds a value, not an expression, so the period cannot be parameterized —
 * which makes an unchecked granularity a query-fragment injection. Callers
 * pass a key, never a fragment, and the lookup below throws on a miss.
 */
const REVENUE_BUCKETS = Object.freeze({
  day: 'DATE(r.rental_date)',
  week: 'DATE(DATE_SUB(r.rental_date, INTERVAL WEEKDAY(r.rental_date) DAY))',
  month: "DATE_FORMAT(r.rental_date, '%Y-%m-01')",
  year: "DATE_FORMAT(r.rental_date, '%Y-01-01')",
});

// Exported so the service validates against the same source of truth this
// module switches on — a separately-typed whitelist there could drift out of
// sync with the lookup here and re-open the hole it exists to close.
export const REVENUE_GRANULARITIES = Object.freeze(Object.keys(REVENUE_BUCKETS));

/**
 * Report 6 (Revenue) — same date-boundary idiom as every twin above
 * (`>= ?` / `< DATE_ADD(?, INTERVAL 1 DAY)`, inclusive end) and the same
 * no-status-filter semantics as the utilization twins: every rental in the
 * trimmed lifecycle (ADR-0023) went out with Rental_Items rows, so the join
 * excludes nothing by construction. Only periods with at least one line item
 * come back; the client fills the zero periods on its own local calendar. The
 * dashboard's revenueLast3Months follows the same report-what-happened /
 * fill-the-axis-clientside split, but buckets by month — this report is the
 * view you drill into from it, at whichever granularity you pick.
 *
 * Note the first and last buckets of a range are routinely PARTIAL: a range
 * starting Jan 15 at month granularity returns a bucket stamped Jan 1 that
 * holds only Jan 15-31. That is correct — the WHERE clause still bounds the
 * rows — but it means the client cannot assume a bucket's stamp is inside the
 * requested range, and must snap its zero-fill cursor back to the period
 * start or it will have nowhere to put that first bucket.
 */
export async function revenueByPeriod(executor, { start, end, granularity = 'day' }) {
  const bucket = REVENUE_BUCKETS[granularity];
  if (!bucket) {
    // Unreachable through the service (which validates first) — this is the
    // second lock on the door, not the only one.
    throw new Error(`Unsupported revenue granularity: ${granularity}`);
  }
  const [rows] = await executor.query(
    `SELECT ${bucket} AS period, SUM(ri.line_subtotal) AS revenue
       FROM Rentals r
       JOIN Rental_Items ri ON ri.rental_id = r.rental_id
      WHERE r.rental_date >= ?
        AND r.rental_date <  DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY ${bucket}
      ORDER BY period`,
    [start, end]
  );
  return rows;
}

export default {
  rentalHistory,
  utilizationPerUnit,
  utilizationPerCategory,
  depositSummary,
  maintenanceCostPerUnit,
  maintenanceCostPerCategory,
  penaltyDetail,
  revenueByPeriod,
};
