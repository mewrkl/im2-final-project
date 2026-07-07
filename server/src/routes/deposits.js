import { Router } from 'express';
import * as depositsController from '../controllers/deposits.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Deposits is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

router.get('/', asyncHandler(depositsController.list));
router.get('/:id', asyncHandler(depositsController.getById));
router.get('/:id/suggestion', asyncHandler(depositsController.suggestion));
router.post('/:id/resolve', asyncHandler(depositsController.resolve));

export default router;
