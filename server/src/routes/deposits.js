import { Router } from 'express';
import * as depositsController from '../controllers/deposits.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Deposits is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

// Route order matters: /summary must be declared before /:id, or Express
// matches the literal string "summary" as the :id param.
router.get('/summary', asyncHandler(depositsController.summary));
router.get('/', asyncHandler(depositsController.list));
router.get('/:id', asyncHandler(depositsController.getById));
router.get('/:id/suggestion', asyncHandler(depositsController.suggestion));
router.post('/:id/resolve', asyncHandler(depositsController.resolve));
// Settling a balance stays Staff-level for the same reason waiving a penalty
// does: both forgive or collect money a Staff member is already trusted to
// resolve. An admin gate here alone would be arbitrary.
router.post('/:id/settle-balance', asyncHandler(depositsController.settleBalance));

export default router;
