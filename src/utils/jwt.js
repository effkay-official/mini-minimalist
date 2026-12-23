import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import env from '../config/env.js';

/**
 * Token factory.
 *
 * Two distinct token types, intentionally:
 *   - access token: short-lived (15m), proves identity on every API call
 *   - refresh token: long-lived (7d), ONLY usable to mint fresh access tokens
 *                        and is rotated (replaced) on every use
 *
 * A single long-lived token would be a standing credential that, once stolen,
 * grants access forever until its expiry. Short access tokens limit the blast
 * radius to ~15 minutes and force a re-authentication round-trip with the
 * (guarded, rotatable) refresh token instead.
 */

export function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      type: 'access',
      // Unique per token: two issuances within the same second must not mint
      // identical tokens.
      jti: crypto.randomUUID(),
    },
    env.jwt.accessSecret,
    { expiresIn: env.jwt.accessExpiresIn },
  );
}

export function signRefreshToken(user, familyId) {
  return jwt.sign(
    {
      sub: user.id,
      familyId,
      type: 'refresh',
      // Unique per token. Two rotations within the same second would otherwise
      // produce an identical JWT (same iat/exp) - and therefore an identical
      // SHA-256 in the database, tripping the tokenHash unique constraint.
      jti: crypto.randomUUID(),
    },
    env.jwt.refreshSecret,
    { expiresIn: env.jwt.refreshExpiresIn },
  );
}

/**
 * Verify signature, return the payload. Throws on expired/invalid tokens.
 */
export function verifyToken(token, secret) {
  return jwt.verify(token, secret);
}
