// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Partial for now — only the lookup auth needs; the staff
// management module adds the rest of the CRUD.

const SAFE_COLUMNS = `staff_id, username, full_name, role, is_active, created_at`;

/**
 * Looks up a staff account by username for login. Returns the row (including
 * password_hash — stripped by the service layer, never by callers) or
 * undefined if no such username exists.
 */
export async function findByUsername(executor, username) {
  const [rows] = await executor.query(
    'SELECT staff_id, username, password_hash, full_name, role, is_active FROM Staff_Users WHERE username = ?',
    [username]
  );
  return rows[0];
}

/**
 * Password hash + active flag for one account, by id — the password-change
 * endpoint's own current-password check (never the login lookup, which
 * goes by username). Returns undefined if no such id.
 */
export async function getAuthById(executor, id) {
  const [rows] = await executor.query(
    'SELECT staff_id, password_hash, is_active FROM Staff_Users WHERE staff_id = ?',
    [id]
  );
  return rows[0];
}

// Shared WHERE builder — list() and count() must never drift.
function buildFilter({ role, isActive } = {}) {
  const conditions = [];
  const params = [];

  if (role) {
    conditions.push('role = ?');
    params.push(role);
  }
  if (isActive !== undefined) {
    conditions.push('is_active = ?');
    params.push(isActive ? 1 : 0);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * Staff accounts, safe columns only, ordered by full name. `role` and
 * `isActive` are optional and AND-combine (Workstream D's role/status
 * grouping needs both). `{ limit, offset }` is optional — omitted returns
 * every matching row unchanged; when provided, `LIMIT ? OFFSET ?` is
 * appended (Workstream C pagination).
 */
export async function list(executor, { role, isActive } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ role, isActive });
  const allParams = [...params];

  let sql = `SELECT ${SAFE_COLUMNS} FROM Staff_Users ${where} ORDER BY full_name`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }

  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/** Total matching-row count for the same filter `list` uses — same WHERE, built once. */
export async function count(executor, { role, isActive } = {}) {
  const { where, params } = buildFilter({ role, isActive });
  const [rows] = await executor.query(`SELECT COUNT(*) AS total FROM Staff_Users ${where}`, params);
  return rows[0].total;
}

/** Single staff account by id (safe columns only), or undefined if no such row. */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT ${SAFE_COLUMNS} FROM Staff_Users WHERE staff_id = ?`,
    [id]
  );
  return rows[0];
}

/** Inserts a new account. `data.password_hash` is the already-bcrypt-hashed value. Returns insertId. */
export async function create(executor, data) {
  const [result] = await executor.query(
    `INSERT INTO Staff_Users (username, password_hash, full_name, role)
     VALUES (?, ?, ?, ?)`,
    [data.username, data.password_hash, data.full_name, data.role]
  );
  return result.insertId;
}

/**
 * Updates full_name/role only. `password_hash`, `username`, and `is_active`
 * are structurally excluded from this column list — a PUT body can never
 * reach any of them (password resets go through `updatePassword`; username
 * is immutable; activation state belongs to `setActive`). Returns affectedRows.
 */
export async function update(executor, id, data) {
  const [result] = await executor.query(
    `UPDATE Staff_Users SET full_name = ?, role = ? WHERE staff_id = ?`,
    [data.full_name, data.role, id]
  );
  return result.affectedRows;
}

/** Resets the password hash — the only function allowed to write password_hash outside creation. Returns affectedRows. */
export async function updatePassword(executor, id, passwordHash) {
  const [result] = await executor.query(
    'UPDATE Staff_Users SET password_hash = ? WHERE staff_id = ?',
    [passwordHash, id]
  );
  return result.affectedRows;
}

/** Flips is_active (activate/deactivate both go through this, same as the customers module). Returns affectedRows. */
export async function setActive(executor, id, isActive) {
  const [result] = await executor.query(
    'UPDATE Staff_Users SET is_active = ? WHERE staff_id = ?',
    [isActive ? 1 : 0, id]
  );
  return result.affectedRows;
}

export default { findByUsername, getAuthById, list, count, getById, create, update, updatePassword, setActive };
