// Executor-first (ADR-0005): read-only module, always called on the pool —
// the service layer runs `rentalsDb.markOverdue` first (ADR-0009), so these
// counts always reflect the post-flip truth.

/** Count of Rentals rows currently in the given status. */
export async function countRentalsByStatus(executor, status) {
  const [rows] = await executor.query('SELECT COUNT(*) AS count FROM Rentals WHERE status = ?', [status]);
  return rows[0].count;
}

/** Count of Inventory units currently Available. */
export async function countAvailableUnits(executor) {
  const [rows] = await executor.query(
    "SELECT COUNT(*) AS count FROM Inventory WHERE availability = 'Available'"
  );
  return rows[0].count;
}

/**
 * Sum of every Held deposit's amount, as the DECIMAL string mysql2 returns
 * (dateStrings pool config doesn't touch DECIMAL — never coerced to Number
 * here; the caller/response passes it straight through).
 */
export async function sumHeldDeposits(executor) {
  const [rows] = await executor.query(
    "SELECT COALESCE(SUM(amount), 0.00) AS total FROM Deposits WHERE status = 'Held'"
  );
  return rows[0].total;
}

/** Count of Deposits rows whose uncovered_status is currently 'Outstanding'. */
export async function countOutstandingUncovered(executor) {
  const [rows] = await executor.query(
    "SELECT COUNT(*) AS count FROM Deposits WHERE uncovered_status = 'Outstanding'"
  );
  return rows[0].count;
}

// Shared by listActionReturns/countActionReturns — the bento's "return this"
// action bucket is strictly narrower than the old merged attention feed: only
// the rentals that actually need a return decision today (Overdue, or Active
// due back today). A healthy Active rental due back next week belongs in the
// `active` section instead, never here — that's the whole point of the
// reshape (a single LIMIT on a merged feed let overdue rows crowd out Active
// ones; splitting the query per section fixes that at the source, not just in
// the client's rendering).
const ACTION_RETURN_CONDITION = "(r.status = 'Overdue' OR (r.status = 'Active' AND r.expected_return_date = CURDATE()))";

/**
 * Top-N rentals due back today or already overdue, one row per rental with a
 * derived `attention_status` — Overdue rentals stay 'Overdue' (worst first,
 * by days overdue), an Active rental due back today reads as 'Due today'.
 * Same join shape as rentals.js's `list`/`listOverdue` (customer_name concat,
 * item_count, deposit join) the old merged listAttention used.
 *
 * `days_overdue` is only meaningful for Overdue rows — NULL for Due today
 * rows so the client's badge composite (StatusBadge + "Nd") only ever renders
 * the day count where it means something.
 */
