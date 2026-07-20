import * as categoriesService from '../services/categories.service.js';
import { string, positiveInt, decimal, percent } from '../shared/validate.js';
import { AppError } from '../shared/AppError.js';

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

function validateFields(body) {
  const name = requiredString(body.name, 'name', 100);
  const description = trimmedOrNull(body.description, 'description', 255);

  let default_daily_rate = 0.0;
  if (body.default_daily_rate !== undefined && body.default_daily_rate !== null && body.default_daily_rate !== '') {
    default_daily_rate = decimal(body.default_daily_rate, 'default_daily_rate');
    if (default_daily_rate < 0) {
      throw new AppError(400, 'default_daily_rate must be a non-negative decimal number');
    }
  }

  // ADR-0013: optional per-category deposit rate. Blank/absent = NULL = inherit
  // the house rate in Settings — distinct from 0, which is a real "no deposit"
  // rate. Only validated (0–100) when a value is actually supplied.
  let deposit_percentage = null;
  if (body.deposit_percentage !== undefined && body.deposit_percentage !== null && body.deposit_percentage !== '') {
    deposit_percentage = percent(body.deposit_percentage, 'deposit_percentage');
  }

  return { name, description, default_daily_rate, deposit_percentage };
}

export async function list(req, res) {
  const rows = await categoriesService.list();
  res.status(200).json(rows);
}

export async function create(req, res) {
  const data = validateFields(req.body);
  const row = await categoriesService.create(data);
  res.status(201).json(row);
}

export async function update(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const data = validateFields(req.body);
  const row = await categoriesService.update(id, data);
  res.status(200).json(row);
}

export async function remove(req, res) {
  const id = positiveInt(req.params.id, 'id');
  await categoriesService.remove(id);
  res.status(204).send();
}

export default { list, create, update, remove };
