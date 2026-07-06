/** Thrown to signal an HTTP-mappable error; caught by middleware/errorHandler.js. */
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'AppError';
    this.status = status;
  }
}

export default AppError;
