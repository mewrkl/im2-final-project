import { Router } from 'express';
import { ENUMS } from '../shared/enums.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

const router = Router();

// Mounted WITHOUT requireAuth in F1: the auth middleware doesn't exist yet
// (it ships in F2). F2 must add `requireAuth` to this route once available.
router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.status(200).json(ENUMS);
  })
);

export default router;
