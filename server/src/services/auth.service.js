import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import { findByUsername } from '../db/staffUsers.js';
import { AppError } from '../shared/AppError.js';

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

export default { login };
