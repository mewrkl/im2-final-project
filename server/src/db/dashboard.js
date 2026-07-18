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

/**
 * Rentals that are closed out but whose deposit is still Held — the cash that
 * is sitting in the till waiting on a decision, oldest wait first.
 *
 * This is the rest of `sumHeldDeposits`. A Held deposit lives on a rental that
 * is either still out (Active/Overdue — the three rental tables above it) or
 * closed out and unsettled (here); a deposit row only ever exists from
 * checkout onward (deposits.service.create is called from rentals.service's
 * checkout alone), so Reserved rentals have none and those two sets together
 * account for every Held peso. That is what lets the Deposit column on this
 * screen add up to the Held-deposits tile.
 *
 * `Returned, Cancelled` is not an arbitrary pair — it is deposits.service's
 * RESOLVABLE_RENTAL_STATUSES, i.e. exactly the rentals whose deposit the
 * server would allow to resolve right now. Anything listed here is genuinely
 * actionable, not merely unfinished.
 *
 * Deliberately unbounded, unlike listOutstandingBalances below: a bounded
 * preview would break the reconciliation this table exists to provide. It is
 * self-limiting in practice — a row leaves the moment its deposit resolves.
 */
export async function listAwaitingSettlement(executor) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.status, r.actual_return_date, d.amount AS deposit_amount
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE d.status = 'Held'
        AND r.status IN ('Returned', 'Cancelled')
      ORDER BY r.actual_return_date ASC`
  );
  return rows;
}

/**
 * Top-N Outstanding-balance deposits, biggest balance first — feeds the
 * dashboard's "Outstanding balances" table (the stat tile above it already
 * carries the true total via countOutstandingUncovered; this is a bounded
 * preview, not a paginated list).
 */
export async function listOutstandingBalances(executor, { limit } = {}) {
  const [rows] = await executor.query(
    `SELECT d.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name, d.uncovered_amount
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE d.uncovered_status = 'Outstanding'
      ORDER BY d.uncovered_amount DESC
      LIMIT ?`,
    [limit]
  );
  return rows;
}

export default {
  countRentalsByStatus,
  countAvailableUnits,
  sumHeldDeposits,
  countOutstandingUncovered,
  listAwaitingSettlement,
  listOutstandingBalances,
};
