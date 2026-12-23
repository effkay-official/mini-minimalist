import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';

/**
 * Passwords are never stored, only hashed. bcrypt hashes include a per-password
 * random salt and are deliberately slow (the cost factor below) so that a
 * stolen hash cannot be brute-forced in bulk. bcryptjs is a pure-JS
 * implementation of bcrypt - same algorithm, no native build step.
 */
const BCRYPT_COST = 12;

export function hashPassword(plain) {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export function verifyPassword(plain, hash) {
  return bcrypt.compare(plain, hash);
}

/**
 * SHA-256 a token so the database stores only a fingerprint. If the DB leaks,
 * an attacker still cannot replay a refresh token: they would need to invert
 * SHA-256 to recover the JWT, which is computationally infeasible.
 */
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
