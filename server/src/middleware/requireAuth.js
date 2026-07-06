import { AppError } from '../shared/AppError.js';

/** 401 unless a session user is present. Routed through errorHandler for the uniform { error } shape. */
export function requireAuth(req, res, next) {
  if (!req.session.user) {
    next(new AppError(401, 'Authentication required'));
    return;
  }
  next();
}

export default requireAuth;
