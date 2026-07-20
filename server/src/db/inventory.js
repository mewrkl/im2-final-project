// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Inventory writes here are single-statement, so services
// below pass `pool` directly — no transaction needed here.

// ADR-0013: `deposit_amount` is no longer a stored column. It is derived from
// replacement_cost x the resolved deposit percentage (category rate, else the
// house rate in the Settings singleton), ROUNDed per unit. Exposed under the
// old name so Inventory.jsx / NewRental.jsx consumers are unaffected. The
// per-unit ROUND here MUST match deposits.create()'s SUM(ROUND(...)) exactly,
// so the client preview (which sums these per-unit figures) equals the stored
// deposit total.
const DERIVED_DEPOSIT = `
  ROUND(i.replacement_cost *
        COALESCE(c.deposit_percentage, (SELECT deposit_percentage FROM Settings LIMIT 1))
        / 100, 2)
`;

const EXPOSED_COLUMNS = `
  i.inventory_id, i.category_id, c.name AS category_name, i.serial_number,
  i.model, i.brand, i.daily_rate, ${DERIVED_DEPOSIT} AS deposit_amount, i.replacement_cost,
  i.availability, i.condition_notes, i.acquired_date, i.created_at, i.updated_at
`;

const BASE_JOIN = `
  FROM Inventory i
  JOIN Equipment_Categories c ON c.category_id = i.category_id
`;

// Escapes LIKE metacharacters (\, %, _) so a search term containing them is
// treated as a literal prefix, not a wildcard pattern (same pattern as
// db/customers.js's escapeLikePrefix).
function escapeLikePrefix(term) {
  return term.replace(/[\\%_]/g, '\\$&');
}

// Shared WHERE builder — list() and count() must never drift.
function buildFilter({ availability, categoryId, search } = {}) {
  const conditions = [];
  const params = [];

  if (availability) {
    conditions.push('i.availability = ?');
    params.push(availability);
  }
  if (categoryId) {
    conditions.push('i.category_id = ?');
    params.push(categoryId);
  }
  if (search) {
    const prefix = `${escapeLikePrefix(search)}%`;
    conditions.push('(i.serial_number LIKE ? OR i.model LIKE ? OR i.brand LIKE ?)');
    params.push(prefix, prefix, prefix);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * Lists units, always joined to Equipment_Categories for `category_name`.
 * Filters AND-combine and are each optional:
 *  - `availability` — exact match (idx_inventory_availability)
 *  - `categoryId` — exact match (FK index)
 *  - `search` — prefix LIKE (`term%`) on serial_number OR model OR brand
 * ORDER BY category_name, model, serial_number.
 *
 * `{ limit, offset }` is optional — omitted returns every matching row
 * unchanged; when provided, `LIMIT ? OFFSET ?` is appended (Workstream C
 * pagination).
 */
export async function list(executor, { availability, categoryId, search } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ availability, categoryId, search });
  const allParams = [...params];

  let sql = `SELECT ${EXPOSED_COLUMNS} ${BASE_JOIN} ${where}
     ORDER BY category_name, i.model, i.serial_number`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }

  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/** Total matching-row count for the same filter `list` uses — same WHERE, built once. */
export async function count(executor, { availability, categoryId, search } = {}) {
  const { where, params } = buildFilter({ availability, categoryId, search });
  const [rows] = await executor.query(`SELECT COUNT(*) AS total ${BASE_JOIN} ${where}`, params);
  return rows[0].total;
}

/**
 * Per-availability counts for the summary/overview view. Targets the same
 * table buildFilter's `availability` clause does, so each status's `count`
 * here equals count(executor, { availability: status }) exactly — the total
 * the filtered table shows. Absent statuses are zero-filled by the service
 * (enum order, ADR-0004). `ORDER BY FIELD(...)` pins enum order in SQL too,
 * though the service re-orders anyway when zero-filling.
 *
 * This deliberately duplicates db/dashboard.js's fleetByAvailability — that
 * file is uncommitted owner WIP and must not be imported-from or edited yet
 * (see the owner's note on the summary-overview conversions). Unify the two
 * once the WIP lands.
 */
