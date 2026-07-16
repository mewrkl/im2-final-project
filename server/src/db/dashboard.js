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
  listOutstandingBalances,
};
