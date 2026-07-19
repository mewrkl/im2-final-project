// Executor-first (ADR-0005): pool for reads and the single-statement
// guarded PATCH-to-'In Progress' update; a transaction connection for the
// two multi-statement writes — POST's insert+flip and PATCH-to-'Completed's
// log update + availability revert — both live in maintenance.service.js.

const LIST_COLUMNS = `
  m.maintenance_id, m.inventory_id, i.serial_number, i.model, i.brand,
  m.maintenance_type, m.status, m.description, m.estimated_cost, m.actual_cost,
  m.performed_by, m.started_at, m.completed_at, m.created_at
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
 * dates); NULL for a 'Scheduled' log.
 *
 * `estimatedCost` is nullable and stays NULL when the job hasn't been quoted
 * — the common case for a log opened off the Maintenance page, since the
 * quote follows the diagnosis. `actual_cost` is never written here: a log
 * cannot be created already finished, so there is nothing to bill yet.
 * Returns insertId.
 */
export async function insertLog(
  executor,
  { inventoryId, maintenanceType, status, description, estimatedCost = null, performedBy, assessmentId = null }
) {
  const [result] = await executor.query(
    `INSERT INTO Maintenance_Logs
       (inventory_id, assessment_id, maintenance_type, status, description, estimated_cost, performed_by, started_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'In Progress' THEN NOW() ELSE NULL END)`,
    [inventoryId, assessmentId, maintenanceType, status, description, estimatedCost, performedBy, status]
  );
  return result.insertId;
}

/**
 * Guarded single-statement UPDATE: 'Scheduled' -> 'In Progress' only — no
 * transaction needed for one statement. `started_at` backfills via COALESCE.
 * Returns affectedRows (0 = missing or an illegal transition — the caller
 * disambiguates with a re-read).
 *
 * Writes no money. Starting a job is not a costing event: the estimate was
 * set when the job was quoted and the bill isn't known until it finishes, so
 * there is nothing about cost this transition could truthfully record.
 */
export async function markInProgress(executor, id) {
  const [result] = await executor.query(
    `UPDATE Maintenance_Logs
        SET status = 'In Progress', started_at = COALESCE(started_at, NOW())
      WHERE maintenance_id = ? AND status = 'Scheduled'`,
    [id]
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
 *
 * `actualCost` is assigned outright, not COALESCEd: completing is the moment
 * the bill becomes known, the service requires it, and chk_maint_actual_on_
 * complete requires the column to be non-NULL on a Completed row. The
 * estimate is left alone so the quote survives next to what was really spent.
 */
export async function markCompleted(executor, id, actualCost) {
  const [result] = await executor.query(
    `UPDATE Maintenance_Logs
        SET status = 'Completed', completed_at = NOW(), started_at = COALESCE(started_at, NOW()),
            actual_cost = ?
      WHERE maintenance_id = ? AND status IN ('Scheduled', 'In Progress')`,
    [actualCost, id]
  );
  return result.affectedRows;
}

/**
 * Per-status counts + cost sums for the summary/overview view. GROUP BY on
 * the same table buildFilter targets: count()'s Inventory inner join rides
 * a NOT-NULL FK, so it can't change cardinality — each status's `count`
 * here equals count(executor, { status }) exactly, which is the total the
 * filtered table shows.
 *
 * Both money columns are nullable now, so the COALESCE around each SUM is
 * load-bearing rather than defensive: a status whose every log is unquoted
 * (or, for actual_cost, every status but Completed) genuinely SUMs to NULL,
 * and the cards want 0.00. Absent statuses are zero-filled by the service
 * (enum order, ADR-0004).
 */
export async function summaryByStatus(executor) {
  const [rows] = await executor.query(
    `SELECT m.status,
            COUNT(*) AS count,
            COALESCE(SUM(m.estimated_cost), 0.00) AS estimated_total,
            COALESCE(SUM(m.actual_cost), 0.00)    AS actual_total
       FROM Maintenance_Logs m
      GROUP BY m.status`
  );
  return rows;
}

export default { listLogs, count, getLogById, insertLog, markInProgress, markCompleted, summaryByStatus };
