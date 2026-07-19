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
            lp.resolution_method, lp.payment_method, lp.reference_no, lp.assessed_at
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
 * Per-status counts + amount sums for the summary/overview view. GROUP BY
 * on the same table buildFilter targets: count()'s Rentals/Customers inner
 * joins ride NOT-NULL FKs, so they can't change cardinality — each status's
 * `count` here equals count(executor, { status }) exactly, which is the
 * total the filtered table shows. `penalty_amount` is the STORED generated
 * column — read-only SUM (ADR-0007), returned as mysql2's DECIMAL string.
 * Absent statuses are zero-filled by the service (enum order, ADR-0004).
 */
export async function summaryByStatus(executor) {
  const [rows] = await executor.query(
    `SELECT lp.status, COUNT(*) AS count, SUM(lp.penalty_amount) AS amount_total
       FROM Late_Penalties lp
      GROUP BY lp.status`
  );
  return rows;
}

/**
 * Full penalty row + rental dates. Returns undefined when no such penalty
 * exists.
 */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT lp.penalty_id, lp.rental_id, CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
            lp.days_overdue, lp.daily_penalty_rate, lp.penalty_amount, lp.status,
            lp.resolution_method, lp.payment_method, lp.reference_no, lp.assessed_at,
            lp.resolved_by, lp.resolved_at, lp.waive_reason, su.full_name AS resolved_by_name,
            r.rental_date, r.expected_return_date, r.actual_return_date
       FROM Late_Penalties lp
       JOIN Rentals r ON r.rental_id = lp.rental_id
       JOIN Customers c ON c.customer_id = r.customer_id
       -- LEFT: a Pending penalty has no decider yet.
       LEFT JOIN Staff_Users su ON su.staff_id = lp.resolved_by
      WHERE lp.penalty_id = ?`,
    [id]
  );
  return rows[0];
}

/**
 * The rental's penalty, only while it is still undecided. Read inside the
 * deposit-resolution transaction to gate it (ADR-0018) — `uq_penalty_rental`
 * makes this at most one row, served `const` off that unique index.
 *
 * **Never make this `FOR UPDATE`.** Not merely unnecessary — actively harmful.
 * Under REPEATABLE READ, `WHERE rental_id = ? AND status = 'Pending'` matching
 * *no* row (the common case: most rentals have no penalty) takes a gap lock on
 * `uq_penalty_rental`. That gap would block a concurrent return's penalty
 * INSERT for the life of the deposit transaction, while this transaction still
 * holds the Deposits X-lock — manufacturing a Deposits → Late_Penalties edge
 * against the return flow's own order, which is the ADR-0015 deadlock shape
 * exactly. Plain reads take no locks and add no edges.
 *
 * Non-locking is also sufficient, not a compromise. The transaction's read view
 * is fixed at its first consistent read (`getById` in deposits.service.js), so
 * this gate, `getSuggestion` and `computeUncovered` all see one snapshot — the
 * gate cannot disagree with the figure it protects. A penalty cannot *become*
 * Pending underneath it either: penalties insert as Pending and only ever move
 * to Resolved/Waived (see the guarded UPDATE below), and a new one requires the
 * return transaction, which the rental-state guard has already excluded off that
 * same snapshot. The reverse — a penalty decided in the gap — only yields a
 * spurious 422 that succeeds on retry, which is the safe way to be wrong.
 */
export async function findPendingByRental(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT penalty_id, penalty_amount
       FROM Late_Penalties
      WHERE rental_id = ? AND status = 'Pending'`,
    [rentalId]
  );
  return rows[0];
}

/**
 * Guarded UPDATE (D2): resolves a Pending penalty to Resolved
 * (+ resolution_method) or Waived. The `WHERE status = 'Pending'` clause is
 * the only concurrency control needed. Never names `penalty_amount`.
 * Returns `affectedRows` (0 means already resolved/waived, or missing).
 *
 * `resolvedBy` is the acting staff id from the session — the caller must not
 * source it from the request body. `resolved_at` is stamped by the database,
 * not by JS, so it shares the server clock with `assessed_at`.
 */
export async function resolve(executor, id, { status, resolutionMethod, paymentMethod, referenceNo, resolvedBy, waiveReason }) {
  const [result] = await executor.query(
    `UPDATE Late_Penalties
        SET status = ?, resolution_method = ?, payment_method = ?, reference_no = ?,
            resolved_by = ?, resolved_at = NOW(), waive_reason = ?
      WHERE penalty_id = ? AND status = 'Pending'`,
    [status, resolutionMethod, paymentMethod ?? null, referenceNo ?? null, resolvedBy, waiveReason ?? null, id]
  );
  return result.affectedRows;
}

export default { list, count, summaryByStatus, getById, findPendingByRental, resolve };
