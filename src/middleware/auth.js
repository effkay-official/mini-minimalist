import { AppError } from '../errors/AppError.js';
import { prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { verifyToken } from '../utils/jwt.js';

/**
 * requireAuth - gate for every private endpoint.
 *
 * Reads the `Authorization: Bearer <jwt>` header, verifies the signature,
 * checks the token is an access token, then re-loads the user from the
 * database. Loading on every request keeps stale roles/status from persisting
 * after an admin demotes someone or an account gets disabled - at the cost of
 * one indexed primary-key lookup per request, which is negligible.
 */
export async function requireAuth(req, res, next) {
  const header = req.headers.authorization ?? '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    throw new AppError('Authentication required. Provide a Bearer token.', {
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
  }

  let payload;
  try {
    payload = verifyToken(token, env.jwt.accessSecret);
  } catch {
    throw new AppError('Access token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_ACCESS_TOKEN',
    });
  }

  // A refresh token is signed with a different secret, so it can never pass
  // this check - but assert the claim anyway as defense in depth.
  if (payload?.type !== 'access' || !payload.sub) {
    throw new AppError('Access token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_ACCESS_TOKEN',
    });
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) {
    // Signed token for a user that no longer exists (deleted/never created).
    throw new AppError('Access token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_ACCESS_TOKEN',
    });
  }
  if (user.status !== 'ACTIVE') {
    throw new AppError('This account has been disabled.', {
      statusCode: 403,
      code: 'ACCOUNT_DISABLED',
    });
  }

  req.user = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };

  next();
}

/**
 * requireAdmin - use AFTER requireAuth. req.user is populated by then.
 */
export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'ADMIN') {
    throw new AppError('Admin access required.', { statusCode: 403, code: 'FORBIDDEN' });
  }
  next();
}
