import { z } from 'zod';
import {
  text,
  requiredText,
  id,
  optionalIsoDate,
  money,
  paginationQuery,
  search,
} from './common.validators.js';

/**
 * Service activity catalogue ("what we do") and the qualifications that let a
 * technician perform one.
 *
 * The code is read out over the phone and printed on job dockets, so it follows
 * the same shouted-code rules as a pest code.
 */
const activityCode = z
  .string()
  .trim()
  .toUpperCase()
  .min(2, 'Code must be at least 2 characters.')
  .max(30, 'Code must be at most 30 characters.')
  .regex(
    /^[A-Z][A-Z0-9_]*$/,
    'Use uppercase letters, digits and underscores, starting with a letter.',
  );

/**
 * Query strings arrive as text, so a boolean filter has to understand "true" and
 * "false" as well as a real boolean - z.stringbool() parses the text form, and
 * the union keeps a JSON body working against the same schema.
 */
const queryFlag = z.union([z.stringbool(), z.boolean()]);

export const createActivitySchema = z.object({
  code: activityCode,
  name: requiredText(120, 'Name must be at most 120 characters.'),
  description: text(1000, 'Description must be at most 1000 characters.'),
  // Planning input, not a promise: the dispatcher may override it per booking.
  defaultDurationMinutes: z.coerce
    .number()
    .int()
    .min(5, 'A visit takes at least 5 minutes.')
    .max(1440, 'A visit cannot take more than 1440 minutes.')
    .default(30),
  // List price for an ad-hoc visit. Stored as NUMERIC; the service converts it to
  // a Decimal, so nothing here is ever used for arithmetic.
  standardPrice: money.default(0),
  // Rodenticide and fumigant work needs a certified operator; the dispatcher is
  // warned when nobody qualified is free.
  requiresCertification: z.boolean().default(false),
  isActive: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(100),
});

/** The code is immutable: it is on every job docket and report already printed. */
export const updateActivitySchema = z
  .object({
    name: requiredText(120, 'Name must be at most 120 characters.').optional(),
    description: text(1000, 'Description must be at most 1000 characters.'),
    defaultDurationMinutes: z.coerce
      .number()
      .int()
      .min(5, 'A visit takes at least 5 minutes.')
      .max(1440, 'A visit cannot take more than 1440 minutes.')
      .optional(),
    standardPrice: money.optional(),
    requiresCertification: z.boolean().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.coerce.number().int().min(0).max(9999).optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to update.',
  });

export const listActivitiesSchema = z.object({
  ...paginationQuery,
  isActive: queryFlag.optional(),
  requiresCertification: queryFlag.optional(),
  search,
  // The dispatcher's one-screen view: the catalogue plus who can do each entry.
  includeQualifications: queryFlag.default(false),
});

/**
 * A qualification is a fact about a technician, not a permission: the office
 * records the certificate, the system uses it to block invalid assignments.
 */
export const addQualificationSchema = z
  .object({
    userId: id,
    certificateNumber: text(60, 'Certificate number must be at most 60 characters.'),
    certifiedAt: optionalIsoDate,
    expiresAt: optionalIsoDate,
  })
  .refine((data) => !data.expiresAt || !data.certifiedAt || data.expiresAt > data.certifiedAt, {
    message: 'The expiry date must be after the certification date.',
    path: ['expiresAt'],
  });

export const listTechniciansSchema = z.object({
  ...paginationQuery,
  serviceActivityId: id.optional(),
  // Narrow to technicians who hold the qualification for this activity. Ignored
  // when no activity is given - there is no qualification to test against.
  qualifiedOnly: queryFlag.default(false),
});
