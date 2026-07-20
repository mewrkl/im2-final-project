import * as maintenanceService from '../services/maintenance.service.js';
import { positiveInt } from '../shared/validate.js';

export async function list(req, res) {
  const status = typeof req.query.status === 'string' && req.query.status !== '' ? req.query.status : undefined;
  const inventoryId =
    typeof req.query.inventory === 'string' && req.query.inventory !== '' ? req.query.inventory : undefined;
  const result = await maintenanceService.list({
    status,
    inventoryId,
    page: req.query.page,
    pageSize: req.query.pageSize,
  });
  res.status(200).json(result);
}

export async function summary(req, res) {
  const result = await maintenanceService.summary();
  res.status(200).json(result);
}

/** POST /api/maintenance — `req.session.user` is the trusted actor for the log's creation event; never the body. */
export async function create(req, res) {
  const body = req.body ?? {};
  const row = await maintenanceService.create(req.session.user, body);
  res.status(201).json(row);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await maintenanceService.getById(id);
  res.status(200).json(row);
}

/** PATCH /api/maintenance/:id/status — body validation lives in the service (it depends on the log's current state). */
export async function updateStatus(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const body = req.body ?? {};
  const row = await maintenanceService.advanceStage(req.session.user, id, body);
  res.status(200).json(row);
}

/** PATCH /api/maintenance/:id — revise the estimate on an open log. */
export async function updateEstimate(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const body = req.body ?? {};
  const row = await maintenanceService.reviseEstimate(id, body);
  res.status(200).json(row);
}

export default { list, summary, create, getById, updateStatus, updateEstimate };
