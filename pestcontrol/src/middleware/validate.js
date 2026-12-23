import { AppError } from '../errors/AppError.js';

export function validate(schema, source = 'body') {
  return (req, res, next) => {
    // express.json() only parses requests that actually carry a JSON body, so a
    // POST with no body at all leaves req.body as undefined. Validating that
    // against an object schema fails with the useless "expected object, received
    // undefined", which breaks every endpoint whose body is genuinely optional
    // (e.g. POST /invoices/:id/issue, where "issue it on standard terms" means
    // sending nothing). Substituting {} lets those routes work as documented,
    // and turns a missing required body into a proper per-field message instead
    // of a type complaint.
    const raw = req[source] ?? (source === 'body' ? {} : undefined);

    const result = schema.safeParse(raw);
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

    // Must be defineProperty, not plain assignment. Express 5 exposes
    // `req.query` as a lazily-computed GETTER on the request prototype, so
    // `req.query = ...` throws "Cannot set property query ... which has only a
    // getter" and 500s every list/filter endpoint. Defining an own data
    // property on the instance shadows that getter cleanly, and works for
    // `req.body` the same way.
    Object.defineProperty(req, source, {
      value: result.data,
      writable: true,
      configurable: true,
      enumerable: true,
    });

    next();
  };
}
