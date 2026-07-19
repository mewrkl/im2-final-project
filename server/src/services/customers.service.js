import pool from '../db/pool.js';
import * as customersDb from '../db/customers.js';
import * as rentalsDb from '../db/rentals.js';
import { AppError } from '../shared/AppError.js';
import { hashGovId, last4 } from '../shared/govId.js';
import { parsePagination } from '../shared/pagination.js';

/** Derives { last4, hash } from a raw gov-ID number; the raw number itself is discarded by the caller. */
function deriveGovId(number) {
  return { last4: last4(number), hash: hashGovId(number) };
}

// Single-statement writes only — no transactions needed here (ADR-0005).

/**
 * Returns the paginated `{ rows, total, page, pageSize }` shape.
 * `pagination` carries the controller's raw (possibly undefined)
 * page/pageSize query values — validated here via the shared parser.
 * `isActive` (already-validated boolean, or undefined for "either") is the
 * active/inactive filter pill, AND-combined with search.
 */
export async function list(search, searchHash, pagination = {}, isActive) {
  const { page, pageSize, limit, offset } = parsePagination(pagination);
  const filters = { search, searchHash, isActive };
  const rows = await customersDb.list(pool, filters, { limit, offset });
  const total = await customersDb.count(pool, filters);
  return { rows, total, page, pageSize };
}

/**
 * Card data for the summary/overview view. `active`/`inactive` reuse the
 * very count() the filtered table uses (isActive true/false) — one source
 * of truth by construction, same as list()'s total. Sequential awaits, not
 * Promise.all — these are independent single-statement reads (ADR-0005: no
 * transaction needed), but sequential keeps this readable as a plain list
 * of "what a summary card needs" rather than a concurrency-tuned batch.
 */
export async function summary() {
  const total = await customersDb.count(pool, {});
  const active = await customersDb.count(pool, { isActive: true });
  const inactive = await customersDb.count(pool, { isActive: false });
  const new_this_month = await customersDb.countNewThisMonth(pool);
  const new_per_month = await customersDb.newPerMonth(pool);
  return { total, active, inactive, new_this_month, new_per_month };
}

export async function getById(id) {
  const row = await customersDb.getById(pool, id);
  if (!row) {
    throw new AppError(404, 'Customer not found');
  }
  return row;
}

/**
 * data: { first_name, last_name, phone, email, address, gov_id_type, gov_id_number }
 * Derives last4/hash from gov_id_number here, drops the raw number, and
 * checks for a duplicate gov-ID before inserting.
 */
export async function create(data) {
  const govId = data.gov_id_number ? deriveGovId(data.gov_id_number) : null;

  if (govId) {
    const existing = await customersDb.findByGovIdHash(pool, govId.hash);
    if (existing) {
      throw new AppError(409, 'A customer with this gov-ID already exists');
    }
  }

  try {
    const insertId = await customersDb.create(pool, {
      first_name: data.first_name,
      last_name: data.last_name,
      phone: data.phone,
      email: data.email,
      address: data.address,
      gov_id_type: govId ? data.gov_id_type : null,
      gov_id_last4: govId ? govId.last4 : null,
      gov_id_hash: govId ? govId.hash : null,
    });
    return customersDb.getById(pool, insertId);
  } catch (err) {
    // Race-safe backstop behind the pre-check above (unique index on gov_id_hash).
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A customer with this gov-ID already exists');
    }
    throw err;
  }
}

/**
 * data mirrors `create`, plus `govIdProvided` (both gov-ID fields present ->
 * atomic replace; neither present -> leave the stored gov-ID untouched).
 */
export async function update(id, data) {
  await getById(id); // 404s if missing

  const govId = data.govIdProvided ? deriveGovId(data.gov_id_number) : null;

  if (data.govIdProvided) {
    const existing = await customersDb.findByGovIdHash(pool, govId.hash);
    if (existing && existing.customer_id !== id) {
      throw new AppError(409, 'A customer with this gov-ID already exists');
    }
  }

  try {
    await customersDb.update(pool, id, {
      first_name: data.first_name,
      last_name: data.last_name,
      phone: data.phone,
      email: data.email,
      address: data.address,
      govIdProvided: data.govIdProvided,
      gov_id_type: data.govIdProvided ? data.gov_id_type : undefined,
      gov_id_last4: data.govIdProvided ? govId.last4 : undefined,
      gov_id_hash: data.govIdProvided ? govId.hash : undefined,
    });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A customer with this gov-ID already exists');
    }
    throw err;
  }

  return customersDb.getById(pool, id);
}

export async function setActive(id, isActive) {
  await getById(id); // 404s if missing
  await customersDb.setActive(pool, id, isActive);
  return customersDb.getById(pool, id);
}

export async function listRentals(id) {
  await getById(id); // 404s if missing
  await rentalsDb.markOverdue(pool); // ADR-0009: flip before every consumer that displays rental status
  return rentalsDb.listForCustomer(pool, id);
}

export default { list, summary, getById, create, update, setActive, listRentals };
