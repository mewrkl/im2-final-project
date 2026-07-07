import { Router } from 'express';
import * as staffController from '../controllers/staff.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Staff account management is Administrator-only — every route needs both.
router.use(requireAuth, requireAdmin);

router.get('/', asyncHandler(staffController.list));
router.post('/', asyncHandler(staffController.create));
router.get('/:id', asyncHandler(staffController.getById));
router.put('/:id', asyncHandler(staffController.update));
router.patch('/:id/active', asyncHandler(staffController.setActive));

export default router;
