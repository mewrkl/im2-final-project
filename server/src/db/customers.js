// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Customers writes are single-statement, so services below pass
// `pool` directly — no transaction needed here.
//
// gov_id_hash is server-internal only: never select it into any list/detail
// result. Every function below lists the exposed columns explicitly instead
// of `SELECT *`.

const EXPOSED_COLUMNS = `
  customer_id, first_name, last_name, phone, email, address,
  gov_id_type, gov_id_last4, is_active, created_at
`;

// Escapes LIKE metacharacters (\, %, _) so a search term containing them is
// treated as a literal prefix, not a wildcard pattern. Only for LIKE params —
// exact-match params (gov_id_last4, gov_id_hash) use the raw term/hash.
function escapeLikePrefix(term) {
  return term.replace(/[\\%_]/g, '\\$&');
}

// Shared WHERE builder — list() and count() must never drift, so both call
// this instead of duplicating the condition text.
function buildFilter({ search, searchHash, isActive } = {}) {
  const conditions = [];
  const params = [];

  if (search) {
    const prefix = `${escapeLikePrefix(search)}%`;
    conditions.push(
      `(first_name LIKE ? OR last_name LIKE ?
        OR CONCAT(first_name, ' ', last_name) LIKE ?
        OR phone LIKE ? OR gov_id_last4 = ? OR gov_id_hash = ?)`
    );
    params.push(prefix, prefix, prefix, prefix, search, searchHash ?? null);
  }
  if (isActive !== undefined) {
    conditions.push('is_active = ?');
    params.push(isActive ? 1 : 0);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * Lists customers, optionally filtered by a search term and/or `isActive`.
 * With neither, returns everyone ordered by name (uses idx_customers_name).
 * `search` (already trimmed by the controller) prefix-matches name/phone;
 * `searchHash` (HMAC of the term, only when the term could be a full gov-ID)
 * exact-matches gov_id_hash. gov_id_last4 is matched exactly against `search`.
 *
 * `{ limit, offset }` is optional — omitted (the internal-reuse shape every
 * existing caller still uses) returns every matching row unchanged; when
 * provided, `LIMIT ? OFFSET ?` is appended (Workstream C pagination).
 */
export async function list(executor, { search, searchHash, isActive } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ search, searchHash, isActive });
  const allParams = [...params];
  let sql = `SELECT ${EXPOSED_COLUMNS} FROM Customers ${where} ORDER BY last_name, first_name`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }
  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/** Total matching-row count for the same filter `list` uses — same WHERE, built once. */
export async function count(executor, { search, searchHash, isActive } = {}) {
  const { where, params } = buildFilter({ search, searchHash, isActive });
  const [rows] = await executor.query(`SELECT COUNT(*) AS total FROM Customers ${where}`, params);
  return rows[0].total;
}

/** Single customer by id (exposed columns only), or undefined if no such row. */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} FROM Customers WHERE customer_id = ?`,
    [id]
  );
  return rows[0];
}

/**
 * Looks up a customer by their full gov-ID hash — pre-insert/pre-update
 * duplicate check (friendlier 409 than waiting for ER_DUP_ENTRY; the unique
 * index remains the race-safe backstop). Returns the exposed row or undefined.
 */
export async function findByGovIdHash(executor, hash) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} FROM Customers WHERE gov_id_hash = ?`,
    [hash]
  );
  return rows[0];
}

/** Inserts a new customer. `data` carries derived gov_id_last4/gov_id_hash, never the raw number. Returns insertId. */
export async function create(executor, data) {
  const [result] = await executor.query(
    `INSERT INTO Customers
       (first_name, last_name, phone, email, address, gov_id_type, gov_id_last4, gov_id_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.first_name,
      data.last_name,
      data.phone,
      data.email,
      data.address,
      data.gov_id_type,
      data.gov_id_last4,
      data.gov_id_hash,
    ]
  );
  return result.insertId;
}

/**
 * Updates a customer's profile. `data.govIdProvided` controls whether the
 * gov-ID columns are overwritten (atomic replace) or left untouched (the
 * edit form doesn't hold the full number, so re-entry isn't forced).
 * Returns affectedRows.
 */
export async function update(executor, id, data) {
  if (data.govIdProvided) {
    const [result] = await executor.query(
      `UPDATE Customers
          SET first_name = ?, last_name = ?, phone = ?, email = ?, address = ?,
              gov_id_type = ?, gov_id_last4 = ?, gov_id_hash = ?
        WHERE customer_id = ?`,
      [
        data.first_name,
        data.last_name,
        data.phone,
        data.email,
        data.address,
        data.gov_id_type,
        data.gov_id_last4,
        data.gov_id_hash,
        id,
      ]
    );
    return result.affectedRows;
  }

  const [result] = await executor.query(
    `UPDATE Customers
        SET first_name = ?, last_name = ?, phone = ?, email = ?, address = ?
      WHERE customer_id = ?`,
    [data.first_name, data.last_name, data.phone, data.email, data.address, id]
  );
  return result.affectedRows;
}

/** Flips is_active (activate/reactivate both go through this, D10). Returns affectedRows. */
export async function setActive(executor, id, isActive) {
  const [result] = await executor.query(
    'UPDATE Customers SET is_active = ? WHERE customer_id = ?',
    [isActive ? 1 : 0, id]
  );
  return result.affectedRows;
}

// listRentals is deliberately not implemented yet — the real query ships with
// the rentals module (it needs the overdue-flip logic that lives there), so
// the service layer stubs [] directly instead of calling into this module.

/**
 * Count of customers created since the first of the current calendar month
 * (inclusive). Date math stays in SQL (ADR-0006) — `DATE_FORMAT(CURDATE(),
 * '%Y-%m-01')` is this month's first day, computed against the DB server's
 * own clock rather than the app server's.
 */
export async function countNewThisMonth(executor) {
  const [rows] = await executor.query(
    `SELECT COUNT(*) AS total
       FROM Customers
      WHERE created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`
  );
  return rows[0].total;
}

/**
 * New-customer counts per calendar month, for the last 6 months including
 * the current one. Only months with at least one row come back — the CLIENT
 * zero-fills the gaps for display (mirrors Dashboard's fillLast3Months
 * rationale: the server reports what happened, the client fills the axis).
 */
export async function newPerMonth(executor) {
  const [rows] = await executor.query(
    `SELECT DATE_FORMAT(created_at, '%Y-%m') AS month, COUNT(*) AS count
       FROM Customers
      WHERE created_at >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 5 MONTH)
      GROUP BY month
      ORDER BY month`
  );
  return rows;
}

export default { list, count, getById, findByGovIdHash, create, update, setActive, countNewThisMonth, newPerMonth };
