// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Categories writes are single-statement, so services below
// pass `pool` directly — no transaction needed here.

const EXPOSED_COLUMNS = `
  c.category_id, c.name, c.description, c.default_daily_rate, c.deposit_percentage, c.created_at
`;

/**
 * Lists every category ordered by name, each carrying `unit_count` — a
 * LEFT JOIN + COUNT against Inventory so categories with zero units still
 * appear (powers the delete affordance and the friendly-409 message
 * without a second round trip).
 */
export async function list(executor) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS}, COUNT(i.inventory_id) AS unit_count
       FROM Equipment_Categories c
       LEFT JOIN Inventory i ON i.category_id = c.category_id
      GROUP BY c.category_id
      ORDER BY c.name`
  );
  return rows;
}

/** Single category by id, or undefined if no such row. */
export async function getById(executor, id) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} FROM Equipment_Categories c WHERE c.category_id = ?`,
    [id]
  );
  return rows[0];
}

/** Looks up a category by exact name — pre-insert/pre-update duplicate check (`uq_category_name` is the race-safe backstop). */
export async function findByName(executor, name) {
  const [rows] = await executor.query(
    `SELECT ${EXPOSED_COLUMNS} FROM Equipment_Categories c WHERE c.name = ?`,
    [name]
  );
  return rows[0];
}

/** Inserts a new category. Returns insertId. */
export async function create(executor, data) {
  const [result] = await executor.query(
    `INSERT INTO Equipment_Categories (name, description, default_daily_rate, deposit_percentage)
     VALUES (?, ?, ?, ?)`,
    [data.name, data.description, data.default_daily_rate, data.deposit_percentage]
  );
  return result.insertId;
}

/** Updates a category's name/description/default_daily_rate. Returns affectedRows. */
export async function update(executor, id, data) {
  const [result] = await executor.query(
    `UPDATE Equipment_Categories
        SET name = ?, description = ?, default_daily_rate = ?, deposit_percentage = ?
      WHERE category_id = ?`,
    [data.name, data.description, data.default_daily_rate, data.deposit_percentage, id]
  );
  return result.affectedRows;
}

/** Deletes a category. Returns affectedRows. FK RESTRICT is the graded guarantee against orphaning units. */
export async function remove(executor, id) {
  const [result] = await executor.query('DELETE FROM Equipment_Categories WHERE category_id = ?', [id]);
  return result.affectedRows;
}

/** Counts units referencing a category — pre-delete referenced check (UX friendliness; FK RESTRICT is the real guarantee). */
export async function countUnits(executor, categoryId) {
  const [rows] = await executor.query('SELECT COUNT(*) AS n FROM Inventory WHERE category_id = ?', [categoryId]);
  return rows[0].n;
}

export default { list, getById, findByName, create, update, remove, countUnits };
