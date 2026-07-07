// Executor-first (ADR-0005): pool for reads, connection for anything in a
// transaction. Settings writes are single-statement, so the service passes
// `pool` directly — no transaction needed here.

/**
 * Reads the singleton config row — "lowest setting_id wins" is the
 * singleton-by-convention rule (schema comment), so a stray extra row would
 * never break the read. Returns the row or undefined (only on a mis-set-up
 * DB — seed.sql is a required setup step).
 */
export async function get(executor) {
  const [rows] = await executor.query(
    'SELECT setting_id, daily_penalty_rate, updated_at FROM Settings ORDER BY setting_id LIMIT 1'
  );
  return rows[0];
}

/** Updates the daily penalty rate on the row identified by `settingId`. Returns affectedRows. */
export async function update(executor, settingId, dailyPenaltyRate) {
  const [result] = await executor.query(
    'UPDATE Settings SET daily_penalty_rate = ? WHERE setting_id = ?',
    [dailyPenaltyRate, settingId]
  );
  return result.affectedRows;
}

export default { get, update };
