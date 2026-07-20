import { Router } from 'express';
import * as maintenanceController from '../controllers/maintenance.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Maintenance is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

// Route order matters: /summary must be declared before /:id, or Express
// matches the literal string "summary" as the :id param.
router.get('/summary', asyncHandler(maintenanceController.summary));
router.get('/', asyncHandler(maintenanceController.list));
router.post('/', asyncHandler(maintenanceController.create));
router.get('/:id', asyncHandler(maintenanceController.getById));
router.patch('/:id/status', asyncHandler(maintenanceController.updateStatus));
router.patch('/:id', asyncHandler(maintenanceController.updateEstimate));

export default router;
