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

/**
 * Lists customers, optionally filtered by a single search term. With no
 * search, returns everyone ordered by name (uses idx_customers_name).
 * `search` (already trimmed by the controller) prefix-matches name/phone;
 * `searchHash` (HMAC of the term, only when the term could be a full gov-ID)
 * exact-matches gov_id_hash. gov_id_last4 is matched exactly against `search`.
 */
export async function list(executor, { search, searchHash } = {}) {
  if (!search) {
    const [rows] = await executor.query(
      `SELECT ${EXPOSED_COLUMNS} FROM Customers ORDER BY last_name, first_name`
    );
    return rows;
  }

  const prefix = `${escapeLikePrefix(search)}%`;
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} FROM Customers
     WHERE first_name LIKE ? OR last_name LIKE ?
        OR CONCAT(first_name, ' ', last_name) LIKE ?
        OR phone LIKE ? OR gov_id_last4 = ? OR gov_id_hash = ?
     ORDER BY last_name, first_name`,
    [prefix, prefix, prefix, prefix, search, searchHash ?? null]
  );
  return rows;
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

export default { list, getById, findByGovIdHash, create, update, setActive };
