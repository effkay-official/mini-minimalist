import dotenv from 'dotenv';

dotenv.config({ quiet: true });

/**
 * Central configuration object.
 *
 * Every environment variable the application needs is read in exactly one place
 * and exported here. Controllers/services/middleware import from this module
 * instead of touching process.env directly. This makes the codebase easy to
 * audit ("which vars does this app need?") and easy to test, because tests can
 * replace this object with any values.
 */
const isProductionEnv = process.env.NODE_ENV === 'production';

/**
 * Read a positive number from the environment, falling back to a default.
 * A malformed value must not take the API down, so anything unparseable or
 * non-positive becomes the default.
 */
function positiveNumber(raw, fallback) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: Number(process.env.PORT ?? 3010),

  // JWT signing. Refresh tokens outlive access tokens, so they are defended
  // with a separate secret: a leaked access-token secret cannot mint "keep me
  // logged in" tokens as well.
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET,
    refreshSecret: process.env.JWT_REFRESH_SECRET,
    accessExpiresIn: process.env.ACCESS_TOKEN_EXPIRES_IN ?? '15m',
    refreshExpiresIn: process.env.REFRESH_TOKEN_EXPIRES_IN ?? '7d',
  },

  // Refresh cookie flags. The cookie is always httpOnly (JS cannot read it),
  // and it becomes Secure-only in production. SameSite=Lax keeps it off
  // cross-site POSTs, which blunts CSRF against the refresh endpoint.
  cookie: {
    secure: isProductionEnv,
    sameSite: 'lax',
  },

  // Comma-separated list of allowed browser origins (production only).
  // Development reflects whatever origin is calling, so Postman and local
  // frontends just work.
  corsOrigins: (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),

  // Complaint service-level agreement targets, in hours. The first-response
  // clock is deliberately much tighter than the resolution clock: acknowledging
  // a customer quickly costs nothing and prevents most complaints escalating.
  sla: {
    firstResponseHours: positiveNumber(process.env.COMPLAINT_FIRST_RESPONSE_SLA_HOURS, 4),
    resolutionHours: positiveNumber(process.env.COMPLAINT_RESOLUTION_SLA_HOURS, 72),
  },

  billing: {
    defaultCurrency: process.env.DEFAULT_CURRENCY ?? 'NGN',
    defaultTaxRate: Number(process.env.DEFAULT_TAX_RATE ?? 7.5),
  },
};

/**
 * Fail fast. A server that boots without working auth is worse than a server
 * that refuses to boot: the leak does not show up until someone probes it.
 * Secrets are dev-generated in .env / real values in production.
 */
if (
  !env.jwt.accessSecret ||
  env.jwt.accessSecret === 'change-me' ||
  !env.jwt.refreshSecret ||
  env.jwt.refreshSecret === 'change-me'
) {
  throw new Error(
    "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set. Generate with: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
  );
}

export const isProduction = isProductionEnv;

export default env;
