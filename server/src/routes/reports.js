import { Router } from 'express';
import * as reportsController from '../controllers/reports.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Reports are Administrator-only — every route needs both.
router.use(requireAuth, requireAdmin);

// Four reports, one endpoint each. Equipment-performance folds in what were
// separate equipment-utilization and maintenance-cost endpoints; recovery
// folds in deposit-summary and penalty-collection. `/revenue` was
// `/revenue-by-day` until it grew a granularity param — the old name is now
// true at only one of its four settings.
router.get('/rental-history', asyncHandler(reportsController.rentalHistory));
router.get('/equipment-performance', asyncHandler(reportsController.equipmentPerformance));
router.get('/recovery', asyncHandler(reportsController.recovery));
router.get('/revenue', asyncHandler(reportsController.revenueByPeriod));

export default router;
