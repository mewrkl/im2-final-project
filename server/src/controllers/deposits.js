import * as depositsService from '../services/deposits.service.js';
import { positiveInt } from '../shared/validate.js';

export async function list(req, res) {
  const status = typeof req.query.status === 'string' && req.query.status !== '' ? req.query.status : undefined;
  const uncovered =
    typeof req.query.uncovered === 'string' && req.query.uncovered !== '' ? req.query.uncovered : undefined;
  const result = await depositsService.list({
    status,
    uncovered,
    page: req.query.page,
    pageSize: req.query.pageSize,
  });
  res.status(200).json(result);
}

export async function summary(req, res) {
  const result = await depositsService.summary();
  res.status(200).json(result);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await depositsService.getById(id);
  res.status(200).json(row);
}

export async function suggestion(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await depositsService.suggestion(id);
  res.status(200).json(row);
}

/** POST /api/deposits/:id/resolve — body validation lives in the service (it depends on the deposit's amount). */
export async function resolve(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const body = req.body ?? {};
  const row = await depositsService.resolve(id, body);
  res.status(200).json(row);
}

/** POST /api/deposits/:id/settle-balance — body validation lives in the service (it depends on the deposit's recorded shortfall). */
export async function settleBalance(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const body = req.body ?? {};
  const row = await depositsService.settleBalance(id, body);
  res.status(200).json(row);
}

export default { list, summary, getById, suggestion, resolve, settleBalance };
