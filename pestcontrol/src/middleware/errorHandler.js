/**
 * Global error handler.
 *
 * Express treats any middleware with four parameters as an error handler and
 * only invokes it after `next(err)` was called somewhere, or a route threw.
 * It is registered LAST, after all routes, so every uncaught error ends here.
 *
 * Rules enforced in one place:
 *   - expected business errors (AppError) keep their HTTP status and code
 *   - unexpected 5xx errors are logged with a stack trace
 *   - stack traces are never sent to the client in production
 *   - if headers were already sent, we must not write a second response
 */
import { Prisma } from '@prisma/client';
import { sendError } from '../utils/response.js';
import { isProduction } from '../config/env.js';

/**
 * Translate Prisma "known request errors" (identifiable by their P-code) into
 * the API's own error vocabulary. Prisma errors are low-level and database
 * specific; clients should never see them verbatim.
 */
function mapPrismaError(err) {
  switch (err.code) {
    case 'P2002':
      return {
        statusCode: 409,
        code: 'RESOURCE_CONFLICT',
        message: 'A record with that unique value already exists.',
      };
    case 'P2003':
      return {
        statusCode: 400,
        code: 'FOREIGN_KEY_VIOLATION',
        message: 'The operation violates an existing relationship.',
      };
    case 'P2025':
      return {
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'The requested resource was not found.',
      };
    default:
      return {
        statusCode: 400,
        code: 'DATABASE_ERROR',
        message: 'The database rejected the operation.',
      };
  }
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  // body-parser raises this when the JSON body is malformed (e.g. trailing comma).
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Request body is not valid JSON.',
    });
  }

  // Prisma known errors (unique constraint, missing record, ...).
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return sendError(res, mapPrismaError(err));
  }

  const statusCode = err.statusCode ?? 500;
  const code = err.code ?? 'INTERNAL_ERROR';
  const message = err.message || 'Internal server error.';

  if (statusCode >= 500) {
    console.error(
      JSON.stringify({
        level: 'error',
        timestamp: new Date().toISOString(),
        code,
        message,
        path: req.originalUrl,
        stack: isProduction ? undefined : err.stack,
      }),
    );
  }

  return sendError(res, {
    statusCode,
    code,
    message,
    details: err.details,
  });
}

export default errorHandler;
