// Executor-first (ADR-0005): pool for reads; a transaction connection for
// the line lock, the duplicate check under it, and the insert (all inside
// the POST transaction in services/damage.service.js).

const DETAIL_COLUMNS = `
  da.assessment_id, da.rental_item_id, ri.rental_id, ri.return_condition,
  da.assessed_by, s.full_name AS assessed_by_name, s.username AS assessed_by_username,
  da.severity, da.description, da.repair_cost, da.charge_to_customer, da.assessed_at,
  i.inventory_id, i.serial_number, i.brand, i.model,
  CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
  ml.maintenance_id, ml.status AS maintenance_status
`;

const DETAIL_JOIN = `
  FROM Damage_Assessments da
  JOIN Rental_Items ri ON ri.rental_item_id = da.rental_item_id
  JOIN Rentals r ON r.rental_id = ri.rental_id
  JOIN Customers c ON c.customer_id = r.customer_id
  JOIN Inventory i ON i.inventory_id = ri.inventory_id
  JOIN Staff_Users s ON s.staff_id = da.assessed_by
  LEFT JOIN Maintenance_Logs ml ON ml.assessment_id = da.assessment_id
`;

/** Full assessment row (line/rental/customer/unit/assessor + spawned-log summary). Undefined if no such row. */
export async function getById(executor, id) {
  const [rows] = await executor.query(`SELECT ${DETAIL_COLUMNS} ${DETAIL_JOIN} WHERE da.assessment_id = ?`, [id]);
  return rows[0];
}

/** Assessments for one line, or every assessment (newest-first) when `rentalItemId` is null. */
export async function listByRentalItem(executor, rentalItemId) {
  const where = rentalItemId ? 'WHERE da.rental_item_id = ?' : '';
  const params = rentalItemId ? [rentalItemId] : [];
  const [rows] = await executor.query(
    `SELECT ${DETAIL_COLUMNS} ${DETAIL_JOIN} ${where}
     ORDER BY da.assessed_at DESC, da.assessment_id DESC`,
    params
  );
  return rows;
}

/**
 * Duplicate check (POST step 3) — run under the line's FOR UPDATE lock, so
 * check-then-insert is race-free (one assessment per line). Returns
 * { assessment_id } or undefined.
 */
export async function findByRentalItem(executor, rentalItemId) {
  const [rows] = await executor.query('SELECT assessment_id FROM Damage_Assessments WHERE rental_item_id = ?', [
    rentalItemId,
  ]);
  return rows[0];
}

/**
 * Locks the line (POST step 1) — only the columns the eligibility checks
 * need. Single-table on purpose: a JOIN here would drag the joined rows into
 * the same X-lock. Returns undefined when no such line exists.
 */
export async function lockRentalItem(executor, rentalItemId) {
  const [rows] = await executor.query(
    `SELECT rental_item_id, rental_id, returned_at, return_condition, inventory_id
       FROM Rental_Items
      WHERE rental_item_id = ?
      FOR UPDATE`,
    [rentalItemId]
  );
  return rows[0];
}

/**
 * Damaged or Lost lines on a rental that carry no assessment. Either
 * condition puts a real cost on the customer that only an assessment can
 * record — a Lost unit leaves the shop's hands for good, and a Damaged unit
 * still needs its repair/charge priced. The gate has to cover both: once a
 * deposit leaves 'Held', damage.service.js's create() refuses any further
 * assessment on its rental (the shortfall snapshot at resolution would
 * otherwise be lying), so an unassessed Damaged line left unresolved here
 * becomes permanently unrecordable the moment the deposit settles — the same
 * data-loss trap the Lost-only version of this gate existed to close, left
 * open on the Damaged branch. Deposits cannot be resolved until every such
 * line says what it cost (services/deposits.service.js). Returns [] when the
 * rental is clean.
 */
export async function listUnassessedChargeableLines(executor, rentalId) {
  const [rows] = await executor.query(
    `SELECT ri.rental_item_id, i.serial_number, ri.return_condition
       FROM Rental_Items ri
       JOIN Inventory i ON i.inventory_id = ri.inventory_id
       LEFT JOIN Damage_Assessments da ON da.rental_item_id = ri.rental_item_id
      WHERE ri.rental_id = ?
        AND ri.return_condition IN ('Damaged', 'Lost')
        AND da.assessment_id IS NULL
      ORDER BY ri.rental_item_id`,
    [rentalId]
  );
  return rows;
}

/** Inserts a new assessment; assessed_at defaults to CURRENT_TIMESTAMP (ADR-0006). Returns insertId. */
export async function insertAssessment(
  executor,
  { rentalItemId, assessedBy, severity, description, repairCost, chargeToCustomer }
) {
  const [result] = await executor.query(
    `INSERT INTO Damage_Assessments
       (rental_item_id, assessed_by, severity, description, repair_cost, charge_to_customer)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [rentalItemId, assessedBy, severity, description, repairCost, chargeToCustomer]
  );
  return result.insertId;
}

export default {
  getById,
  listByRentalItem,
  findByRentalItem,
  lockRentalItem,
  listUnassessedChargeableLines,
  insertAssessment,
};
