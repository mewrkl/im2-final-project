import { Router } from 'express';
import * as damageController from '../controllers/damage.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Damage is a Staff-level module — recording an assessment is routine work.
router.use(requireAuth);

router.get('/', asyncHandler(damageController.list));
router.post('/', asyncHandler(damageController.create));
router.get('/:id', asyncHandler(damageController.getById));
// Voiding is the exception: middleware is right here (unlike the penalty
// waiver gate) because this route has no staff-level variant — the whole
// endpoint is the privileged act.
router.post('/:id/void', requireAdmin, asyncHandler(damageController.voidAssessment));

export default router;
