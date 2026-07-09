// Nothing in this module ever logs req.body, a password, or a hash.

import * as staffService from '../services/staff.service.js';
import { string, positiveInt, enumOf, boolean, password as passwordValidator } from '../shared/validate.js';
import { AppError } from '../shared/AppError.js';
import { ENUMS } from '../shared/enums.js';

function requiredString(value, field, maxLength) {
  const v = string(value, field).trim();
  if (v.length > maxLength) {
    throw new AppError(400, `${field} must be at most ${maxLength} characters`);
  }
  return v;
}

function validateUsername(value) {
  const username = requiredString(value, 'username', 50);
  if (username.length < 3) {
    throw new AppError(400, 'username must be at least 3 characters');
  }
  if (/\s/.test(username)) {
    throw new AppError(400, 'username must not contain whitespace');
  }
  return username;
}

export async function list(req, res) {
  const role =
    typeof req.query.role === 'string' && req.query.role !== ''
      ? enumOf(req.query.role, ENUMS.staffRole, 'role')
      : undefined;
  const isActive =
    req.query.is_active !== undefined && req.query.is_active !== '' ? boolean(req.query.is_active, 'is_active') : undefined;

  const result = await staffService.list({ role, isActive, page: req.query.page, pageSize: req.query.pageSize });
  res.status(200).json(result);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await staffService.getById(id);
  res.status(200).json(row);
}

export async function create(req, res) {
  const username = validateUsername(req.body.username);
  const full_name = requiredString(req.body.full_name, 'full_name', 150);
  const role = enumOf(req.body.role, ENUMS.staffRole, 'role');
  const password = passwordValidator(req.body.password, 'password');

  const row = await staffService.create({ username, full_name, role, password });
  res.status(201).json(row);
}

export async function update(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const full_name = requiredString(req.body.full_name, 'full_name', 150);
  const role = enumOf(req.body.role, ENUMS.staffRole, 'role');

  // Password is optional on PUT: absent or empty string -> unchanged.
  let password;
  if (req.body.password !== undefined && req.body.password !== '') {
    password = passwordValidator(req.body.password, 'password');
  }

  const row = await staffService.update(id, { full_name, role, password }, req.session.user);
  res.status(200).json(row);
}

export async function setActive(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const is_active = boolean(req.body.is_active, 'is_active');

  const row = await staffService.setActive(id, is_active, req.session.user);
  res.status(200).json(row);
}

export default { list, getById, create, update, setActive };
