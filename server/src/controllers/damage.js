import * as damageService from '../services/damage.service.js';
import { positiveInt } from '../shared/validate.js';

export async function list(req, res) {
  // A repeated `?rental_item=a&rental_item=b` arrives here as an array —
  // passed through as-is rather than collapsed to undefined, so the
  // service's existing validator (not a separate shape check here) is what
  // rejects it with 422 instead of silently falling through to "list all".
  const raw = req.query.rental_item;
  const rentalItem = raw === undefined || raw === '' ? undefined : raw;
  const rows = await damageService.list({ rentalItem });
  res.status(200).json(rows);
}

export async function getById(req, res) {
  const id = positiveInt(req.params.id, 'id');
  const row = await damageService.getById(id);
  res.status(200).json(row);
}

/** POST /api/damage — body validation lives in the service (it depends on the locked line's state). */
export async function create(req, res) {
  const body = req.body ?? {};
  const row = await damageService.create(req.session.user, body);
  res.status(201).json(row);
}

/** POST /api/damage/:id/void — a state transition, not a deletion (the row is kept, superseded). */
export async function voidAssessment(req, res) {
  const row = await damageService.voidAssessment(req.session.user, req.params.id, req.body ?? {});
  res.status(200).json(row);
}

export default { list, getById, create, voidAssessment };
