import * as penaltiesService from '../services/penalties.service.js';
import { positiveInt } from '../shared/validate.js';

export async function list(req, res) {
  const status = typeof req.query.status === 'string' && req.query.status !== '' ? req.query.status : undefined;
  const rows = await penaltiesService.list({ status });
  res.status(200).json(rows);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await penaltiesService.getById(id);
  res.status(200).json(row);
}

/** POST /api/penalties/:id/resolve — body validation lives in the service (D2's Resolved/Waived split). */
export async function resolve(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const body = req.body ?? {};
  const row = await penaltiesService.resolve(id, body);
  res.status(200).json(row);
}

export default { list, getById, resolve };
