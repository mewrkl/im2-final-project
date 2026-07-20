// Executor-first (ADR-0005): the pool for reads, a transaction connection for
// every write. Both writes are multi-statement and both live in
// maintenance.service.js — POST's insert + availability flip, and every stage
// change's lock + update + (on a terminal stage) availability revert.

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

  // ORDER BY m.status rides the ENUM's declared order (schema.sql spells out
  // why that order is load-bearing): open stages are declared before the two
  // terminal ones, so open work floats to the top without naming a single
  // status here, and it keeps doing so as the pipeline grows. Open rows then
  // sort by how far along they are, then newest first within a stage.
  let sql = `SELECT ${LIST_COLUMNS} ${LIST_JOIN} ${where}
     ORDER BY m.status, m.created_at DESC, m.maintenance_id DESC`;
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
 * Locks one log row for the duration of the caller's transaction. Every stage
 * change reads through this first, so the legality check in
 * maintenance.service.advanceStage() runs against a row no concurrent request
 * can move underneath it — and a missing row is distinguished from an illegal
 * move by the read itself, rather than by re-reading after a guarded UPDATE
 * reported 0 (two non-atomic statements, which is what this replaces).
 * Returns undefined when no such log exists.
 */
export async function lockLogById(executor, id) {
  const [rows] = await executor.query(
    'SELECT maintenance_id, inventory_id, status FROM Maintenance_Logs WHERE maintenance_id = ? FOR UPDATE',
    [id]
  );
  return rows[0];
}

/**
 * Moves a log to `toStage`. One statement for every transition in the
 * pipeline — the stage-specific timestamp work is conditional SQL rather than
 * a function per stage, so adding a stage needs no new query.
 *
 * Timestamps (ADR-0006 — SQL NOW(), never JS dates):
 *   started_at    backfilled on the first move off 'Scheduled', and left
 *                 alone afterwards; a job that skipped straight to a late
 *                 stage still gets a start time, since it demonstrably ran.
 *   completed_at  set only by 'Completed'. A cancelled job never gets one —
 *                 it did not complete, and the tracker reads the absence.
 *
 * `actualCost` is assigned outright rather than COALESCEd: completing is the
 * moment the bill is known, the service requires it there, and
 * chk_maint_actual_on_complete requires it in the column. It stays NULL for
 * every other target, so the estimate is never overwritten by a stage move.
 *
 * The `status <> toStage` guard is belt-and-braces: the caller has already
 * validated the move against the locked row, and this keeps the statement
 * correct even if some future caller forgets to. Returns affectedRows.
 */
export async function updateStage(executor, id, toStage, actualCost = null) {
  const [result] = await executor.query(
    `UPDATE Maintenance_Logs
        SET status = ?,
            started_at   = CASE WHEN ? = 'Scheduled' THEN started_at
                                ELSE COALESCE(started_at, NOW()) END,
            completed_at = CASE WHEN ? = 'Completed' THEN NOW() ELSE completed_at END,
            actual_cost  = CASE WHEN ? = 'Completed' THEN ? ELSE actual_cost END
      WHERE maintenance_id = ? AND status <> ?`,
    [toStage, toStage, toStage, toStage, actualCost, id, toStage]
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

/**
 * Overwrites a log's estimate in place. No timestamp or status side effects —
 * revising the forecast is not a stage move (ADR-0026 amendment). `estimatedCost`
 * is nullable: null clears it back to "not yet quoted". Returns affectedRows.
 */
export async function updateEstimatedCost(executor, id, estimatedCost) {
  const [result] = await executor.query(
    'UPDATE Maintenance_Logs SET estimated_cost = ? WHERE maintenance_id = ?',
    [estimatedCost, id]
  );
  return result.affectedRows;
}

export default {
  listLogs,
  count,
  getLogById,
  lockLogById,
  insertLog,
  updateStage,
  summaryByStatus,
  updateEstimatedCost,
};
