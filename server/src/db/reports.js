// Executor-first (ADR-0005), read-only. ADR-0010: each function here
// re-encodes its `db/queries/*.sql` twin with positional `?` placeholders —
// the two dates always bind as `col >= ?` / `col < DATE_ADD(?, INTERVAL 1
// DAY)` (inclusive end), placed exactly where the canonical file puts them.
// Every current call site passes `pool` — reports are a snapshot read, never
// part of a transaction.

/**
 * Report 1 twin (rental-history.sql). The canonical file has no filter
 * beyond the date range; `customer`/`category`/`unit` are optional API
 * additions (PRD 5.12), built with the conditions-array pattern so the
 * unfiltered SQL text stays byte-identical to the canonical file's WHERE.
 * `category`/`unit` are appended EXISTS subqueries (not a JOIN) so a rental
 * spanning several matching lines can't fan out into duplicate header rows.
 */
export async function rentalHistory(executor, { start, end, customer, category, unit }) {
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
 * filter is safe — a Completed row always has one (markCompleted sets it).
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

/** Report 5 twin, rollup half — grouped by status + resolution_method (a NULL-method group is a real row). */
export async function penaltyRollup(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT
       lp.status,
       lp.resolution_method,
       COUNT(*)                    AS penalty_count,
       SUM(lp.penalty_amount)      AS total_penalty_amount
     FROM Late_Penalties lp
     WHERE lp.assessed_at >= ?
       AND lp.assessed_at <  DATE_ADD(?, INTERVAL 1 DAY)
     GROUP BY lp.status, lp.resolution_method
     ORDER BY lp.status, lp.resolution_method`,
    [start, end]
  );
  return rows;
}

/**
 * Report 6 (Revenue by day) — same date-boundary idiom as every twin above
 * (`>= ?` / `< DATE_ADD(?, INTERVAL 1 DAY)`, inclusive end) and the same
 * no-status-filter semantics as the utilization twins: every rental in the
 * trimmed lifecycle (ADR-0023) went out with Rental_Items rows, so the join
 * excludes nothing by construction. Only days with at least one line item
 * come back; the client fills the zero days on its own local calendar, same
 * contract as dashboard.js's revenueLast30Days.
 */
export async function revenueByDay(executor, { start, end }) {
  const [rows] = await executor.query(
    `SELECT DATE(r.rental_date) AS day, SUM(ri.line_subtotal) AS revenue
       FROM Rentals r
       JOIN Rental_Items ri ON ri.rental_id = r.rental_id
      WHERE r.rental_date >= ?
        AND r.rental_date <  DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY DATE(r.rental_date)
      ORDER BY day`,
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
  penaltyRollup,
  revenueByDay,
};
