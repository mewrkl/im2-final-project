import pool from '../db/pool.js';
import * as rentalsDb from '../db/rentals.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { enumOf, positiveInt } from '../shared/validate.js';

// Read-only module — every read below runs on the pool. markOverdue is
// always called immediately before the SELECT of every consumer that
// displays rental status (ADR-0009 — including the customer/unit history
// reads in the customers and inventory services). No transactions here.

/**
 * `status`/`customer` arrive from the controller as raw (possibly
 * undefined) query-string values; validated here.
 */
export async function list({ status, customer } = {}) {
  const validatedStatus = status !== undefined ? enumOf(status, ENUMS.rentalStatus, 'status') : undefined;
  const customerId = customer !== undefined ? positiveInt(customer, 'customer') : undefined;

  await rentalsDb.markOverdue(pool);
  return rentalsDb.list(pool, { status: validatedStatus, customerId });
}

export async function overdue() {
  await rentalsDb.markOverdue(pool);
  return rentalsDb.listOverdue(pool);
}

export async function getById(id) {
  await rentalsDb.markOverdue(pool);

  const header = await rentalsDb.getById(pool, id);
  if (!header) {
    throw new AppError(404, 'Rental not found');
  }

  const items = await rentalsDb.listItems(pool, id);
  const deposit = await rentalsDb.getDeposit(pool, id);
  const penalty = await rentalsDb.getPenalty(pool, id);

  return { ...header, items, deposit: deposit ?? null, penalty: penalty ?? null };
}

// listForCustomer/listForInventory are NOT re-exported here — the live paths
// (customers.service.listRentals, inventory.service.history) call
// db/rentals.js's listForCustomer/listForInventory directly (see those
// files), since each already owns its own 404 guard before the flip + read.

export default { list, overdue, getById };