export async function listActionReturns(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.expected_return_date,
            CASE
              WHEN r.status = 'Overdue' THEN 'Overdue'
              ELSE 'Due today'
            END AS attention_status,
            CASE WHEN r.status = 'Overdue' THEN DATEDIFF(CURDATE(), r.expected_return_date) ELSE NULL END AS days_overdue,
            COUNT(ri.rental_item_id) AS item_count,
            r.total_amount,
            MAX(d.amount) AS deposit_amount
       FROM Rentals r
       JOIN Customers c ON c.customer_id = r.customer_id
       LEFT JOIN Rental_Items ri ON ri.rental_id = r.rental_id
       LEFT JOIN Deposits d ON d.rental_id = r.rental_id
      WHERE ${ACTION_RETURN_CONDITION}
      GROUP BY r.rental_id, c.customer_id
      ORDER BY
        CASE WHEN r.status = 'Overdue' THEN 0 ELSE 1 END ASC,
        CASE WHEN r.status = 'Overdue' THEN DATEDIFF(CURDATE(), r.expected_return_date) END DESC,
        r.rental_id ASC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/** True count of every rental in the action-returns bucket — not just the bounded preview `listActionReturns` returns. */
export async function countActionReturns(executor) {
  const [rows] = await executor.query(`SELECT COUNT(*) AS count FROM Rentals r WHERE ${ACTION_RETURN_CONDITION}`);
  return rows[0].count;
}

/**
 * Healthy Active rentals — due back later than today, i.e. everything Active
 * that ISN'T in the action-returns bucket above. Same join shape, minus the
 * derived attention_status/days_overdue columns this section's UI has no use
 * for (there's nothing urgent to badge).
 */
export async function listActiveRentals(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.expected_return_date,
            COUNT(ri.rental_item_id) AS item_count,
            r.total_amount,
            MAX(d.amount) AS deposit_amount
       FROM Rentals r
       JOIN Customers c ON c.customer_id = r.customer_id
       LEFT JOIN Rental_Items ri ON ri.rental_id = r.rental_id
       LEFT JOIN Deposits d ON d.rental_id = r.rental_id
      WHERE r.status = 'Active' AND r.expected_return_date > CURDATE()
      GROUP BY r.rental_id, c.customer_id
      ORDER BY r.expected_return_date ASC, r.rental_id ASC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/** True count backing listActiveRentals' bounded preview. */
export async function countActiveRentals(executor) {
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS count FROM Rentals r WHERE r.status = 'Active' AND r.expected_return_date > CURDATE()`
  );
  return rows[0].count;
}

/**
 * Inventory counts grouped by availability, ordered to match the ENUM's
 * declared order (shared/enums.js) rather than whatever GROUP BY happens to
 * produce, so the donut's legend/slice order is stable across renders.
 */
export async function fleetByAvailability(executor) {
  const [rows] = await executor.query(
    `SELECT availability, COUNT(*) AS count
       FROM Inventory
      GROUP BY availability
      ORDER BY FIELD(availability, 'Available', 'Rented Out', 'Under Maintenance', 'Retired')`
  );
  return rows;
}

/**
 * Daily revenue for the last 30 days (today inclusive), summed from
 * Rental_Items.line_subtotal grouped by the rental's calendar date. Only
 * days with at least one line item come back — the client fills the zero
 * days on the LOCAL calendar (never toISOString(), per lib/format.js's
 * todayIso comment).
 *
 * No rental-status filter, matching reports.js's utilizationPerCategory/
 * utilizationPerUnit twins exactly: a Cancelled rental is one that was never
 * checked out (deposits.service's RESOLVABLE_RENTAL_STATUSES comment — "never
 * went out"), so it structurally has no Rental_Items rows to begin with.
 * There is nothing to exclude; the join already excludes it by construction.
 */
export async function revenueLast30Days(executor) {
  const [rows] = await executor.query(
    `SELECT DATE(r.rental_date) AS day, SUM(ri.line_subtotal) AS revenue
       FROM Rentals r
       JOIN Rental_Items ri ON ri.rental_id = r.rental_id
      WHERE r.rental_date >= DATE_SUB(CURDATE(), INTERVAL 29 DAY)
      GROUP BY DATE(r.rental_date)
      ORDER BY day`
  );
  return rows;
}

// Shared by listSettlementQueue/countSettlementQueue. 'Returned, Cancelled' is
// not an arbitrary pair — it is deposits.service's RESOLVABLE_RENTAL_STATUSES,
// i.e. exactly the rentals whose deposit the server would allow to resolve
// right now.
const RESOLVABLE_RENTAL_STATUSES = "('Returned', 'Cancelled')";

/**
 * The settlement queue: a merge of the two things a dashboard user would
 * otherwise have to check two separate pages for — deposits still Held on a
 * closed-out rental ('Awaiting settlement'/'Penalty pending', amount = the
 * held deposit, oldest return first) and deposits with a recorded shortfall
 * still Outstanding ('Balance owed', amount = the uncovered balance, biggest
 * first). A single UNION ALL ordered by a synthetic `sort_order` (0 before
 * 1) puts every Awaiting-group row ahead of every Balance row while still
 * respecting each group's own tie-break — the return-date key only applies
 * to the Awaiting group (the CASE nulls it out for Balance rows, whose real
 * return date still comes back for display), so Balance rows keep their
 * `amount_for_sort DESC` ordering, and a Cancelled Awaiting row's NULL
 * return date sorts first within its own group exactly as the old
 * awaiting_settlement table did.
 *
 * Within the Awaiting group, a row reads 'Penalty pending' instead of
 * 'Awaiting settlement' when the rental still has an undecided
 * (`status = 'Pending'`) Late_Penalties row — ADR-0018's "the penalty is
 * decided before the deposit settles" means that's the action actually
 * required, not "go settle this now". This is a relabel, not a new row
 * source: the row is still gated by `d.status = 'Held'` and still counted by
 * countSettlementQueue exactly as before. EXISTS (not a JOIN) because
 * `uq_penalty_rental` aside, a defensive correlated-subquery form can never
 * fan a rental's row out even if that constraint ever changed.
 */
export async function listSettlementQueue(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT rental_id, customer_name, settlement_status, actual_return_date, amount
       FROM (
         SELECT 0 AS sort_order, r.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                CASE
                  WHEN EXISTS (SELECT 1 FROM Late_Penalties lp WHERE lp.rental_id = r.rental_id AND lp.status = 'Pending')
                    THEN 'Penalty pending'
                  ELSE 'Awaiting settlement'
                END AS settlement_status,
                r.actual_return_date, d.amount AS amount, d.amount AS amount_for_sort
           FROM Deposits d
           JOIN Rentals r ON r.rental_id = d.rental_id
           JOIN Customers c ON c.customer_id = r.customer_id
          WHERE d.status = 'Held'
            AND r.status IN ${RESOLVABLE_RENTAL_STATUSES}
         UNION ALL
         SELECT 1 AS sort_order, d.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Balance owed' AS settlement_status,
                r.actual_return_date, d.uncovered_amount AS amount, d.uncovered_amount AS amount_for_sort
           FROM Deposits d
           JOIN Rentals r ON r.rental_id = d.rental_id
           JOIN Customers c ON c.customer_id = r.customer_id
          WHERE d.uncovered_status = 'Outstanding'
       ) queue
      ORDER BY sort_order ASC, CASE WHEN sort_order = 0 THEN actual_return_date END ASC, amount_for_sort DESC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/** True combined count backing listSettlementQueue's bounded preview. */
export async function countSettlementQueue(executor) {
  const [rows] = await executor.query(
    `SELECT
       (SELECT COUNT(*) FROM Deposits d JOIN Rentals r ON r.rental_id = d.rental_id
         WHERE d.status = 'Held' AND r.status IN ${RESOLVABLE_RENTAL_STATUSES})
       +
       (SELECT COUNT(*) FROM Deposits WHERE uncovered_status = 'Outstanding')
       AS count`
  );
  return rows[0].count;
}

export default {
  countRentalsByStatus,
  countAvailableUnits,
  sumHeldDeposits,
  countOutstandingUncovered,
  listActionReturns,
  countActionReturns,
  listActiveRentals,
  countActiveRentals,
  fleetByAvailability,
  revenueLast30Days,
  listSettlementQueue,
  countSettlementQueue,
};
