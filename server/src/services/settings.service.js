import pool from '../db/pool.js';
import * as settingsDb from '../db/settings.js';
import { AppError } from '../shared/AppError.js';

// Single-statement writes only — no transactions needed here (ADR-0005).

export async function get() {
  const row = await settingsDb.get(pool);
  if (!row) {
    throw new AppError(404, 'Settings not initialized');
  }
  return row;
}

/**
 * Updates the daily penalty rate and shop identity fields on the singleton
 * row (by its own `setting_id`) and returns the fresh row. Rate semantics
 * (owner-visible note, ADR-0007): changing the rate affects only *future*
 * returns — each Late_Penalties row froze the rate it was charged at when
 * it was created; this function does nothing special to protect that, the
 * snapshot already lives in the penalties module's design.
 */
export async function update(data) {
  const row = await settingsDb.get(pool);
  if (!row) {
    throw new AppError(404, 'Settings not initialized');
  }

  await settingsDb.update(pool, row.setting_id, data);
  return settingsDb.get(pool);
}

export default { get, update };
