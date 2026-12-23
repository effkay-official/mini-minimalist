import { sendError } from '../utils/response.js';

/**
 * 404 handler for unknown routes.
 *
 * Registered after the real routes. If a request reaches this middleware, no
 * route claimed it, so this is the last chance to respond.
 */
export function notFound(req, res) {
  return sendError(res, {
    statusCode: 404,
    code: 'NOT_FOUND',
    message: `Route ${req.method} ${req.path} not found.`,
  });
}

export default notFound;
