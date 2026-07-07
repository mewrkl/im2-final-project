// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Inventory writes here are single-statement, so services
// below pass `pool` directly — no transaction needed here.

const EXPOSED_COLUMNS = `
  i.inventory_id, i.category_id, c.name AS category_name, i.serial_number,
  i.model, i.brand, i.daily_rate, i.deposit_amount, i.availability,
  i.condition_notes, i.acquired_date, i.created_at, i.updated_at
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

/**
 * Lists units, always joined to Equipment_Categories for `category_name`.
 * Filters AND-combine and are each optional:
 *  - `availability` — exact match (idx_inventory_availability)
 *  - `categoryId` — exact match (FK index)
 *  - `search` — prefix LIKE (`term%`) on serial_number OR model OR brand
 * ORDER BY category_name, model, serial_number.
 */
export async function list(executor, { availability, categoryId, search } = {}) {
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

  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} ${BASE_JOIN} ${where}
     ORDER BY category_name, i.model, i.serial_number`,
    params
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
       (category_id, serial_number, model, brand, daily_rate, deposit_amount,
        condition_notes, acquired_date)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.category_id,
      data.serial_number,
      data.model,
      data.brand,
      data.daily_rate,
      data.deposit_amount,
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
            daily_rate = ?, deposit_amount = ?, condition_notes = ?, acquired_date = ?
      WHERE inventory_id = ?`,
    [
      data.category_id,
      data.serial_number,
      data.model,
      data.brand,
      data.daily_rate,
      data.deposit_amount,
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
    `SELECT inventory_id, serial_number, daily_rate, deposit_amount, availability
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

export default { list, getById, findBySerial, create, update, setAvailability, lockByIds, markRentedOut };
