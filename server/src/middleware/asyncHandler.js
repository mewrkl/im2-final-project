/** Wraps an async route/controller so rejected promises reach errorHandler via next(). */
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export default asyncHandler;
