import { rateLimit } from 'express-rate-limit';

/**
 * Rate limiting.
 *
 * Stops a single client from hammering endpoints. "Client" here is an IP, so a
 * business NAT can legitimately share one IP - the limits below are generous for
 * real usage while still killing brute-force and spam loops.
 *
 * The /auth endpoints are guarded tighter than the rest because they are the
 * ones attackers shoot at: password guessing on login, mass account creation on
 * register, and refresh-token probing.
 */

const scoped = {
  windowMs: 60_000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many requests. Please try again later.' },
  },
};

export const generalLimiter = rateLimit(scoped);

const authScoped = {
  ...scoped,
  windowMs: 15 * 60_000,
  limit: 20,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many attempts. Please wait 15 minutes and try again.',
    },
  },
};

export const authLimiter = rateLimit(authScoped);

// Refresh is called roughly every 15 minutes per active user, so it needs its
// own, looser budget.
export const refreshLimiter = rateLimit({
  ...scoped,
  windowMs: 15 * 60_000,
  limit: 60,
  message: {
    success: false,
    error: { code: 'RATE_LIMITED', message: 'Too many refresh attempts. Please try again later.' },
  },
});

// The complaint desk is the one intake endpoint exposed to the public internet
// (and to a phone line that bots can dial). It gets its own budget so a burst of
// legitimate complaints never eats into the general allowance, while scripted
// floods are still capped.
export const complaintLimiter = rateLimit({
  ...scoped,
  windowMs: 10 * 60_000,
  limit: 30,
  message: {
    success: false,
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many complaints submitted from this connection. Please call us.',
    },
  },
});
