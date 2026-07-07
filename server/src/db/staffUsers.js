// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Partial for now — only the lookup auth needs; the staff
// management module adds the rest of the CRUD.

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

export default { findByUsername };
