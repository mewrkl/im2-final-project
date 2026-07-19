import { Router } from 'express';
import * as penaltiesController from '../controllers/penalties.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Penalties is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

// Route order matters: /summary must be declared before /:id, or Express
// matches the literal string "summary" as the :id param.
router.get('/summary', asyncHandler(penaltiesController.summary));
router.get('/', asyncHandler(penaltiesController.list));
router.get('/:id', asyncHandler(penaltiesController.getById));
router.post('/:id/resolve', asyncHandler(penaltiesController.resolve));

export default router;
