import { Router } from 'express';
import * as inventoryController from '../controllers/inventory.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Inventory is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

router.get('/', asyncHandler(inventoryController.list));
router.post('/', asyncHandler(inventoryController.create));
// Route order matters: /summary must be declared before /by-serial/:serial
// and /:id, or Express matches the literal string "summary" as that param.
router.get('/summary', asyncHandler(inventoryController.summary));
router.get('/by-serial/:serial', asyncHandler(inventoryController.getBySerial));
router.get('/:id', asyncHandler(inventoryController.getById));
router.put('/:id', asyncHandler(inventoryController.update));
router.patch('/:id/availability', asyncHandler(inventoryController.setAvailability));
router.get('/:id/history', asyncHandler(inventoryController.history));

export default router;
