import { Prisma } from '@prisma/client';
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
 * requireRoles - role gate. Use AFTER requireAuth, which populates req.user.
 *
 * This is a coarse gate: "may this person be in this room at all". Row-level
 * rules ("only jobs assigned to me", "only my own customer's complaints") are
 * enforced separately by the services, because they depend on the record being
 * touched, not just the role holding the token.
 */
export function requireRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      throw new AppError('You do not have permission to perform this action.', {
        statusCode: 403,
        code: 'FORBIDDEN',
      });
    }
    next();
  };
}

/**
 * Office roles = everyone who works for the company. The customers portal uses
 * its own role, so this is the common "staff only" gate.
 */
export const requireOffice = requireRoles('ADMIN', 'DISPATCHER');

/**
 * Resolve which customer a caller is allowed to act for.
 *
 * Returns null for staff (they may act for any customer) and the customer id for
 * a portal login. Services feed this straight into their `where` clause, which
 * is what stops a customer reading another customer's data by guessing an id.
 */
export async function resolveCustomerScope(user) {
  if (user.role !== 'CUSTOMER') return null;
  const customer = await prisma.customer.findUnique({
    where: { userId: user.id },
    select: { id: true },
  });
  // A portal login with no customer behind it can see nothing at all.
  return customer?.id ?? '__none__';
}

/**
 * Guard that a caller who must belong to a customer actually does.
 *
 * Throws 403 rather than returning an empty list: a portal user with a broken
 * account link is a configuration bug, not an empty dataset, and silently
 * returning nothing would hide it.
 */
export async function assertCustomerScope(user) {
  const scope = await resolveCustomerScope(user);
  if (scope !== null && scope === '__none__') {
    throw new AppError('Your login is not linked to a customer account.', {
      statusCode: 403,
      code: 'NO_CUSTOMER_LINK',
    });
  }
  return scope;
}

/**
 * Translate a Prisma "record not found" into the app's 404 vocabulary.
 * `PrismaClientKnownRequestError` P2025 is what prisma throws for
 * update/delete/findUnique-or-throw on a missing row.
 */
export function isNotFound(err) {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2025';
}
