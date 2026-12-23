/**
 * Response shape helpers.
 *
 * Every endpoint returns JSON in the same shape so that a frontend can rely
 * on the structure:
 *
 *   success:  { success: true,  data: {...} }                       status 2xx
 *   error:    { success: false, error: { code, message, details? } } status 4xx/5xx
 *   paged:    { success: true,  data: [...], meta: { page, limit, total, totalPages } }
 */
export function sendSuccess(res, data, { statusCode = 200, meta } = {}) {
  const body = { success: true, data };
  if (meta) {
    body.meta = meta;
  }
  return res.status(statusCode).json(body);
}

export function sendError(
  res,
  { statusCode = 500, code = 'INTERNAL_ERROR', message, details } = {},
) {
  const body = {
    success: false,
    error: {
      code,
      message: message ?? 'Internal server error.',
    },
  };
  if (details) {
    body.error.details = details;
  }
  return res.status(statusCode).json(body);
}
