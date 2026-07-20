import * as rentalsService from '../services/rentals.service.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';
import { date, enumOf, money, positiveInt, referenceNo, string } from '../shared/validate.js';

const MAX_TEXT_LENGTH = 255;

/** Trims and length-caps an optional (may be absent/empty) string field; returns null when absent. */
function optionalString(value, field) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  const trimmed = string(value, field).trim();
  if (trimmed.length > MAX_TEXT_LENGTH) {
    throw new AppError(400, `${field} must be at most ${MAX_TEXT_LENGTH} characters`);
  }
  return trimmed;
}

export async function list(req, res) {
  const status = typeof req.query.status === 'string' && req.query.status !== '' ? req.query.status : undefined;
  const customer = typeof req.query.customer === 'string' && req.query.customer !== '' ? req.query.customer : undefined;
  const search = typeof req.query.search === 'string' && req.query.search.trim() !== '' ? req.query.search.trim() : undefined;
  const settlement = typeof req.query.settlement === 'string' && req.query.settlement !== '' ? req.query.settlement : undefined;
  const condition = typeof req.query.condition === 'string' && req.query.condition !== '' ? req.query.condition : undefined;

  const result = await rentalsService.list({
    status,
    customer,
    search,
    settlement,
    condition,
    page: req.query.page,
    pageSize: req.query.pageSize,
  });
  res.status(200).json(result);
}

export async function overdue(req, res) {
  const search = typeof req.query.search === 'string' && req.query.search.trim() !== '' ? req.query.search.trim() : undefined;
  const result = await rentalsService.overdue({ page: req.query.page, pageSize: req.query.pageSize, search });
  res.status(200).json(result);
}

export async function summary(req, res) {
  const result = await rentalsService.summary();
  res.status(200).json(result);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await rentalsService.getById(id);
  res.status(200).json(row);
}

/**
 * POST /api/rentals — checkout (structure.md §2). Validates the whole
 * body before calling the service; every failure throws AppError(400).
 * `items` is one array of `{ inventory_id, checkout_condition? }` objects
 * (owner decision 8.3) — no index-paired parallel arrays.
 */
export async function create(req, res) {
  const body = req.body ?? {};

  const customerId = positiveInt(body.customer_id, 'customer_id');

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new AppError(400, 'items must be a non-empty array');
  }

  const seenInventoryIds = new Set();
  const items = body.items.map((item, index) => {
    const inventoryId = positiveInt(item?.inventory_id, `items[${index}].inventory_id`);
    if (seenInventoryIds.has(inventoryId)) {
      throw new AppError(400, `Duplicate inventory_id in items: ${inventoryId}`);
    }
    seenInventoryIds.add(inventoryId);

    return {
      inventory_id: inventoryId,
      checkout_condition: optionalString(item?.checkout_condition, `items[${index}].checkout_condition`),
    };
  });

  const expectedReturnDate = date(body.expected_return_date, 'expected_return_date');
  const depositMethod = enumOf(body.deposit_method, ENUMS.depositMethod, 'deposit_method');

  const depositOverride =
    body.deposit_override !== undefined && body.deposit_override !== null
      ? money(body.deposit_override, 'deposit_override')
      : null;

  const depositReferenceNo = referenceNo(body.reference_no, depositMethod, 'reference_no');

  const notes = optionalString(body.notes, 'notes');

  const result = await rentalsService.checkout(req.session.user, {
    customer_id: customerId,
    items,
    expected_return_date: expectedReturnDate,
    deposit_method: depositMethod,
    deposit_override: depositOverride,
    reference_no: depositReferenceNo,
    notes,
  });

  res.status(201).json(result);
}

/**
 * POST /api/rentals/:id/return — F9. Validates shape only; coverage
 * (exact set-equality against the rental's lines, D6) is checked in the
 * service, inside the transaction, against the locked line set — never
 * here against a pool pre-read.
 */
export async function returnRental(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const body = req.body ?? {};

  if (!Array.isArray(body.items) || body.items.length === 0) {
    throw new AppError(400, 'items must be a non-empty array');
  }

  const seenRentalItemIds = new Set();
  const items = body.items.map((item, index) => {
    const rentalItemId = positiveInt(item?.rental_item_id, `items[${index}].rental_item_id`);
    if (seenRentalItemIds.has(rentalItemId)) {
      throw new AppError(400, `Duplicate rental_item_id in items: ${rentalItemId}`);
    }
    seenRentalItemIds.add(rentalItemId);

    return {
      rental_item_id: rentalItemId,
      return_condition: enumOf(item?.return_condition, ENUMS.returnCondition, `items[${index}].return_condition`),
    };
  });

  const result = await rentalsService.returnRental(id, items);
  res.status(200).json(result);
}

export default { list, overdue, getById, create, returnRental };
