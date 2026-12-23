import { z } from 'zod';
import { MAX_PAGE_SIZE } from '../utils/pagination.js';

/**
 * Shared building blocks for every validator file.
 *
 * These live in one place so that, for example, "a status" or "a page size"
 * means exactly the same thing to the job validator and the complaint validator.
 * Divergence here is how you end up with two subtly different enums in the API.
 */

/**
 * Email is normalized to lowercase before storage, so a login must apply the
 * same transform or it could never match. `.pipe(z.email(...))` runs the
 * format check AFTER the trim/lowercase transform.
 */
export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('Provide a valid email address.'));

/** Optional email: empty string and undefined both mean "not provided". */
export const optionalEmail = z
  .union([z.literal(''), email])
  .optional()
  .transform((value) => (value === '' ? undefined : value));

// bcrypt only uses the first 72 BYTES of input; zod counts characters, so the
// limit is the closest safe multiple the validator can express.
export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(72, 'Password must be at most 72 characters.');

/** Nigerian mobile numbers and landlines, stored in a loose local format. */
export const phone = z
  .string()
  .trim()
  .min(7, 'Phone number is too short.')
  .max(20, 'Phone number is too long.');

export const optionalPhone = z
  .union([z.literal(''), phone])
  .optional()
  .transform((value) => (value === '' ? undefined : value));

/**
 * Trimmed free text. Optional by default: empty strings collapse to undefined
 * so that a PATCH that clears a field and a PATCH that omits it behave the same
 * way for the caller ("the value is not set any more").
 */
export const text = (max, message = `Must be at most ${max} characters.`) =>
  z
    .string()
    .trim()
    .max(max, message)
    .optional()
    .transform((value) => (value === '' ? undefined : value));

export const requiredText = (max, message) =>
  z.string().trim().min(1, 'This field is required.').max(max, message);

/**
 * Money arrives from clients as JSON numbers (or numeric strings from forms)
 * and is stored as NUMERIC. We cap the digits so a stray float cannot become an
 * unbounded DECIMAL, and we keep it as a number here - the service converts to
 * Prisma.Decimal before it ever reaches the database.
 */
export const money = z
  .union([z.number(), z.string().regex(/^-?\d+(\.\d{1,2})?$/, 'Enter a valid amount.')])
  .transform((value) => Number(value))
  .refine((value) => Number.isFinite(value), 'Enter a valid amount.')
  .refine((value) => value >= 0, 'Amount cannot be negative.')
  .refine((value) => value < 1_000_000_000, 'Amount is unrealistically large.');

/** A percentage, e.g. 7.5 for 7.5% VAT. */
export const percent = z
  .number()
  .refine((value) => Number.isFinite(value), 'Enter a valid percentage.')
  .refine((value) => value >= 0 && value <= 100, 'Percentage must be between 0 and 100.');

/** An ISO date string, optionally with a time. Converted to Date by zod. */
export const isoDate = z.coerce.date({ error: 'Provide a valid date.' });

export const optionalIsoDate = z
  .union([z.literal(''), z.coerce.date({ error: 'Provide a valid date.' })])
  .optional()
  .transform((value) => (value === '' ? undefined : value));

/** A foreign key supplied by a client. */
export const id = z.string().trim().min(1, 'This field is required.').max(64);

/** Query-string pagination, shared by every list endpoint. */
export const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(25),
};

/** Free-text search term, trimmed, with a minimum so "" is not a wildcard. */
export const search = z
  .string()
  .trim()
  .min(2, 'Search term must be at least 2 characters.')
  .max(120)
  .optional();

/** Exact-match filter on an enum column. */
export const enumFilter = (values) => z.enum(values).optional();

/**
 * Sort helper: a whitelisted field plus a direction. Built per endpoint from the
 * exact set of columns that endpoint may sort by, so `?sort=` can never be used
 * to probe for columns that are not in the SELECT.
 */
export const sortParam = (allowed) =>
  z
    .object({
      sort: z.enum(allowed).optional(),
      direction: z.enum(['asc', 'desc']).default('desc'),
    })
    .optional();
