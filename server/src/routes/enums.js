import { Router } from 'express';
import { ENUMS } from '../shared/enums.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { requireAuth } from '../middleware/requireAuth.js';

const router = Router();

router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.status(200).json(ENUMS);
  })
);

export default router;
