import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import * as staffDb from '../db/staffUsers.js';
import { AppError } from '../shared/AppError.js';
import { parsePagination } from '../shared/pagination.js';

const BCRYPT_COST = 10;

// Nothing in this module ever logs req.body, a password, or a hash.

/**
 * `role`/`isActive` are already-validated (enum/boolean) filters from the
 * controller. Returns the paginated `{ rows, total, page, pageSize }` shape
 * (Workstream C) — same contract as every other list endpoint, even though
 * this admin-only, small dataset rarely needs a second page.
 */
export async function list({ role, isActive, page, pageSize } = {}) {
  const pagination = parsePagination({ page, pageSize });
  const filters = { role, isActive };
  const rows = await staffDb.list(pool, filters, { limit: pagination.limit, offset: pagination.offset });
  const total = await staffDb.count(pool, filters);
  return { rows, total, page: pagination.page, pageSize: pagination.pageSize };
}

export async function getById(id) {
  const row = await staffDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Staff account not found');
  }
  return row;
}

/**
 * data: { username, password, full_name, role }. Duplicate-username
 * pre-check (`ER_DUP_ENTRY` on `uq_staff_username` is the race-safe
 * backstop). New accounts are always created active (same as customers —
 * activation state belongs to `setActive`).
 */
export async function create(data) {
  const existing = await staffDb.findByUsername(pool, data.username);
  if (existing) {
    throw new AppError(409, 'Username is already taken');
  }

  const password_hash = await bcrypt.hash(data.password, BCRYPT_COST);

  try {
    const insertId = await staffDb.create(pool, {
      username: data.username,
      password_hash,
      full_name: data.full_name,
      role: data.role,
    });
    return staffDb.getById(pool, insertId);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'Username is already taken');
    }
    throw err;
  }
}

/**
 * data: { full_name, role, password? }. `sessionUser` is the acting admin's
 * session payload — self-demotion guard: an admin editing their own
 * account with role !== 'Administrator' -> 422. If `password` is present,
 * it's hashed and written through the dedicated `updatePassword` function.
 */
export async function update(id, data, sessionUser) {
  await getById(id); // 404s if missing

  if (sessionUser.staff_id === id && data.role !== 'Administrator') {
    throw new AppError(422, 'You cannot change your own role');
  }

  if (data.password) {
    // Profile change + password reset must land together or not at all
    // (ADR-0005 transaction template).
    const password_hash = await bcrypt.hash(data.password, BCRYPT_COST);
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await staffDb.update(conn, id, { full_name: data.full_name, role: data.role });
      await staffDb.updatePassword(conn, id, password_hash);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } else {
    await staffDb.update(pool, id, { full_name: data.full_name, role: data.role });
  }

  return staffDb.getById(pool, id);
}

/**
 * `sessionUser` is the acting admin's session payload — self-deactivation
 * guard: an admin deactivating their own account -> 422.
 * Reactivation is always allowed (even on one's own account, though the
 * guard above means an admin's own account is never inactive in practice).
 */
export async function setActive(id, isActive, sessionUser) {
  await getById(id); // 404s if missing

  if (sessionUser.staff_id === id && !isActive) {
    throw new AppError(422, 'You cannot deactivate your own account');
  }

  await staffDb.setActive(pool, id, isActive);
  return staffDb.getById(pool, id);
}

export default { list, getById, create, update, setActive };
