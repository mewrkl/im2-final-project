import * as rentalsService from '../services/rentals.service.js';
import { positiveInt } from '../shared/validate.js';

export async function list(req, res) {
  const status = typeof req.query.status === 'string' && req.query.status !== '' ? req.query.status : undefined;
  const customer = typeof req.query.customer === 'string' && req.query.customer !== '' ? req.query.customer : undefined;

  const rows = await rentalsService.list({ status, customer });
  res.status(200).json(rows);
}

export async function overdue(req, res) {
  const rows = await rentalsService.overdue();
  res.status(200).json(rows);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await rentalsService.getById(id);
  res.status(200).json(row);
}

export default { list, overdue, getById };
