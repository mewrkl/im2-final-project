// Executor-first (ADR-0005): every function takes its executor (pool or a
// transaction connection) as the first argument. This module is read-only —
// every current call site passes `pool` (ADR-0009: markOverdue never runs
// inside a transaction). Explicit column lists throughout, no `SELECT *`.

const LIST_COLUMNS = `
  r.rental_id, r.customer_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
  r.rental_date, r.expected_return_date, r.actual_return_date, r.status, r.total_amount
`;

const LIST_JOIN = `
  FROM Rentals r
  JOIN Customers c ON c.customer_id = r.customer_id
  LEFT JOIN Rental_Items ri ON ri.rental_id = r.rental_id
`;

/**
 * The ADR-0009 lazy-flip UPDATE, verbatim. Always run on the pool
 * (autocommit) — never inside a transaction. Idempotent: only rows currently
 * Active, not yet returned, and past their expected return date flip to
 * Overdue. Reserved/Cancelled are untouched; Returned can never regress.
 */
export async function markOverdue(executor) {
  await executor.query(
    `UPDATE Rentals
        SET status = 'Overdue'
      WHERE status = 'Active'
        AND actual_return_date IS NULL
        AND expected_return_date < CURDATE()`
  );
}

/**
 * Lists rentals, newest first, one row per rental with an aggregated
 * `item_count`. `status` and `customerId` are optional and AND-combine.
 * GROUP BY includes both r.rental_id and c.customer_id (each a primary key)
 * so every non-aggregated selected column is functionally dependent under
 * ONLY_FULL_GROUP_BY.
 */
export async function list(executor, { status, customerId } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('r.status = ?');
    params.push(status);
  }
  if (customerId) {
    conditions.push('r.customer_id = ?');
    params.push(customerId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await executor.query(
    `SELECT ${LIST_COLUMNS}, COUNT(ri.rental_item_id) AS item_count
     ${LIST_JOIN}
     ${where}
     GROUP BY r.rental_id, c.customer_id
     ORDER BY r.rental_date DESC`,
    params
  );
  return rows;
}

/**
 * Overdue operational view: same row shape as `list` plus `days_overdue`.
 * After the flip, `status = 'Overdue'` alone is the truth — no date
 * re-derivation in the WHERE clause.
 */
export async function listOverdue(executor) {
  const [rows] = await executor.query(
    `SELECT ${LIST_COLUMNS}, COUNT(ri.rental_item_id) AS item_count,
            DATEDIFF(CURDATE(), r.expected_return_date) AS days_overdue
     ${LIST_JOIN}
     WHERE r.status = 'Overdue'
     GROUP BY r.rental_id, c.customer_id
     ORDER BY days_overdue DESC`
  );
  return rows;
}

/**
 * Full header for one rental: joined to Customers (masked identity fields
 * only — name, phone, gov_id_type, gov_id_last4, is_active; never
 * gov_id_hash) and Staff_Users (display name only). Returns undefined when
 * no such rental exists.
 */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, r.customer_id, r.staff_id, r.rental_date,
            r.expected_return_date, r.actual_return_date, r.status,
            r.total_amount, r.notes,
            c.first_name AS customer_first_name, c.last_name AS customer_last_name,
            c.phone AS customer_phone, c.gov_id_type AS customer_gov_id_type,
            c.gov_id_last4 AS customer_gov_id_last4, c.is_active AS customer_is_active,
            s.full_name AS staff_name
       FROM Rentals r
       JOIN Customers c ON c.customer_id = r.customer_id
       JOIN Staff_Users s ON s.staff_id = r.staff_id
      WHERE r.rental_id = ?`,
    [id]
  );
  return rows[0];
}

/** Line items for one rental, with unit/category context, oldest-first (insertion order). */
export async function listItems(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT ri.rental_item_id, ri.inventory_id, i.serial_number, i.brand, i.model,
            ec.name AS category_name, ri.daily_rate, ri.line_subtotal,
            ri.checkout_condition, ri.returned_at, ri.return_condition
       FROM Rental_Items ri
       JOIN Inventory i ON i.inventory_id = ri.inventory_id
       JOIN Equipment_Categories ec ON ec.category_id = i.category_id
      WHERE ri.rental_id = ?
      ORDER BY ri.rental_item_id`,
    [rentalId]
  );
  return rows;
}

