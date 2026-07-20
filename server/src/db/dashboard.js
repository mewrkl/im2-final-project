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

// The "Needs attention" membership predicates come from
// db/rentalPredicates.js, NOT from local copies. The dashboard publishes a
// per-class breakdown whose counts link straight into the matching
// ?settlement= / ?status= filter on the Rentals page, so a locally-spelled
// predicate here would let "2 balance owed" open a list of 1. Membership is
// shared; only the per-arm projections below (which need `d.amount` from the
// enclosing join) stay local.
//
// The middle arm counts UNSETTLED_CONDITION — every Returned rental whose
// deposit is still Held, i.e. money not yet settled — the same predicate the
// Rentals page's ?settlement=unsettled filter uses. (Penalty-pending is a
// subset of this; it keeps its own ?settlement=penalty_pending drill-in but no
// longer defines a dashboard arm of its own.) The unsettled and balance-owed
// arms are disjoint (Held vs Outstanding), so the total stays a plain sum.
import {
  OVERDUE_CONDITION,
  UNSETTLED_CONDITION,
  BALANCE_OWED_CONDITION,
} from './rentalPredicates.js';

// 'Returned, Cancelled' is not an arbitrary pair — it is deposits.service's
// RESOLVABLE_RENTAL_STATUSES, i.e. exactly the rentals whose deposit the
// server would allow to resolve right now. Now used ONLY by the
// Recent-rentals status CASE, which paints a display label rather than
// deciding membership in a queue — membership comes from the shared
// predicates above.
const RESOLVABLE_RENTAL_STATUSES = "('Returned', 'Cancelled')";

const DUE_TODAY_CONDITION = "r.status = 'Active' AND r.expected_return_date = CURDATE()";

/**
 * "Recent rentals": the most recently rented-out rentals, newest first,
 * EXCLUDING every rental that belongs in `listAttention` instead (Overdue,
 * Unsettled, Balance owed) — a rental never appears in both tables.
 * One row per rental with a derived `status`:
 *
 *   'Due today'          — Active, expected_return_date = CURDATE()
 *   'Active'             — Active, expected_return_date in the future
 *   'Unsettled'          — Returned/Cancelled, deposit still Held. Defensive
 *                          only now: the UNSETTLED exclusion below already
 *                          removes every Returned+Held rental (they're an
 *                          attention row), so this can fire solely for the
 *                          Cancelled+Held case, which does not occur today (no
 *                          Cancelled rental carries a deposit row). Kept so a
 *                          stray such row still badges the same word the
 *                          Rentals/Deposits pages use (ADR-0033) rather than
 *                          falling through to a blank status.
 *   'Completed'          — Returned, deposit resolved (not Held) and not
 *                          Outstanding (excluded above) — the same settled
 *                          state the Rentals/Deposits pages badge 'Completed'.
 *                          The stored status stays 'Returned' (physical fact);
 *                          this is the derived display word (ADR-0033).
 *   'Cancelled'          — Cancelled, deposit resolved
 *
 * Deposits is UNIQUE(rental_id) (`uq_deposit_rental`), so the plain LEFT
 * JOIN here can never fan a rental's row out — no GROUP BY/MAX needed, unlike
 * the aggregated arms below.
 */
