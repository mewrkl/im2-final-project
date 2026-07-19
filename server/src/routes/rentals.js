import { Router } from 'express';
import * as rentalsController from '../controllers/rentals.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Rentals is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

// Route order matters: /overdue and /summary must be declared before /:id,
// or Express matches the literal strings as the :id param.
router.get('/overdue', asyncHandler(rentalsController.overdue));
router.get('/summary', asyncHandler(rentalsController.summary));
router.get('/', asyncHandler(rentalsController.list));
router.post('/', asyncHandler(rentalsController.create));
router.get('/:id', asyncHandler(rentalsController.getById));
router.post('/:id/return', asyncHandler(rentalsController.returnRental));

export default router;
