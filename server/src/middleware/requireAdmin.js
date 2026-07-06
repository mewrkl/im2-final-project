import { AppError } from '../shared/AppError.js';

/**
 * 403 unless the session user has the Administrator role. Safe standalone —
 * also returns 401 when there is no session user at all, so it never needs
 * requireAuth chained in front of it.
 */
export function requireAdmin(req, res, next) {
  if (!req.session.user) {
    next(new AppError(401, 'Authentication required'));
    return;
  }
  if (req.session.user.role !== 'Administrator') {
    next(new AppError(403, 'Administrator role required'));
    return;
  }
  next();
}

export default requireAdmin;
