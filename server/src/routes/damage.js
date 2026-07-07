import { Router } from 'express';
import * as damageController from '../controllers/damage.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Damage is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

router.get('/', asyncHandler(damageController.list));
router.post('/', asyncHandler(damageController.create));
router.get('/:id', asyncHandler(damageController.getById));

export default router;
