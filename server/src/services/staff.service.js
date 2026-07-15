import bcrypt from 'bcryptjs';
import pool from '../db/pool.js';
import * as staffDb from '../db/staffUsers.js';
import { AppError } from '../shared/AppError.js';
import { parsePagination } from '../shared/pagination.js';

const BCRYPT_COST = 10;

// Both duplicate-username paths (pre-check and ER_DUP_ENTRY backstop) share
// this one message so they can never drift. Naming the deactivated-account
// cause is safe here and deliberate: these routes are admin-only, and a
// deactivated account holds its username forever (username is immutable), so
// without the hint the conflicting row is invisible under the default filter.
// Deliberately unlike the login 401, which must stay vague for anonymous callers.
const USERNAME_TAKEN_MESSAGE = 'Username is already taken. It may belong to a deactivated account.';

// Nothing in this module ever logs req.body, a password, or a hash.

/**
 * `role`/`isActive` are already-validated (enum/boolean) filters from the
 * controller; `search` (already trimmed) prefix-matches full_name/username.
 * Returns the paginated `{ rows, total, page, pageSize }` shape — same
 * contract as every other list endpoint, even though this admin-only,
 * small dataset rarely needs a second page.
 */
export async function list({ role, isActive, search, page, pageSize } = {}) {
  const pagination = parsePagination({ page, pageSize });
  const filters = { role, isActive, search };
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
    throw new AppError(409, USERNAME_TAKEN_MESSAGE);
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
      throw new AppError(409, USERNAME_TAKEN_MESSAGE);
    }
    throw err;
  }
}

/**
 * Last-admin invariant: at least one active Administrator must always
 * remain. Must run inside the caller's transaction, after
 * `staffDb.lockActiveAdminIds` has locked the current active-admin rowset
 * FOR UPDATE — that lock is what makes this race-safe: two concurrent
 * transactions touching *different* admin rows both lock the same
 * overlapping rowset (since, at query time, both targets are still active
 * admins), so the second is blocked until the first commits and re-reads
 * the post-commit truth before deciding. Verified directly against this
 * database with a standalone two-connection script: a second connection's
 * `SELECT ... FOR UPDATE` against this same WHERE clause genuinely blocks
 * until the first connection commits or rolls back, then observes the
 * post-commit row set — not a stale snapshot. There is no automated test
 * exercising that exact interleaving end-to-end here, because doing so
 * would require driving the reject-to-zero boundary through two real,
 * *committed* concurrent writes to the seeded login account every suite in
 * this repo shares — the transactional-rollback tests below exercise this
 * function and `lockActiveAdminIds` faithfully instead, without that
 * shared-state risk.
 *
 * `targetId`/`staysActiveAdmin` describe the state the target row would be
 * in *after* the pending change (e.g. role changed away from
 * Administrator, or is_active flipped to false); `activeAdminIds` is the
 * locked rowset read moments earlier in the same transaction.
 *
 * Exported (alongside `update`/`setActive`, its only real callers) so
 * tests can exercise the boundary logic directly and deterministically,
 * without a database.
 */
export function assertAdminRemains(activeAdminIds, targetId, staysActiveAdmin) {
  let count = activeAdminIds.length;
  if (activeAdminIds.includes(targetId) && !staysActiveAdmin) {
    count -= 1;
  }
  if (count < 1) {
    throw new AppError(422, 'At least one active Administrator must remain');
  }
}

/**
 * data: { full_name, role, password? }. `sessionUser` is the acting admin's
 * session payload — self-demotion guard: an admin editing their own
 * account with role !== 'Administrator' -> 422. If `password` is present,
 * it's hashed and written through the dedicated `updatePassword` function.
 * Always transactional (ADR-0005 template) so the last-admin invariant can
 * be checked and enforced under a row lock in the same transaction as the
 * write.
 */
export async function update(id, data, sessionUser) {
  const existing = await getById(id); // 404s if missing

  if (sessionUser.staff_id === id && data.role !== 'Administrator') {
    throw new AppError(422, 'You cannot change your own role');
  }

  const password_hash = data.password ? await bcrypt.hash(data.password, BCRYPT_COST) : null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const activeAdminIds = await staffDb.lockActiveAdminIds(conn);
    const staysActiveAdmin = data.role === 'Administrator' && existing.is_active === 1;
    assertAdminRemains(activeAdminIds, id, staysActiveAdmin);

    await staffDb.update(conn, id, { full_name: data.full_name, role: data.role });
    if (password_hash) {
      await staffDb.updatePassword(conn, id, password_hash);
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return staffDb.getById(pool, id);
}

/**
 * `sessionUser` is the acting admin's session payload — self-deactivation
 * guard: an admin deactivating their own account -> 422.
 * Reactivation is always allowed (even on one's own account, though the
 * guard above means an admin's own account is never inactive in practice).
 * Always transactional so the last-admin invariant (below) can be checked
 * and enforced under a row lock in the same transaction as the write.
 */
export async function setActive(id, isActive, sessionUser) {
  const existing = await getById(id); // 404s if missing

  if (sessionUser.staff_id === id && !isActive) {
    throw new AppError(422, 'You cannot deactivate your own account');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const activeAdminIds = await staffDb.lockActiveAdminIds(conn);
    const staysActiveAdmin = existing.role === 'Administrator' && isActive;
    assertAdminRemains(activeAdminIds, id, staysActiveAdmin);

    await staffDb.setActive(conn, id, isActive);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return staffDb.getById(pool, id);
}

export default { list, getById, create, update, setActive, assertAdminRemains };
