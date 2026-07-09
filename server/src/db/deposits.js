// Executor-first (ADR-0005): pool for reads, connection for anything inside a
// transaction. `create` (F8) writes inside the checkout transaction; the
// list/getById/getSuggestion/resolve functions below (F10) are read/resolve
// paths that always run on the pool — resolution is a single guarded UPDATE,
// never a multi-statement transaction.

/**
 * Deposit queue rows, joined to Rentals + Customers. `status` is `'Held'`
 * (default queue view), an enum value (filter), or `null` (all statuses).
 * The Held view is sorted oldest-first (`created_at ASC` — longest-held
 * liability first, a work queue); every other view is `resolved_at DESC`.
 */
// Shared WHERE builder — list() and count() must never drift.
function buildFilter({ status } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('d.status = ?');
    params.push(status);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * `{ limit, offset }` is optional — omitted returns every matching row
 * unchanged; when provided, `LIMIT ? OFFSET ?` is appended (Workstream C
 * pagination).
 */
export async function list(executor, { status } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ status });
  const allParams = [...params];
  const orderBy = status === 'Held' ? 'd.created_at ASC' : 'd.resolved_at DESC';

  let sql = `SELECT d.deposit_id, d.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.status AS rental_status, d.amount, d.status, d.refund_amount, d.method,
            d.resolved_at, d.created_at
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
       ${where}
      ORDER BY ${orderBy}`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }

  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/** Total matching-row count for the same filter `list` uses — same WHERE, built once. */
export async function count(executor, { status } = {}) {
  const { where, params } = buildFilter({ status });
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS total
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
       ${where}`,
    params
  );
  return rows[0].total;
}

/**
 * Full deposit row + rental context (dates, current rental status) + notes.
 * Returns undefined when no such deposit exists.
 */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT d.deposit_id, d.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            r.status AS rental_status, d.amount, d.status, d.refund_amount, d.method,
            d.resolved_at, d.created_at, d.notes,
            r.rental_date, r.expected_return_date, r.actual_return_date
       FROM Deposits d
       JOIN Rentals r ON r.rental_id = d.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE d.deposit_id = ?`,
    [id]
  );
  return rows[0];
}

/**
 * A7 refund suggestion. `penalty_due` only counts a
 * penalty still claimable against the deposit (Pending, or Resolved via
 * Deposit Deduction) — a Waived or separately-paid penalty must not reduce
 * the refund twice. `damage_charges` sums every Damage_Assessment attached
 * to the rental's lines. All arithmetic is DECIMAL, computed in SQL — never
 * JS floats. Returns undefined when no such deposit exists.
 */
export async function getSuggestion(executor, depositId) {
  const [rows] = await executor.query(
    `SELECT d.amount AS deposit_amount,
            COALESCE(lp.penalty_amount, 0.00) AS penalty_due,
            COALESCE(dmg.total_damage, 0.00) AS damage_charges,
            GREATEST(d.amount - COALESCE(lp.penalty_amount, 0.00) - COALESCE(dmg.total_damage, 0.00), 0) AS suggested_refund,
            GREATEST(COALESCE(lp.penalty_amount, 0.00) + COALESCE(dmg.total_damage, 0.00) - d.amount, 0) AS uncovered
       FROM Deposits d
       LEFT JOIN Late_Penalties lp
              ON lp.rental_id = d.rental_id
             AND (lp.status = 'Pending' OR (lp.status = 'Resolved' AND lp.resolution_method = 'Deposit Deduction'))
       LEFT JOIN (
              SELECT ri.rental_id, SUM(da.charge_to_customer) AS total_damage
                FROM Damage_Assessments da
                JOIN Rental_Items ri ON ri.rental_item_id = da.rental_item_id
               GROUP BY ri.rental_id
            ) dmg ON dmg.rental_id = d.rental_id
      WHERE d.deposit_id = ?`,
    [depositId]
  );
  return rows[0];
}

/**
 * Guarded UPDATE: resolves a Held deposit to one of Full Refund /
 * Partial Refund / Forfeited. The `WHERE status = 'Held'` clause is the only
 * concurrency control needed — a double-resolution race leaves the loser's
 * UPDATE matching zero rows. `resolved_at = NOW()` in SQL (ADR-0006).
 * Returns `affectedRows` (0 means already resolved, or missing).
 */
export async function resolve(executor, id, { status, refundAmount, method, notes }) {
  const [result] = await executor.query(
    `UPDATE Deposits
        SET status = ?, refund_amount = ?, method = ?, notes = ?, resolved_at = NOW()
      WHERE deposit_id = ? AND status = 'Held'`,
    [status, refundAmount, method, notes, id]
  );
  return result.affectedRows;
}

/**
 * Checkout step 7 (structure.md §2 / D7): inserts the 1:1 Deposits row,
 * status defaulting to 'Held'. Two shapes, both parameterized:
 *  - override present (tested by `!== null`, never truthiness — an override
 *    of exactly 0 must win, not fall through to the computed sum): a plain
 *    INSERT with the given amount.
 *  - no override: amount = SUM of the (already row-locked) units'
 *    deposit_amount, computed in SQL — the rows are still X-locked from
 *    lockByIds, so the sum is exactly the values just checked.
 * Returns insertId.
 */
export async function create(executor, { rentalId, method, depositOverride, inventoryIds }) {
  if (depositOverride !== null && depositOverride !== undefined) {
    const [result] = await executor.query(
      `INSERT INTO Deposits (rental_id, amount, method) VALUES (?, ?, ?)`,
      [rentalId, depositOverride, method]
    );
    return result.insertId;
  }

  const placeholders = inventoryIds.map(() => '?').join(', ');
  const [result] = await executor.query(
    `INSERT INTO Deposits (rental_id, amount, method)
     SELECT ?, COALESCE(SUM(deposit_amount), 0), ?
       FROM Inventory
      WHERE inventory_id IN (${placeholders})`,
    [rentalId, method, ...inventoryIds]
  );
  return result.insertId;
}

export default { create, list, count, getById, getSuggestion, resolve };
