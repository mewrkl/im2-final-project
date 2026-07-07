import { Router } from 'express';
import * as settingsController from '../controllers/settings.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Settings config is Administrator-only — every route needs both.
router.use(requireAuth, requireAdmin);

router.get('/', asyncHandler(settingsController.get));
router.put('/', asyncHandler(settingsController.update));

export default router;
