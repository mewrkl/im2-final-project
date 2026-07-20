import pool from '../db/pool.js';
import * as damageDb from '../db/damage.js';
import * as depositsDb from '../db/deposits.js';
import * as maintenanceDb from '../db/maintenance.js';
import * as maintenanceEventsDb from '../db/maintenanceEvents.js';
import * as inventoryDb from '../db/inventory.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { positiveInt, boolean, requiredString, MONEY_MAX } from '../shared/validate.js';
import { computeDamageCharge } from '../shared/damageTiers.js';
import { isOpen } from '../shared/maintenanceStages.js';

const MAX_DESCRIPTION_LENGTH = 500;

// Same eligibility table as F11's POST (maintenance.service.create) — a
// spawned log reuses that transaction's rules verbatim, so the two 409s
// read identically to staff regardless of which endpoint they came from.

function severityEnum(value) {
  if (!ENUMS.damageSeverity.includes(value)) {
    throw new AppError(422, `severity must be one of: ${ENUMS.damageSeverity.join(', ')}`);
  }
  return value;
}

function requiredDescription(value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError(422, 'description is required');
  }
  const trimmed = value.trim();
  if (trimmed.length > MAX_DESCRIPTION_LENGTH) {
    throw new AppError(422, `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`);
  }
  return trimmed;
}

/**
 * Optional, defaults to 0.00; a present-but-invalid, negative, or
 * over-MONEY_MAX value is a business-rule 422, not the shape-check 400
 * shared/validate.js's money() throws — MONEY_MAX itself is still the one
 * shared boundary (the largest value a DECIMAL(10,2) column can hold).
 */
function nonNegativeMoney(value, field) {
  if (value === undefined || value === null || value === '') {
    return 0;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new AppError(422, `${field} must be a non-negative decimal number`);
  }
  if (n > MONEY_MAX) {
    throw new AppError(422, `${field} must be at most ${MONEY_MAX}`);
  }
  return n;
}

/**
 * GET's `?rental_item=` filter — junk is a 422 (a query-filter validation
 * failure), not the 400 shape check used for path/body ids. A repeated
 * query param (`?rental_item=a&rental_item=b`) arrives as an array, not a
 * string — rejected here rather than silently falling through to "list
 * all" (Number(['6']) would otherwise coerce a single-element array).
 */
/** True when a field was actually supplied (mirrors the inline checks already used for spawnMaintenance/resolution-style flags). */
function hasField(value) {
  return value !== undefined && value !== null && value !== '';
}

function optionalRentalItemFilter(value) {
  if (value === undefined) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError(422, 'rental_item must be a single positive integer');
  }
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) {
    throw new AppError(422, 'rental_item must be a positive integer');
  }
  return n;
}

export async function list({ rentalItem } = {}) {
  const id = optionalRentalItemFilter(rentalItem);
  return damageDb.listByRentalItem(pool, id);
}

export async function getById(id) {
  const row = await damageDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Damage assessment not found');
  }
  return row;
}

/**
 * Create an assessment, optionally spawning a linked maintenance log of the
 * caller's chosen type (default Corrective) — one transaction
 * (structure.md §3.1). `sessionUser` is the trusted
 * req.session.user payload (never the request body) so assessed_by can't be
 * spoofed. Body validated before the transaction opens (mirrors
 * rentals.service.checkout / maintenance.service.create).
 */
