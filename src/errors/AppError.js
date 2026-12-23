/**
 * Application-level error type.
 *
 * Plain `Error` only carries a message. AppError adds the three things a REST
 * API needs to turn an error into a consistent HTTP response:
 *
 *   - statusCode : the HTTP status (400, 401, 404, ...)
 *   - code       : a stable machine-readable code for clients ("ACCOUNT_NOT_FOUND")
 *   - details    : optional extra context (e.g. field-by-field validation errors)
 *
 * `isOperational` marks errors that represent *expected* business failures
 * (e.g. "account not found", "invalid password"). It lets the error handler
 * decide later whether it is safe to show the message to the client.
 *
 * Usage: throw new AppError('Account not found', { statusCode: 404, code: 'ACCOUNT_NOT_FOUND' });
 */
export class AppError extends Error {
  constructor(message, { statusCode = 500, code = 'INTERNAL_ERROR', details, cause } = {}) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    if (cause) {
      this.cause = cause;
    }
    Error.captureStackTrace(this, this.constructor);
  }
}

export default AppError;
