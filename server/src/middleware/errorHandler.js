import { AppError } from '../shared/AppError.js';

// 4-arg middleware — must be mounted last. Never leaks the real message,
// stack trace, or SQL for unexpected errors; logs method+path+status only
// (never request bodies, gov-ID values, or password hashes).
export function errorHandler(err, req, res, next) {
  const status = err instanceof AppError ? err.status : 500;
  const message = err instanceof AppError ? err.message : 'Internal server error';

  console.error(`${req.method} ${req.originalUrl} ${status}`);

  res.status(status).json({ error: message });
}

export default errorHandler;
