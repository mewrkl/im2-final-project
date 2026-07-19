import { Router } from 'express';
import * as customersController from '../controllers/customers.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

// Customers is a Staff-level module (no admin gate) — every route just needs a session.
router.use(requireAuth);

// Route order matters: /summary must be declared before /:id, or Express
// matches the literal string "summary" as the :id param.
router.get('/summary', asyncHandler(customersController.summary));
router.get('/', asyncHandler(customersController.list));
router.post('/', asyncHandler(customersController.create));
router.get('/:id', asyncHandler(customersController.getById));
router.put('/:id', asyncHandler(customersController.update));
router.patch('/:id/active', asyncHandler(customersController.setActive));
router.get('/:id/rentals', asyncHandler(customersController.listRentals));

export default router;
