import * as penaltiesService from '../services/penalties.service.js';
import { positiveInt } from '../shared/validate.js';

export async function list(req, res) {
  const status = typeof req.query.status === 'string' && req.query.status !== '' ? req.query.status : undefined;
  const result = await penaltiesService.list({ status, page: req.query.page, pageSize: req.query.pageSize });
  res.status(200).json(result);
}

export async function summary(req, res) {
  const result = await penaltiesService.summary();
  res.status(200).json(result);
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
  const row = await penaltiesService.resolve(req.session.user, id, body);
  res.status(200).json(row);
}

export default { list, summary, getById, resolve };
