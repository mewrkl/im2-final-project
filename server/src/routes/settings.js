import { Router } from 'express';
import * as settingsController from '../controllers/settings.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Reading shop identity (for receipts) is open to any authenticated user;
// changing config values stays Administrator-only.
router.use(requireAuth);

router.get('/', asyncHandler(settingsController.get));
router.put('/', requireAdmin, asyncHandler(settingsController.update));

export default router;
