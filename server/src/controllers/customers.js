// Nothing in this module ever logs req.body or any gov-ID field.

import * as customersService from '../services/customers.service.js';
import { positiveInt, boolean, email as emailValidator, phone as phoneValidator, requiredString } from '../shared/validate.js';
import { AppError } from '../shared/AppError.js';
import { hashGovId, normalizeGovId } from '../shared/govId.js';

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

/**
 * Validates the gov-ID pair rule (both or neither) and returns
 * { gov_id_type, gov_id_number } or { gov_id_type: null, gov_id_number: null }.
 * `required` controls whether omitting both is an error (never is, in this
 * module — the pair is always optional) vs. whether we treat blank strings
 * as "absent".
 */
function parseGovIdPair(body) {
  const typeRaw = body.gov_id_type;
  const numberRaw = body.gov_id_number;

  const typeProvided = typeof typeRaw === 'string' && typeRaw.trim() !== '';
  const numberProvided = typeof numberRaw === 'string' && numberRaw.trim() !== '';

  if (!typeProvided && !numberProvided) {
    return { gov_id_type: null, gov_id_number: null, provided: false };
  }
  if (typeProvided !== numberProvided) {
    throw new AppError(400, 'gov_id_type and gov_id_number must be provided together');
  }

  const gov_id_type = requiredString(typeRaw, 'gov_id_type', 40);
  const normalized = normalizeGovId(numberRaw);
  if (normalized.length < 4 || normalized.length > 40) {
    throw new AppError(400, 'gov_id_number must be 4-40 characters after normalization');
  }

  return { gov_id_type, gov_id_number: numberRaw, provided: true };
}

function validateProfileFields(body) {
  const first_name = requiredString(body.first_name, 'first_name', 100);
  const last_name = requiredString(body.last_name, 'last_name', 100);

  let phone = trimmedOrNull(body.phone, 'phone', 30);
  if (phone !== null) {
    phone = phoneValidator(phone, 'phone');
  }

  const address = trimmedOrNull(body.address, 'address', 255);

  let emailValue = null;
  if (body.email !== undefined && body.email !== null && body.email !== '') {
    emailValue = emailValidator(body.email, 'email');
    if (emailValue.length > 150) {
      throw new AppError(400, 'email must be at most 150 characters');
    }
  }

  return { first_name, last_name, phone, address, email: emailValue };
}

export async function list(req, res) {
  const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const search = rawSearch || undefined;
  const normalized = search ? normalizeGovId(search) : '';
  const searchHash = normalized.length > 4 ? hashGovId(search) : undefined;
  const isActive =
    req.query.is_active !== undefined && req.query.is_active !== '' ? boolean(req.query.is_active, 'is_active') : undefined;

  const result = await customersService.list(
    search,
    searchHash,
    { page: req.query.page, pageSize: req.query.pageSize },
    isActive
  );
  res.status(200).json(result);
}

export async function summary(req, res) {
  const result = await customersService.summary();
  res.status(200).json(result);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await customersService.getById(id);
  res.status(200).json(row);
}

export async function create(req, res) {
  const profile = validateProfileFields(req.body);
  const govId = parseGovIdPair(req.body);

  const row = await customersService.create({
    ...profile,
    gov_id_type: govId.gov_id_type,
    gov_id_number: govId.gov_id_number,
  });
  res.status(201).json(row);
}

export async function update(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const profile = validateProfileFields(req.body);
  const govId = parseGovIdPair(req.body);

  const row = await customersService.update(id, {
    ...profile,
    govIdProvided: govId.provided,
    gov_id_type: govId.gov_id_type,
    gov_id_number: govId.gov_id_number,
  });
  res.status(200).json(row);
}

export async function setActive(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const is_active = boolean(req.body.is_active, 'is_active');

  const row = await customersService.setActive(id, is_active);
  res.status(200).json(row);
}

export async function listRentals(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const rows = await customersService.listRentals(id);
  res.status(200).json(rows);
}

export default { list, summary, getById, create, update, setActive, listRentals };