export async function create(sessionUser, payload = {}) {
  const rentalItemId = positiveInt(payload.rental_item_id, 'rental_item_id');
  const severity = severityEnum(payload.severity);
  const description = requiredDescription(payload.description);
  const repairCost = nonNegativeMoney(payload.repair_cost, 'repair_cost');
  // Cheap shape validation only, up front, so a malformed value 422s
  // immediately like every other field here (mirrors repair_cost) instead of
  // waiting on a DB round trip. *Whether* either field may be supplied at all
  // (business rule, not shape) depends on the unit's DB-read replacement_cost
  // and the session's role — neither known yet here — so that decision is
  // made inside the transaction below; the values themselves are re-read
  // there once it's known which one actually applies.
  if (hasField(payload.charge_to_customer)) {
    nonNegativeMoney(payload.charge_to_customer, 'charge_to_customer');
  }
  if (hasField(payload.charge_override)) {
    nonNegativeMoney(payload.charge_override, 'charge_override');
  }

  let spawnMaintenance = false;
  if (payload.spawnMaintenance !== undefined && payload.spawnMaintenance !== null && payload.spawnMaintenance !== '') {
    spawnMaintenance = boolean(payload.spawnMaintenance, 'spawnMaintenance');
  }

  // Defaults to Corrective when omitted, which keeps every existing caller
  // (and the old request shape) working unchanged. Validated with this
  // module's local 422 style rather than the shared enumOf's 400: a real
  // maintenance type refused for a business reason is not a malformed body.
  let maintenanceType = 'Corrective';
  if (hasField(payload.maintenance_type)) {
    if (!ENUMS.maintenanceType.includes(payload.maintenance_type)) {
      throw new AppError(422, `maintenance_type must be one of: ${ENUMS.maintenanceType.join(', ')}`);
    }
    maintenanceType = payload.maintenance_type;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Lock order: Rental_Items -> Inventory (same relative order as the
    // return flow's writes — no lock cycle with a concurrent return).
    const line = await damageDb.lockRentalItem(conn, rentalItemId);
    if (!line) {
      throw new AppError(404, 'Rental line not found');
    }
    if (line.returned_at === null) {
      throw new AppError(409, 'Line has not been returned yet — damage is documented at or after return');
    }
    if (line.return_condition === 'Good') {
      throw new AppError(409, 'Line was returned Good — an assessment on it would contradict the recorded condition');
    }

    // The deposit's shortfall is snapshotted when it resolves, so a charge
    // filed afterwards would never reach the refund or the balance owed — it
    // would silently make that settlement a lie. Settle last, or not at all.
    //
    // The X-lock is what makes this a real guard rather than a hopeful one: a
    // plain read let this check and a concurrent resolution pass each other,
    // and the charge inserted here landed after that resolution had already
    // computed its shortfall. Lock order is Rental_Items -> Deposits (the line
    // above, then this), matching deposits.service.js, which locks only
    // Deposits.
    const deposit = await depositsDb.lockByRentalId(conn, line.rental_id);
    if (deposit && deposit.status !== 'Held') {
      throw new AppError(
        409,
        "This rental's deposit is already settled — a charge recorded now could not be deducted from it"
      );
    }

    // A unit that never came back cannot be anything but a total loss; any
    // lesser severity would contradict the condition the return recorded. The
    // converse is deliberately allowed: an item can come back Damaged and still
    // be beyond repair.
    if (line.return_condition === 'Lost' && severity !== 'Total Loss') {
      throw new AppError(422, "Line was returned Lost — its severity must be 'Total Loss'");
    }

    const duplicate = await damageDb.findByRentalItem(conn, rentalItemId);
    if (duplicate) {
      throw new AppError(409, 'This line already has a damage assessment');
    }

    // The charge is computed from this unit's replacement_cost, so
    // it is locked on every assessment now, not only the spawn/Total-Loss
    // paths that mutate its availability — same row, same position in the
    // lock order (Rental_Items -> Deposits -> Inventory), just read
    // unconditionally.
    const [unit] = await inventoryDb.lockByIds(conn, [line.inventory_id]);
    if (!unit) {
      throw new AppError(404, 'Unit not found');
    }
    // Only the branches that actually move the unit (retire it, or send it to
    // maintenance) need to refuse a re-rented unit — an assessment that just
    // records a charge does not touch availability, so it is unaffected by a
    // concurrent re-rental. Guard left exactly where it was.
    if ((spawnMaintenance || severity === 'Total Loss') && unit.availability === 'Rented Out') {
      throw new AppError(409, 'Unit is Rented Out — it was re-rented before this damage was recorded');
    }

    // Charge to the customer: a percentage of replacement_cost (ADR-0019),
    // never a client-sent amount on a priced unit.
    //   - Priced unit (replacement_cost > 0): charge_to_customer is computed
    //     here and must NOT be supplied by the caller. An Administrator may
    //     supply charge_override to replace the computed figure; Staff may not.
    //   - Unpriced unit (replacement_cost = 0): nothing to compute from, so a
    //     manual charge_to_customer is required from anyone.
    const replacementCost = Number(unit.replacement_cost);
    const priced = replacementCost > 0;
    let chargeToCustomer;
    if (priced) {
      if (hasField(payload.charge_to_customer)) {
        throw new AppError(
          422,
          'charge_to_customer must not be supplied for a priced unit — the charge is computed automatically from replacement cost; an administrator may supply charge_override to change it'
        );
      }
      const computed = computeDamageCharge(replacementCost, severity);
      if (hasField(payload.charge_override)) {
        if (sessionUser.role !== 'Administrator') {
          throw new AppError(400, 'charge_override may only be supplied by an administrator');
        }
        chargeToCustomer = nonNegativeMoney(payload.charge_override, 'charge_override');
      } else {
        chargeToCustomer = computed;
      }
    } else {
      if (hasField(payload.charge_override)) {
        throw new AppError(
          422,
          'charge_override is not applicable to an unpriced unit (replacement_cost is 0.00) — supply charge_to_customer instead'
        );
      }
      if (!hasField(payload.charge_to_customer)) {
        throw new AppError(
          422,
          'charge_to_customer is required — this unit has no replacement_cost on file, so the charge cannot be computed automatically'
        );
      }
      chargeToCustomer = nonNegativeMoney(payload.charge_to_customer, 'charge_to_customer');
    }

    if (spawnMaintenance) {
      // Checked before the Retired branch: on a Lost line the unit is already
      // Retired, and "cannot be sent to maintenance" would explain the symptom
      // rather than the reason.
      if (severity === 'Total Loss') {
        throw new AppError(409, 'A Total Loss unit is written off, not repaired — it cannot be sent to maintenance');
      }
      if (unit.availability === 'Retired') {
        throw new AppError(409, 'Unit is Retired — it cannot be sent to maintenance');
      }
    }

    const assessmentId = await damageDb.insertAssessment(conn, {
      rentalItemId,
      assessedBy: sessionUser.staff_id,
      severity,
      description,
      repairCost,
      chargeToCustomer,
    });

    // A Total Loss is the end of the unit's working life, so it leaves the
    // rentable pool here. Lost lines arrive already Retired (the return flow
    // did it) — this catches the other road to a write-off: an item that came
    // back Damaged but beyond repair, which until now went straight back to
    // Available. A unit sitting 'Under Maintenance' retires too; the guard in
    // revertFromMaintenance means completing its open log can never resurrect it.
    if (severity === 'Total Loss' && unit.availability !== 'Retired') {
      await inventoryDb.setAvailability(conn, line.inventory_id, 'Retired');
    }

    if (spawnMaintenance) {
      // Most spawned-log fields are still derived rather than client-supplied
      // (decision 5): Scheduled / the assessment's own description. The TYPE is
      // the exception — it is a judgement about what the unit needs, not a fact
      // the assessment already carries, and hardcoding 'Corrective' filed every
      // knocked-over unit as a repair even when it only needed a clean or a
      // recalibration. Reuses F11's insertLog + markUnderMaintenance so there
      // is one availability-flip implementation in the codebase.
      //
      // The spawned log opens with NO estimate ("awaiting quote", not 0): the
      // repair cost is no longer collected when filing damage — you rarely know
      // it before anyone has opened the unit — so the estimate is left for the
      // Maintenance page to set later (or never). The bill is what the job
      // actually costs, recorded when the log completes.
      const maintenanceId = await maintenanceDb.insertLog(conn, {
        inventoryId: line.inventory_id,
        maintenanceType,
        status: 'Scheduled',
        description,
        estimatedCost: null,
        performedBy: null,
        assessmentId,
      });
      // A spawned log gets the same creation event as one opened by hand, so
      // its history starts where the job did rather than at whatever moved it
      // first. Attributed to the assessor — they are who put it there.
      await maintenanceEventsDb.insertEvent(conn, {
        maintenanceId,
        fromStage: null,
        toStage: 'Scheduled',
        note: description,
        recordedBy: sessionUser.staff_id,
      });
      await inventoryDb.markUnderMaintenance(conn, line.inventory_id);
    }

    const row = await damageDb.getById(conn, assessmentId);
    await conn.commit();
    return row;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Void an assessment (ADR-0031) — the one reversal in the settlement chain.
 *
 * The chain is otherwise append-only on purpose (ADR-0007/0016/0017/0018),
 * and this does not reopen it. It opens a single window that closes on its
 * own: an assessment may be superseded only while the deposit it would have
 * been deducted from is still `Held`. Past that point the shortfall is
 * frozen and a void would silently falsify a settled record — the same
 * reason create() refuses a late charge.
 *
 * Order: 404 -> validate reason (400/422) -> lock -> three 409 gates ->
 * guarded UPDATE -> 0 rows means someone voided it first (409).
 *
 * Lock order is Rental_Items -> Deposits, a strict prefix of create()'s
 * Rental_Items -> Deposits -> Inventory, so the two can never deadlock
 * against each other (ADR-0015). No Inventory lock is needed because
 * availability is never touched here — see the Total Loss gate below.
 */
export async function voidAssessment(sessionUser, id, payload = {}) {
  const assessmentId = positiveInt(id, 'id');

  // Trimmed before the emptiness test — whitespace-only is missing, not
  // malformed, so it gets the same 422 rather than requiredString's 400.
  if (typeof payload.void_reason !== 'string' || payload.void_reason.trim() === '') {
    throw new AppError(422, 'void_reason is required to void an assessment — record why it was withdrawn');
  }
  const voidReason = requiredString(payload.void_reason, 'void_reason', MAX_DESCRIPTION_LENGTH);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await damageDb.lockAssessment(conn, assessmentId);
    if (!existing) {
      throw new AppError(404, 'Damage assessment not found');
    }
    if (existing.status !== 'Active') {
      throw new AppError(409, 'This assessment has already been voided');
    }

    // Same window, same reasoning, same wording as create()'s gate.
    const deposit = await depositsDb.lockByRentalId(conn, existing.rental_id);
    if (deposit && deposit.status !== 'Held') {
      throw new AppError(
        409,
        "This rental's deposit is already settled — voiding now would contradict a shortfall that is already recorded"
      );
    }

    // A Total Loss retired the unit, and retirement is deliberately one-way
    // (manualAvailabilityTargets excludes it, and inventory.service refuses a
    // Retired source). Voiding without un-retiring would leave a permanently
    // dead unit with nothing on file explaining why, which is worse than the
    // mis-filed assessment. Refusing keeps this feature honest about its
    // scope: it corrects what a unit COST, not whether it still exists.
    if (existing.severity === 'Total Loss') {
      throw new AppError(
        409,
        'A total-loss assessment cannot be voided — it retired the unit, and retirement is not reversible'
      );
    }

    // A spawned log has its own history and its own cancellation path, which
    // already demands a reason and writes a Maintenance_Events row. Cancelling
    // it from here would either duplicate that machinery or skip it. Make the
    // ordering explicit instead: close the job, then withdraw the assessment.
    if (existing.maintenance_id && isOpen(existing.maintenance_status)) {
      throw new AppError(
        409,
        `Cancel maintenance log #${existing.maintenance_id} first — it was opened by this assessment and is still in progress`
      );
    }

    const affectedRows = await damageDb.voidAssessment(conn, assessmentId, {
      voidedBy: sessionUser.staff_id,
      voidReason,
    });
    if (affectedRows === 0) {
      throw new AppError(409, 'This assessment has already been voided');
    }

    const row = await damageDb.getById(conn, assessmentId);
    await conn.commit();
    return row;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export default { list, getById, create, voidAssessment };