/** The 1:1 deposit row for a rental, or undefined if none exists. */
export async function getDeposit(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT deposit_id, rental_id, amount, status, refund_amount, method, resolved_at, notes
       FROM Deposits
      WHERE rental_id = ?`,
    [rentalId]
  );
  return rows[0];
}

/**
 * The 1:1 penalty row for a rental, or undefined if none exists.
 * penalty_amount is a STORED generated column — read-only here, never
 * written (ADR-0007).
 */
export async function getPenalty(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT penalty_id, rental_id, days_overdue, daily_penalty_rate, penalty_amount,
            status, resolution_method, assessed_at
       FROM Late_Penalties
      WHERE rental_id = ?`,
    [rentalId]
  );
  return rows[0];
}

/** List-shaped rental rows for one customer. */
export async function listForCustomer(executor, customerId) {
  return list(executor, { customerId });
}

/** A unit's line-item rental history, newest first. */
export async function listForInventory(executor, inventoryId) {
  const [rows] = await executor.query(
    `SELECT r.rental_id, r.rental_date, r.expected_return_date, r.actual_return_date,
            r.status, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            ri.daily_rate, ri.line_subtotal, ri.returned_at, ri.return_condition
       FROM Rental_Items ri
       JOIN Rentals r ON r.rental_id = ri.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE ri.inventory_id = ?
      ORDER BY r.rental_date DESC`,
    [inventoryId]
  );
  return rows;
}

/**
 * Checkout step 4 (ADR-0005 transaction, structure.md §2): inserts the
 * Rentals header. `rental_date` and `status` come from column defaults
 * ('Active') — never set from JS. `staff_id` must be the session user's id,
 * never a body value (enforced by the caller). Returns insertId.
 */
export async function create(executor, { customer_id, staff_id, expected_return_date, notes }) {
  const [result] = await executor.query(
    `INSERT INTO Rentals (customer_id, staff_id, expected_return_date, notes)
     VALUES (?, ?, ?, ?)`,
    [customer_id, staff_id, expected_return_date, notes]
  );
  return result.insertId;
}

/**
 * Checkout step 5: inserts one Rental_Items line, snapshotting `daily_rate`
 * off the just-locked Inventory row and computing `line_subtotal` entirely in
 * SQL (D8/A6, ADR-0006/0007) — GREATEST(..., 1) enforces the same-day
 * minimum-1-day charge. No JS arithmetic ever touches a rate or subtotal.
 */
export async function insertItem(executor, { rentalId, inventoryId, checkoutCondition }) {
  await executor.query(
    `INSERT INTO Rental_Items
       (rental_id, inventory_id, daily_rate, checkout_condition, line_subtotal)
     SELECT r.rental_id, i.inventory_id, i.daily_rate, ?,
            GREATEST(DATEDIFF(r.expected_return_date, DATE(r.rental_date)), 1)
              * i.daily_rate
       FROM Rentals r
       JOIN Inventory i ON i.inventory_id = ?
      WHERE r.rental_id = ?`,
    [checkoutCondition, inventoryId, rentalId]
  );
}

/** Checkout step 6: freezes Rentals.total_amount as the sum of its lines' subtotals. */
export async function setTotal(executor, rentalId) {
  await executor.query(
    `UPDATE Rentals
        SET total_amount = (SELECT COALESCE(SUM(line_subtotal), 0) FROM Rental_Items WHERE rental_id = ?)
      WHERE rental_id = ?`,
    [rentalId, rentalId]
  );
}

/**
 * Checkout step 9: reads back the committed rental_id/status/total_amount
 * inside the same transaction, before commit — the response is built from
 * DB truth, never recomputed in JS.
 */
export async function getCheckoutResult(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT rental_id, status, total_amount FROM Rentals WHERE rental_id = ?`,
    [rentalId]
  );
  return rows[0];
}

export default {
  markOverdue,
  list,
  listOverdue,
  getById,
  listItems,
  getDeposit,
  getPenalty,
  listForCustomer,
  listForInventory,
  create,
  insertItem,
  setTotal,
  getCheckoutResult,
};
