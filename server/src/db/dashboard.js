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

// Shared by listOverdueReturns/countOverdueReturns. Overdue is its own table
// now (not merged with Due-today) — a rental due back today but still
// on-time belongs in the Open-rentals table's 'Due today' row instead.
const OVERDUE_CONDITION = "r.status = 'Overdue'";

/**
 * Top-N Overdue rentals, worst first, one row per rental with
 * `days_overdue` (always populated here — every row in this table is
 * Overdue by construction, unlike the old merged action-returns query).
 * Same join shape as rentals.js's `list`/`listOverdue` (customer_name
 * concat, item_count, deposit join) the dashboard has always used.
 */
export async function listOverdueReturns(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.expected_return_date,
            'Overdue' AS attention_status,
            DATEDIFF(CURDATE(), r.expected_return_date) AS days_overdue,
            COUNT(ri.rental_item_id) AS item_count,
            r.total_amount,
            MAX(d.amount) AS deposit_amount
       FROM Rentals r
       JOIN Customers c ON c.customer_id = r.customer_id
       LEFT JOIN Rental_Items ri ON ri.rental_id = r.rental_id
       LEFT JOIN Deposits d ON d.rental_id = r.rental_id
      WHERE ${OVERDUE_CONDITION}
      GROUP BY r.rental_id, c.customer_id
      ORDER BY DATEDIFF(CURDATE(), r.expected_return_date) DESC, r.rental_id ASC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/** True count of every Overdue rental — not just the bounded preview `listOverdueReturns` returns. */
export async function countOverdueReturns(executor) {
  const [rows] = await executor.query(`SELECT COUNT(*) AS count FROM Rentals r WHERE ${OVERDUE_CONDITION}`);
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

// 'Returned, Cancelled' is not an arbitrary pair — it is deposits.service's
// RESOLVABLE_RENTAL_STATUSES, i.e. exactly the rentals whose deposit the
// server would allow to resolve right now.
const RESOLVABLE_RENTAL_STATUSES = "('Returned', 'Cancelled')";

// One const per Open-rentals arm, shared verbatim by listOpenRentals and
// countOpenRentals — an edit to one WHERE that missed its count twin would
// silently make the "View all" total disagree with the preview.
const DUE_TODAY_CONDITION = "r.status = 'Active' AND r.expected_return_date = CURDATE()";
const HELD_ON_CLOSED_CONDITION = `d.status = 'Held' AND r.status IN ${RESOLVABLE_RENTAL_STATUSES}`;
const OUTSTANDING_CONDITION = "d.uncovered_status = 'Outstanding'";
const ACTIVE_FUTURE_CONDITION = "r.status = 'Active' AND r.expected_return_date > CURDATE()";

/**
 * "Open rentals": every rental not fully closed out, as a single UNION ALL
 * of four arms, ordered by a synthetic `sort_class` so the whole table reads
 * worst-first without the client sorting anything:
 *
 *   0 — Due today: Active, expected_return_date = CURDATE(). amount = the
 *       held deposit, return date = the expected one (nothing to report yet).
 *   1 — Awaiting settlement / Penalty pending: a Held deposit on a
 *       Returned/Cancelled rental (deposits.service's RESOLVABLE_RENTAL_
 *       STATUSES — "the deposit the server would allow to resolve right
 *       now"). Reads 'Penalty pending' instead of 'Awaiting settlement' when
 *       the rental still has an undecided (`status = 'Pending'`) Late_
 *       Penalties row (ADR-0018's "the penalty is decided before the deposit
 *       settles" — that's the action actually required). This is a relabel,
 *       not a new row source: still gated by `d.status = 'Held'`, still
 *       counted by `countOpenRentals` exactly as before. EXISTS (not a JOIN)
 *       because `uq_penalty_rental` aside, a defensive correlated-subquery
 *       form can never fan a rental's row out even if that constraint ever
 *       changed. amount = the held deposit; return date = the actual one
 *       (NULL on a Cancelled rental, which never went out — the client
 *       renders that as "— cancelled").
 *   2 — Balance owed: a deposit with a recorded shortfall still Outstanding.
 *       amount = the uncovered balance, biggest first; return date = the
 *       rental's real actual_return_date (carried through, never blanked).
 *   3 — Active: everything else still Active (expected_return_date in the
 *       future). amount = the held deposit, return date = the expected one,
 *       soonest first — same join shape as the settlement arms' MAX(d.amount)
 *       under `uq_deposit_rental`, GROUP BY r.rental_id, c.customer_id.
 *
 * `rental_id ASC` is the final tiebreak in every class.
 */
export async function listOpenRentals(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT rental_id, customer_name, status, return_date, amount
       FROM (
         SELECT 0 AS sort_class, r.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Due today' AS status,
                r.expected_return_date AS return_date,
                MAX(d.amount) AS amount
           FROM Rentals r
           JOIN Customers c ON c.customer_id = r.customer_id
           LEFT JOIN Deposits d ON d.rental_id = r.rental_id
          WHERE ${DUE_TODAY_CONDITION}
          GROUP BY r.rental_id, c.customer_id
         UNION ALL
         SELECT 1 AS sort_class, r.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                CASE
                  WHEN EXISTS (SELECT 1 FROM Late_Penalties lp WHERE lp.rental_id = r.rental_id AND lp.status = 'Pending')
                    THEN 'Penalty pending'
                  ELSE 'Awaiting settlement'
                END AS status,
                DATE(r.actual_return_date) AS return_date,
                d.amount AS amount
           FROM Deposits d
           JOIN Rentals r ON r.rental_id = d.rental_id
           JOIN Customers c ON c.customer_id = r.customer_id
          WHERE ${HELD_ON_CLOSED_CONDITION}
         UNION ALL
         SELECT 2 AS sort_class, d.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Balance owed' AS status,
                DATE(r.actual_return_date) AS return_date,
                d.uncovered_amount AS amount
           FROM Deposits d
           JOIN Rentals r ON r.rental_id = d.rental_id
           JOIN Customers c ON c.customer_id = r.customer_id
          WHERE ${OUTSTANDING_CONDITION}
         UNION ALL
         SELECT 3 AS sort_class, r.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Active' AS status,
                r.expected_return_date AS return_date,
                MAX(d.amount) AS amount
           FROM Rentals r
           JOIN Customers c ON c.customer_id = r.customer_id
           LEFT JOIN Deposits d ON d.rental_id = r.rental_id
          WHERE ${ACTIVE_FUTURE_CONDITION}
          GROUP BY r.rental_id, c.customer_id
       ) q
      ORDER BY sort_class ASC,
               CASE WHEN sort_class = 1 THEN return_date END ASC,
               CASE WHEN sort_class = 2 THEN amount END DESC,
               CASE WHEN sort_class = 3 THEN return_date END ASC,
               rental_id ASC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/** True combined count backing listOpenRentals' bounded preview — one statement summing all four arms. */
export async function countOpenRentals(executor) {
  const [rows] = await executor.query(
    `SELECT
       (SELECT COUNT(*) FROM Rentals r WHERE ${DUE_TODAY_CONDITION})
       +
       (SELECT COUNT(*) FROM Deposits d JOIN Rentals r ON r.rental_id = d.rental_id
         WHERE ${HELD_ON_CLOSED_CONDITION})
       +
       (SELECT COUNT(*) FROM Deposits d WHERE ${OUTSTANDING_CONDITION})
       +
       (SELECT COUNT(*) FROM Rentals r WHERE ${ACTIVE_FUTURE_CONDITION})
       AS count`
  );
  return rows[0].count;
}

export default {
  countRentalsByStatus,
  countAvailableUnits,
  sumHeldDeposits,
  countOutstandingUncovered,
  listOverdueReturns,
  countOverdueReturns,
  fleetByAvailability,
  revenueLast30Days,
  listOpenRentals,
  countOpenRentals,
};
