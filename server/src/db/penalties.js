// Executor-first (ADR-0005): every function takes its executor (pool or a
// transaction connection) as the first argument. Resolution-only module
// (F10) — creation happens inside the F9 return transaction
// (rentals.js/insertLatePenalty). `penalty_amount` is a STORED generated
// column (ADR-0007) — never named in an INSERT/UPDATE here (errno 3105).

/**
 * Penalty queue rows, joined to Rentals + Customers. `status` is `'Pending'`
 * (default queue view), an enum value (filter), or `null` (all statuses).
 * The Pending view is sorted oldest-first (`assessed_at ASC` — a work
 * queue); every other view is `assessed_at DESC`.
 */
// Shared WHERE builder — list() and count() must never drift.
function buildFilter({ status } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('lp.status = ?');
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
  const orderBy = status === 'Pending' ? 'lp.assessed_at ASC' : 'lp.assessed_at DESC';

  let sql = `SELECT lp.penalty_id, lp.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            lp.days_overdue, lp.daily_penalty_rate, lp.penalty_amount, lp.status,
            lp.resolution_method, lp.assessed_at
       FROM Late_Penalties lp
       JOIN Rentals r ON r.rental_id = lp.rental_id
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
       FROM Late_Penalties lp
       JOIN Rentals r ON r.rental_id = lp.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
       ${where}`,
    params
  );
  return rows[0].total;
}

/**
 * Full penalty row + rental dates. Returns undefined when no such penalty
 * exists.
 */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT lp.penalty_id, lp.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            lp.days_overdue, lp.daily_penalty_rate, lp.penalty_amount, lp.status,
            lp.resolution_method, lp.assessed_at,
            r.rental_date, r.expected_return_date, r.actual_return_date
       FROM Late_Penalties lp
       JOIN Rentals r ON r.rental_id = lp.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
      WHERE lp.penalty_id = ?`,
    [id]
  );
  return rows[0];
}

/**
 * Guarded UPDATE (D2): resolves a Pending penalty to Resolved
 * (+ resolution_method) or Waived. The `WHERE status = 'Pending'` clause is
 * the only concurrency control needed. Never names `penalty_amount`.
 * Returns `affectedRows` (0 means already resolved/waived, or missing).
 */
export async function resolve(executor, id, { status, resolutionMethod }) {
  const [result] = await executor.query(
    `UPDATE Late_Penalties
        SET status = ?, resolution_method = ?
      WHERE penalty_id = ? AND status = 'Pending'`,
    [status, resolutionMethod, id]
  );
  return result.affectedRows;
}

export default { list, count, getById, resolve };
