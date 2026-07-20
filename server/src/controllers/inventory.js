import * as inventoryService from '../services/inventory.service.js';
import { string, positiveInt, money, enumOf, dateString } from '../shared/validate.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';

/** Trims a string; '' -> null. Non-string non-empty values are rejected by the length check below. */
function trimmedOrNull(value, field, maxLength) {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    throw new AppError(400, `${field} must be a string`);
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return trimmed;
}

function requiredString(value, field, maxLength) {
  const v = string(value, field).trim();
  if (v.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return v;
}

/**
 * Picked-fields validation shared by POST and PUT — `availability` is never
 * read from the body here even if present — availability changes only
 * through its dedicated PATCH endpoint.
 */
function validateFields(body) {
  const category_id = positiveInt(body.category_id, 'category_id');
  const serial_number = requiredString(body.serial_number, 'serial_number', 100);
  const model = requiredString(body.model, 'model', 150);
  const brand = trimmedOrNull(body.brand, 'brand', 100);
  const daily_rate = money(body.daily_rate, 'daily_rate');
  // ADR-0013: the deposit is derived, not stored — no `deposit_amount` is read
  // from the body. A stray one (an old client, a stale form) is silently
  // ignored, since this validator only picks the fields it names.
  const condition_notes = trimmedOrNull(body.condition_notes, 'condition_notes', 255);

  // Optional, mirroring the column's DEFAULT 0.00: a unit whose replacement
  // cost the shop has not priced yet is still a valid unit, and 0 reads as "no
  // anchor recorded" — staff then type the Lost charge themselves, exactly as
  // before this column existed. Like every other field here, PUT replaces it
  // wholesale, so an omitted value resets it.
  let replacement_cost = 0;
  if (body.replacement_cost !== undefined && body.replacement_cost !== null && body.replacement_cost !== '') {
    replacement_cost = money(body.replacement_cost, 'replacement_cost');
  }

  let acquired_date = null;
  if (body.acquired_date !== undefined && body.acquired_date !== null && body.acquired_date !== '') {
    acquired_date = dateString(body.acquired_date, 'acquired_date');
  }

  return {
    category_id,
    serial_number,
    model,
    brand,
    daily_rate,
    replacement_cost,
    condition_notes,
    acquired_date,
  };
}

export async function list(req, res) {
  const availability =
    typeof req.query.availability === 'string' && req.query.availability !== ''
      ? enumOf(req.query.availability, ENUMS.availability, 'availability')
      : undefined;
  const categoryId =
    typeof req.query.category === 'string' && req.query.category !== ''
      ? positiveInt(req.query.category, 'category')
      : undefined;
  const search = typeof req.query.search === 'string' && req.query.search.trim() !== '' ? req.query.search.trim() : undefined;

  const result = await inventoryService.list({
    availability,
    categoryId,
    search,
    page: req.query.page,
    pageSize: req.query.pageSize,
  });
  res.status(200).json(result);
}

export async function summary(req, res) {
  const result = await inventoryService.summary();
  res.status(200).json(result);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await inventoryService.getById(id);
  res.status(200).json(row);
}

export async function getBySerial(req, res) {
  const serial = requiredString(req.params.serial, 'serial', 100);
  const row = await inventoryService.getBySerial(serial);
  res.status(200).json(row);
}

export async function create(req, res) {
  const data = validateFields(req.body);
  const row = await inventoryService.create(data);
  res.status(201).json(row);
}

export async function update(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const data = validateFields(req.body);
  const row = await inventoryService.update(id, data);
  res.status(200).json(row);
}

export async function setAvailability(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const availability = enumOf(req.body.availability, ENUMS.availability, 'availability');
  const row = await inventoryService.setAvailability(id, availability);
  res.status(200).json(row);
}

export async function history(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const rows = await inventoryService.history(id);
  res.status(200).json(rows);
}

export default { list, summary, getById, getBySerial, create, update, setAvailability, history };
