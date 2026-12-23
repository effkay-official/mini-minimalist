import { AppError } from '../errors/AppError.js';

/**
 * Request-body validation middleware.
 *
 * Zod parses the incoming data and REPLACES req.body with the parsed result,
 * so downstream handlers always receive normalized values: emails already
 * lowercased/trimmed, numbers coerced, unknown fields stripped. Rejecting
 * unknown fields is on purpose - it stops clients from smuggling extra
 * properties (e.g. "role") that the handler never asked for.
 */
export function validate(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'root',
        message: issue.message,
      }));
      throw new AppError('Validation failed.', {
        statusCode: 400,
        code: 'VALIDATION_ERROR',
        details,
      });
    }
    req[source] = result.data;
    next();
  };
}