export async function summaryByAvailability(executor) {
  const [rows] = await executor.query(
    `SELECT i.availability, COUNT(*) AS count
       FROM Inventory i
      GROUP BY i.availability
      ORDER BY FIELD(i.availability, 'Available', 'Rented Out', 'Under Maintenance', 'Retired')`
  );
  return rows;
}

/** Single unit by id (joined shape), or undefined if no such row. */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} ${BASE_JOIN} WHERE i.inventory_id = ?`,
    [id]
  );
  return rows[0];
}

/** Looks up a unit by exact serial number — pre-insert/pre-update duplicate check (`uq_inventory_serial` is the race-safe backstop). */
export async function findBySerial(executor, serial) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} ${BASE_JOIN} WHERE i.serial_number = ?`,
    [serial]
  );
  return rows[0];
}

/** Inserts a new unit. Returns insertId. */
export async function create(executor, data) {
  const [result] = await executor.query(
    `INSERT INTO Inventory
       (category_id, serial_number, model, brand, daily_rate,
        replacement_cost, condition_notes, acquired_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.category_id,
      data.serial_number,
      data.model,
      data.brand,
      data.daily_rate,
      data.replacement_cost,
      data.condition_notes,
      data.acquired_date,
    ]
  );
  return result.insertId;
}

/**
 * Updates a unit's editable fields. `availability` is structurally excluded
 * from this column list — a PUT body can never flip it.
 * Returns affectedRows.
 */
export async function update(executor, id, data) {
  const [result] = await executor.query(
    `UPDATE Inventory
        SET category_id = ?, serial_number = ?, model = ?, brand = ?,
            daily_rate = ?, replacement_cost = ?,
            condition_notes = ?, acquired_date = ?
      WHERE inventory_id = ?`,
    [
      data.category_id,
      data.serial_number,
      data.model,
      data.brand,
      data.daily_rate,
      data.replacement_cost,
      data.condition_notes,
      data.acquired_date,
      id,
    ]
  );
  return result.affectedRows;
}

/** Sets `availability` directly — the only path allowed to change it outside checkout/return/maintenance. Returns affectedRows. */
export async function setAvailability(executor, id, availability) {
  const [result] = await executor.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', [
    availability,
    id,
  ]);
  return result.affectedRows;
}

// listHistory is deliberately not implemented yet — the real rental-history
// query ships with the rentals module, so the service layer stubs []
// directly instead of calling into this module.

/**
 * Row-locks the requested units inside a transaction (checkout, ADR-0005/0008).
 * `ids` MUST already be sorted ascending by the caller — InnoDB's PK scan
 * locks in ascending index order, so a consistent sort across concurrent
 * checkouts gives every transaction the same global lock order and turns
 * would-be deadlocks into ordinary lock waits. The IN-list is built as
 * generated `?` placeholders — still fully parameterized, just not a single
 * bound array (mysql2's array-expansion is not relied upon here).
 * Returns only the rows that exist; missing ids are the caller's job to
 * detect by diffing against the requested id list.
 */
export async function lockByIds(executor, ids) {
  const placeholders = ids.map(() => '?').join(', ');
  const [rows] = await executor.query(
    `SELECT inventory_id, serial_number, daily_rate, replacement_cost, availability
       FROM Inventory
      WHERE inventory_id IN (${placeholders})
      FOR UPDATE`,
    ids
  );
  return rows;
}

/**
 * Flips the given (already-locked) units to 'Rented Out' inside the checkout
 * transaction. Returns affectedRows so the caller can assert every requested
 * unit was actually updated (belt-and-braces — see rentals.service.checkout).
 */
export async function markRentedOut(executor, ids) {
  const placeholders = ids.map(() => '?').join(', ');
  const [result] = await executor.query(
    `UPDATE Inventory SET availability = 'Rented Out' WHERE inventory_id IN (${placeholders})`,
    ids
  );
  return result.affectedRows;
}

/**
 * Return step 6 (structure.md §3.1, F9): one CASE UPDATE mapping every
 * returned unit's availability — Lost -> Retired, everything else
 * (Good/Damaged) -> Available. `allIdsAsc` and `lostIdsAsc` MUST already be
 * sorted ascending by the caller (consult BLOCKER #2): checkout FOR-UPDATE
 * locks Inventory ascending, and it locks even `Rented Out` rows before
 * rejecting them, so an unordered return touching the same units would
 * deadlock against a concurrent checkout. Same global lock order removes
 * that cycle. Falls back to a plain unconditional `SET availability =
 * 'Available'` when no line is Lost — same mapping, simpler SQL. Generated
 * `?` placeholders, fully parameterized. Returns affectedRows so the caller
 * can assert every requested unit was actually updated.
 */
export async function markReturnedUnits(executor, allIdsAsc, lostIdsAsc) {
  const allPlaceholders = allIdsAsc.map(() => '?').join(', ');

  if (lostIdsAsc.length === 0) {
    const [result] = await executor.query(
      `UPDATE Inventory SET availability = 'Available' WHERE inventory_id IN (${allPlaceholders})`,
      allIdsAsc
    );
    return result.affectedRows;
  }

  const lostPlaceholders = lostIdsAsc.map(() => '?').join(', ');
  const [result] = await executor.query(
    `UPDATE Inventory
        SET availability = CASE WHEN inventory_id IN (${lostPlaceholders}) THEN 'Retired' ELSE 'Available' END
      WHERE inventory_id IN (${allPlaceholders})`,
    [...lostIdsAsc, ...allIdsAsc]
  );
  return result.affectedRows;
}

/**
 * Flips a single already-locked unit to 'Under Maintenance' inside the
 * maintenance-log POST transaction. Eligibility (not Rented Out/Retired) is
 * already verified against the FOR-UPDATE-locked row before this call, so an
 * unconditional SET is correct here — same reasoning as markRentedOut. A
 * unit already 'Under Maintenance' is left unchanged (still returns
 * affectedRows = 1 for a matching row; MySQL only reports 0 for a no-op SET
 * when CLIENT_FOUND_ROWS isn't set — the caller doesn't rely on the count
 * distinguishing that case). Returns affectedRows.
 */
export async function markUnderMaintenance(executor, id) {
  const [result] = await executor.query('UPDATE Inventory SET availability = ? WHERE inventory_id = ?', [
    'Under Maintenance',
    id,
  ]);
  return result.affectedRows;
}

/**
 * Guarded revert for a maintenance log reaching a TERMINAL stage — either
 * 'Completed' or 'Cancelled'. Only frees a unit that is still
 * 'Under Maintenance' AND has no other open log. Must run after the log's own
 * status UPDATE in the same transaction, so the log that just finished no
 * longer counts as open against itself. The two guards make this safe by
 * construction — a unit manually flipped to 'Retired' mid-log stays
 * 'Retired', and a unit with another open log stays 'Under Maintenance'.
 * `affectedRows = 0` is a legitimate outcome, not an error.
 *
 * The terminal stages are listed explicitly rather than leaning on the ENUM's
 * declared order (which listLogs' ORDER BY does exploit). A sort order that
 * silently depended on declaration order would only look wrong; a PREDICATE
 * that did would strand units 'Under Maintenance' with no way out the moment
 * someone reordered the enum. Cheap literals, expensive failure.
 * Returns affectedRows.
 */
export async function revertFromMaintenance(executor, id) {
  const [result] = await executor.query(
    `UPDATE Inventory
        SET availability = 'Available'
      WHERE inventory_id = ?
        AND availability = 'Under Maintenance'
        AND NOT EXISTS (
              SELECT 1 FROM Maintenance_Logs m
               WHERE m.inventory_id = ? AND m.status NOT IN ('Completed', 'Cancelled')
            )`,
    [id, id]
  );
  return result.affectedRows;
}

export default {
  list,
  count,
  summaryByAvailability,
  getById,
  findBySerial,
  create,
  update,
  setAvailability,
  lockByIds,
  markRentedOut,
  markReturnedUnits,
  markUnderMaintenance,
  revertFromMaintenance,
};
