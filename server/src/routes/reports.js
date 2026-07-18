import { Router } from 'express';
import * as reportsController from '../controllers/reports.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Reports are Administrator-only — every route needs both.
router.use(requireAuth, requireAdmin);

router.get('/rental-history', asyncHandler(reportsController.rentalHistory));
router.get('/equipment-utilization', asyncHandler(reportsController.equipmentUtilization));
router.get('/deposit-summary', asyncHandler(reportsController.depositSummary));
router.get('/maintenance-cost', asyncHandler(reportsController.maintenanceCost));
router.get('/penalty-collection', asyncHandler(reportsController.penaltyCollection));
router.get('/revenue-by-day', asyncHandler(reportsController.revenueByDay));

export default router;
