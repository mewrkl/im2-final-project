import { Router } from 'express';
import * as categoriesController from '../controllers/categories.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireAdmin } from '../middleware/requireAdmin.js';

const router = Router();

// Categories is a Staff-level module — only DELETE is admin-gated.
router.use(requireAuth);

// The categories API surface is only list/create/update/delete
// (no GET /:id) — the update flow re-fetches via `list()`.
router.get('/', asyncHandler(categoriesController.list));
router.post('/', asyncHandler(categoriesController.create));
router.put('/:id', asyncHandler(categoriesController.update));
router.delete('/:id', requireAdmin, asyncHandler(categoriesController.remove));

export default router;