export async function listRecentRentals(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            DATE(r.rental_date) AS rental_date,
            DATE(r.expected_return_date) AS expected_return_date,
            CASE
              WHEN ${DUE_TODAY_CONDITION} THEN 'Due today'
              WHEN r.status = 'Active' THEN 'Active'
              WHEN r.status IN ${RESOLVABLE_RENTAL_STATUSES} AND d.status = 'Held' THEN 'Unsettled'
              WHEN r.status = 'Returned' THEN 'Completed'
              WHEN r.status = 'Cancelled' THEN 'Cancelled'
            END AS status,
            r.total_amount
       FROM Rentals r
       JOIN Customers c ON c.customer_id = r.customer_id
       LEFT JOIN Deposits d ON d.rental_id = r.rental_id
      WHERE r.status IN ('Active', 'Returned', 'Cancelled')
        AND NOT ${BALANCE_OWED_CONDITION}
        AND NOT ${UNSETTLED_CONDITION}
      ORDER BY r.rental_date DESC, r.rental_id DESC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/**
 * "Needs attention": the three alarm classes merged into one urgency-ordered
 * list — a single UNION ALL keyed by a synthetic `sort_class` so the whole
 * table reads worst-first without the client sorting anything:
 *
 *   0 — Overdue: worst (most days overdue) first. amount = the held deposit
 *       (MAX(d.amount) under a defensive LEFT JOIN + GROUP BY, so a rental
 *       can never fan out even if `uq_deposit_rental` ever changed).
 *   1 — Unsettled: a Returned rental whose deposit is still Held
 *       (UNSETTLED_CONDITION) — money not yet settled, penalty-pending or not.
 *       amount = the held deposit; sorts by the rental's actual return date,
 *       soonest first (the longer it has waited, the more urgent).
 *   2 — Balance owed: a resolved deposit with a shortfall still Outstanding
 *       (BALANCE_OWED_CONDITION). amount = the uncovered balance, biggest
 *       first.
 *
 * Each arm's WHERE is the shared predicate its Rentals-page filter uses, so
 * the breakdown counts on the card open lists of exactly that size. The
 * per-arm SELECTs still read `d.amount`/`d.uncovered_amount` off the local
 * join — projection stays local, membership is shared.
 *
 * `rental_id ASC` is the final tiebreak in every class. A rental can only
 * ever land in one arm (Overdue is its own status; the unsettled and
 * balance-owed arms are mutually exclusive states of a closed rental's single
 * Deposits row — Held vs Outstanding), so no row is ever double-counted.
 */
export async function listAttention(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT rental_id, customer_name, status, amount, days_overdue
       FROM (
         SELECT 0 AS sort_class, r.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Overdue' AS status,
                MAX(d.amount) AS amount,
                DATEDIFF(CURDATE(), r.expected_return_date) AS days_overdue,
                NULL AS sort_return_date
           FROM Rentals r
           JOIN Customers c ON c.customer_id = r.customer_id
           LEFT JOIN Deposits d ON d.rental_id = r.rental_id
          WHERE ${OVERDUE_CONDITION}
          GROUP BY r.rental_id, c.customer_id
         UNION ALL
         SELECT 1 AS sort_class, r.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Unsettled' AS status,
                d.amount AS amount,
                NULL AS days_overdue,
                DATE(r.actual_return_date) AS sort_return_date
           FROM Deposits d
           JOIN Rentals r ON r.rental_id = d.rental_id
           JOIN Customers c ON c.customer_id = r.customer_id
          WHERE ${UNSETTLED_CONDITION}
         UNION ALL
         SELECT 2 AS sort_class, d.rental_id,
                CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
                'Balance owed' AS status,
                d.uncovered_amount AS amount,
                NULL AS days_overdue,
                NULL AS sort_return_date
           FROM Deposits d
           JOIN Rentals r ON r.rental_id = d.rental_id
           JOIN Customers c ON c.customer_id = r.customer_id
          WHERE ${BALANCE_OWED_CONDITION}
       ) q
      ORDER BY sort_class ASC,
               CASE WHEN sort_class = 0 THEN days_overdue END DESC,
               CASE WHEN sort_class = 1 THEN sort_return_date END ASC,
               CASE WHEN sort_class = 2 THEN amount END DESC,
               rental_id ASC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

/**
 * True counts backing listAttention's bounded preview — one statement, one
 * count per arm, plus their sum.
 *
 * Per-arm and not just the total because the card publishes the breakdown as
 * three links ("4 overdue · 1 unsettled · 2 balance owed"), each opening the
 * matching Rentals filter. Every count is a COUNT(*) FROM Rentals over the
 * SAME shared predicate that filter uses, so a link can never open a list of a
 * different size than the number that was clicked.
 *
 * The arms are mutually exclusive (see rentalPredicates.js), so `total` is a
 * plain sum with nothing double-counted.
 */
export async function countAttention(executor) {
  const [rows] = await executor.query(
    `SELECT
       (SELECT COUNT(*) FROM Rentals r WHERE ${OVERDUE_CONDITION}) AS overdue,
       (SELECT COUNT(*) FROM Rentals r WHERE ${UNSETTLED_CONDITION}) AS unsettled,
       (SELECT COUNT(*) FROM Rentals r WHERE ${BALANCE_OWED_CONDITION}) AS balance_owed`
  );
  const { overdue, unsettled, balance_owed } = rows[0];
  return {
    overdue,
    unsettled,
    balance_owed,
    total: overdue + unsettled + balance_owed,
  };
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
 * Revenue for the last 3 calendar months (the current month inclusive),
 * summed from Rental_Items.line_subtotal and bucketed BY MONTH — `month` is
 * 'YYYY-MM', the same bucket-key shape customers.js's newPerMonth already
 * uses. Monthly buckets, not daily: at day granularity a single large rental
 * reads as a spike and every quiet day as a gap, so the chart showed
 * volatility rather than trend.
 *
 * The current month is necessarily PARTIAL (on the 20th it holds 20 days
 * against two full months), so its bar is genuinely lower than a like-for-like
 * comparison — the client labels it "month to date" rather than pretending
 * otherwise or extrapolating it.
 *
 * Only months with at least one line item come back — the client fills any
 * zero months on the LOCAL calendar (never toISOString(), per lib/format.js's
 * todayIso comment).
 *
 * No rental-status filter, matching reports.js's utilizationPerCategory/
 * utilizationPerUnit twins exactly: a Cancelled rental is one that was never
 * checked out (deposits.service's RESOLVABLE_RENTAL_STATUSES comment — "never
 * went out"), so it structurally has no Rental_Items rows to begin with.
 * There is nothing to exclude; the join already excludes it by construction.
 */
export async function revenueLast3Months(executor) {
  const [rows] = await executor.query(
    `SELECT DATE_FORMAT(r.rental_date, '%Y-%m') AS month, SUM(ri.line_subtotal) AS revenue
       FROM Rentals r
       JOIN Rental_Items ri ON ri.rental_id = r.rental_id
      WHERE r.rental_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 2 MONTH), '%Y-%m-01')
      GROUP BY DATE_FORMAT(r.rental_date, '%Y-%m')
      ORDER BY month`
  );
  return rows;
}

export default {
  countRentalsByStatus,
  countAvailableUnits,
  sumHeldDeposits,
  countOutstandingUncovered,
  listRecentRentals,
  listAttention,
  countAttention,
  fleetByAvailability,
  revenueLast3Months,
};
