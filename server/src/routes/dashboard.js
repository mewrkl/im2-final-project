import { Router } from 'express';
import * as dashboardController from '../controllers/dashboard.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Staff-visible (operational counts only, no admin-report leak) — requireAuth only.
router.get('/', requireAuth, asyncHandler(dashboardController.getDashboard));

export default router;
