import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import { findByUsername, getAuthById, updatePassword } from '../db/staffUsers.js';
import { AppError } from '../shared/AppError.js';

const BCRYPT_COST = 10;

// No transaction here — login is a single read (ADR-0005 transactions are
// for multi-statement writes only).

/**
 * Verifies username/password against Staff_Users. One identical error for
 * unknown username, wrong password, and inactive account — deliberately
 * indistinguishable so a failed login never confirms a username exists.
 * Returns the ADR-0002 session payload only; password_hash and is_active
 * never leave this function.
 */
export async function login(username, password) {
  const row = await findByUsername(pool, username);

  const passwordMatches = row ? await bcrypt.compare(password, row.password_hash) : false;

  if (!row || !row.is_active || !passwordMatches) {
    throw new AppError(401, 'Invalid username or password');
  }

  return {
    staff_id: row.staff_id,
    username: row.username,
    full_name: row.full_name,
    role: row.role,
  };
}

/**
 * Self-service password change. One error, 400 (never 401 — a wrong-current-
 * password reply must not trigger the client's global 401-logout handler),
 * for wrong password, missing account, or a deactivated one; deliberately
 * indistinguishable, same reasoning as `login`'s single 401. Single-statement
 * write, no transaction (ADR-0005 is for multi-statement writes only); the
 * caller's session is untouched, so it stays valid after the change. Never
 * logs the password values.
 */
export async function changePassword(staffId, currentPassword, newPassword) {
  const row = await getAuthById(pool, staffId);
  const passwordMatches = row ? await bcrypt.compare(currentPassword, row.password_hash) : false;

  if (!row || !row.is_active || !passwordMatches) {
    throw new AppError(400, 'Current password is incorrect');
  }

  const password_hash = await bcrypt.hash(newPassword, BCRYPT_COST);
  await updatePassword(pool, staffId, password_hash);
}

export default { login, changePassword };
