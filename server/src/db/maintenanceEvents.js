// Append-only stage history for a maintenance log (ADR-0025).
//
// Executor-first (ADR-0005). There is deliberately no update and no delete
// here: append-only is enforced by this module's surface rather than by a
// trigger, since the schema avoids triggers by design. Rows leave only with
// their parent log, via the FK's ON DELETE CASCADE.
//
// Every write is called from inside a transaction that is already open for
// the stage change itself, so an event can never be recorded for a move that
// rolled back, nor a move land without its event.

/**
 * Records one stage change. `fromStage` is NULL for a log's creation event —
 * there was no prior stage — which is what lets the tracker show when a job
 * was opened as well as how it has moved since.
 *
 * `recordedBy` must come from the session (req.session.user.staff_id), never
 * the request body: the whole value of an audit row is that its actor cannot
 * be chosen by the caller. `recorded_at` defaults in SQL (ADR-0006).
 * Returns insertId.
 */
export async function insertEvent(executor, { maintenanceId, fromStage = null, toStage, note = null, recordedBy }) {
  const [result] = await executor.query(
    `INSERT INTO Maintenance_Events (maintenance_id, from_stage, to_stage, note, recorded_by)
     VALUES (?, ?, ?, ?, ?)`,
    [maintenanceId, fromStage, toStage, note, recordedBy]
  );
  return result.insertId;
}

/**
 * One log's history, oldest first — the order the tracker reads it in, and
 * the order idx_maint_events_log stores it in. Joined to Staff_Users so the
 * timeline can say who moved the job without a second round trip; the join
 * rides a NOT NULL FK, so it can never drop a row.
 */
export async function listEvents(executor, maintenanceId) {
  const [rows] = await executor.query(
    `SELECT e.event_id, e.from_stage, e.to_stage, e.note, e.recorded_at,
            e.recorded_by, s.full_name AS recorded_by_name
       FROM Maintenance_Events e
       JOIN Staff_Users s ON s.staff_id = e.recorded_by
      WHERE e.maintenance_id = ?
      ORDER BY e.recorded_at, e.event_id`,
    [maintenanceId]
  );
  return rows;
}

export default { insertEvent, listEvents };
