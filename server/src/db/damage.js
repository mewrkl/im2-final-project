// Executor-first (ADR-0005): pool for reads; a transaction connection for
// the line lock, the duplicate check under it, and the insert (all inside
// the POST transaction in services/damage.service.js).

const DETAIL_COLUMNS = `
  da.assessment_id, da.rental_item_id, ri.rental_id, ri.return_condition,
  da.assessed_by, s.full_name AS assessed_by_name, s.username AS assessed_by_username,
  da.severity, da.description, da.repair_cost, da.charge_to_customer, da.assessed_at,
  da.status, da.void_reason, da.voided_by, da.voided_at, v.full_name AS voided_by_name,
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
  -- LEFT: only a voided row has a voider. Joined on a PK, so cardinality is
  -- unchanged for both branches.
  LEFT JOIN Staff_Users v ON v.staff_id = da.voided_by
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
 * check-then-insert is race-free (one ACTIVE assessment per line). Returns
 * { assessment_id } or undefined.
 *
 * `status = 'Active'` is what makes voiding useful rather than merely tidy:
 * without it a line could be voided but never re-assessed, which is the whole
 * point of the correction. There is deliberately no UNIQUE index backing this
 * rule — it must admit many voided rows alongside at most one active one, and
 * MySQL has no partial indexes. The lock is the enforcement.
 */
export async function findByRentalItem(executor, rentalItemId) {
  const [rows] = await executor.query(
    "SELECT assessment_id FROM Damage_Assessments WHERE rental_item_id = ? AND status = 'Active'",
    [rentalItemId]
  );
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
       -- Voided rows do not count: the join condition, not the WHERE, or the
       -- LEFT JOIN would find the voided row and then fail the IS NULL test.
       -- A line whose only assessment was voided is genuinely unpriced again,
       -- so it must re-block deposit resolution exactly as it did before it
       -- was ever assessed (ADR-0016, ADR-0031).
       LEFT JOIN Damage_Assessments da
              ON da.rental_item_id = ri.rental_item_id
             AND da.status = 'Active'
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

/**
 * Locks one assessment (void step 1) and returns just what the void gates
 * need: its own state, the line it hangs off, and the spawned log's stage if
 * there is one. Single-table on the assessment itself would not be enough —
 * `rental_id` lives on the line — but the two joined rows are read-only here
 * and the lock is taken on `Damage_Assessments` alone via the FOR UPDATE
 * placement, so the join does not widen the X-lock beyond this row.
 */
export async function lockAssessment(executor, id) {
  const [rows] = await executor.query(
    `SELECT da.assessment_id, da.status, da.severity, da.rental_item_id,
            ri.rental_id, ri.inventory_id,
            ml.maintenance_id, ml.status AS maintenance_status
       FROM Damage_Assessments da
       JOIN Rental_Items ri ON ri.rental_item_id = da.rental_item_id
       LEFT JOIN Maintenance_Logs ml ON ml.assessment_id = da.assessment_id
      WHERE da.assessment_id = ?
      FOR UPDATE OF da`,
    [id]
  );
  return rows[0];
}

/**
 * Guarded UPDATE: supersedes an Active assessment. `WHERE status = 'Active'`
 * is the concurrency control — 0 affected rows means someone else voided it
 * first. Never touches repair_cost/charge_to_customer: the original figures
 * stay readable, which is the difference between voiding and erasing.
 */
export async function voidAssessment(executor, id, { voidedBy, voidReason }) {
  const [result] = await executor.query(
    `UPDATE Damage_Assessments
        SET status = 'Voided', voided_by = ?, voided_at = NOW(), void_reason = ?
      WHERE assessment_id = ? AND status = 'Active'`,
    [voidedBy, voidReason, id]
  );
  return result.affectedRows;
}

export default {
  getById,
  listByRentalItem,
  findByRentalItem,
  lockRentalItem,
  lockAssessment,
  listUnassessedChargeableLines,
  insertAssessment,
  voidAssessment,
};
