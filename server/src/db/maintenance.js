// Executor-first (ADR-0005): pool for reads and the single-statement
// guarded PATCH-to-'In Progress' update; a transaction connection for the
// two multi-statement writes — POST's insert+flip and PATCH-to-'Completed's
// log update + availability revert — both live in maintenance.service.js.

const LIST_COLUMNS = `
  m.maintenance_id, m.inventory_id, i.serial_number, i.model, i.brand,
  m.maintenance_type, m.status, m.description, m.cost, m.performed_by,
  m.started_at, m.completed_at, m.created_at
`;

const LIST_JOIN = `
  FROM Maintenance_Logs m
  JOIN Inventory i ON i.inventory_id = m.inventory_id
`;

/**
 * Log rows, joined to Inventory for unit display. `status` and
 * `inventoryId` are independent, AND-combined, optional filters. Open logs
 * first, then newest — a work-queue ordering, matching the deposits/
 * penalties queues' "unresolved work first" convention.
 */
// Shared WHERE builder — listLogs() and count() must never drift.
function buildFilter({ status, inventoryId } = {}) {
  const conditions = [];
  const params = [];

  if (status) {
    conditions.push('m.status = ?');
    params.push(status);
  }
  if (inventoryId) {
    conditions.push('m.inventory_id = ?');
    params.push(inventoryId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { where, params };
}

/**
 * `{ limit, offset }` is optional — omitted returns every matching row
 * unchanged; when provided, `LIMIT ? OFFSET ?` is appended (Workstream C
 * pagination).
 */
export async function listLogs(executor, { status, inventoryId } = {}, { limit, offset } = {}) {
  const { where, params } = buildFilter({ status, inventoryId });
  const allParams = [...params];

  let sql = `SELECT ${LIST_COLUMNS} ${LIST_JOIN} ${where}
     ORDER BY (m.status = 'Completed'), m.created_at DESC, m.maintenance_id DESC`;
  if (limit !== undefined) {
    sql += ' LIMIT ? OFFSET ?';
    allParams.push(limit, offset);
  }

  const [rows] = await executor.query(sql, allParams);
  return rows;
}

/** Total matching-row count for the same filter `listLogs` uses — same WHERE, built once. */
export async function count(executor, { status, inventoryId } = {}) {
  const { where, params } = buildFilter({ status, inventoryId });
  const [rows] = await executor.query(`SELECT COUNT(*) AS total ${LIST_JOIN} ${where}`, params);
  return rows[0].total;
}

/**
 * Full log row + unit info + (if damage-spawned) its assessment summary via
 * a LEFT JOIN — NULL assessment fields when the log wasn't damage-spawned.
 * Returns undefined when no such log exists.
 */
export async function getLogById(executor, id) {
  const [rows] = await executor.query(
    `SELECT ${LIST_COLUMNS}, m.assessment_id,
            da.severity AS assessment_severity,
            da.description AS assessment_description,
            da.charge_to_customer AS assessment_charge_to_customer
       ${LIST_JOIN}
       LEFT JOIN Damage_Assessments da ON da.assessment_id = m.assessment_id
      WHERE m.maintenance_id = ?`,
    [id]
  );
  return rows[0];
}

/**
 * Inserts a new log. `assessment_id` is NULL for a standalone log (every
 * F11 caller) or the spawning assessment's id for a damage-spawned one
 * (damage.service.js's transaction). Timestamps: `started_at = NOW()` only
 * when created directly as 'In Progress' (ADR-0006 — SQL NOW(), never JS
 * dates); NULL for a 'Scheduled' log. Returns insertId.
 */
export async function insertLog(
  executor,
  { inventoryId, maintenanceType, status, description, cost, performedBy, assessmentId = null }
) {
  const [result] = await executor.query(
    `INSERT INTO Maintenance_Logs
       (inventory_id, assessment_id, maintenance_type, status, description, cost, performed_by, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'In Progress' THEN NOW() ELSE NULL END)`,
    [inventoryId, assessmentId, maintenanceType, status, description, cost, performedBy, status]
  );
  return result.insertId;
}

/**
 * Guarded single-statement UPDATE: 'Scheduled' -> 'In Progress' only — no
 * transaction needed for one statement. `cost`, when supplied, is written in
 * the same statement (COALESCE leaves it untouched when null). `started_at`
 * backfills via COALESCE. Returns affectedRows (0 = missing or an illegal
 * transition — the caller disambiguates with a re-read).
 */
export async function markInProgress(executor, id, cost) {
  const [result] = await executor.query(
    `UPDATE Maintenance_Logs
        SET status = 'In Progress', started_at = COALESCE(started_at, NOW()), cost = COALESCE(?, cost)
      WHERE maintenance_id = ? AND status = 'Scheduled'`,
    [cost, id]
  );
  return result.affectedRows;
}

/**
 * Guarded log-only UPDATE — step 1 of the Completed transition (the caller
 * runs the availability revert after this, in the same transaction). Either
 * 'Scheduled' or 'In Progress' may move to 'Completed' (skipping
 * 'In Progress' is allowed for quick jobs). `completed_at = NOW()`,
 * `started_at` backfilled (a completed job must have started). Returns
 * affectedRows (0 = missing or an illegal transition).
 */
export async function markCompleted(executor, id, cost) {
  const [result] = await executor.query(
    `UPDATE Maintenance_Logs
        SET status = 'Completed', completed_at = NOW(), started_at = COALESCE(started_at, NOW()),
            cost = COALESCE(?, cost)
      WHERE maintenance_id = ? AND status IN ('Scheduled', 'In Progress')`,
    [cost, id]
  );
  return result.affectedRows;
}

/**
 * Per-status counts + cost sums for the summary/overview view. GROUP BY on
 * the same table buildFilter targets: count()'s Inventory inner join rides
 * a NOT-NULL FK, so it can't change cardinality — each status's `count`
 * here equals count(executor, { status }) exactly, which is the total the
 * filtered table shows. `cost` is a plain NOT NULL DECIMAL column (unlike
 * penalties' generated `penalty_amount`), but COALESCE the SUM anyway: an
 * all-NULL-cost group would SUM to NULL in general SQL, and this guards the
 * aggregate the same way even though `cost` can't itself be NULL here.
 * Absent statuses are zero-filled by the service (enum order, ADR-0004).
 */
export async function summaryByStatus(executor) {
  const [rows] = await executor.query(
    `SELECT m.status, COUNT(*) AS count, COALESCE(SUM(m.cost), 0.00) AS cost_total
       FROM Maintenance_Logs m
      GROUP BY m.status`
  );
  return rows;
}

export default { listLogs, count, getLogById, insertLog, markInProgress, markCompleted, summaryByStatus };
