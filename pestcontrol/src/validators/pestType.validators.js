import { z } from 'zod';
import { text, requiredText, paginationQuery, search } from './common.validators.js';

/**
 * Pest catalogue.
 *
 * A code is shouted down the phone ("it's the COCKROACH one"), so it is forced
 * uppercase and underscore-separated: no spaces, nothing anyone has to spell
 * twice while the customer is on hold.
 */
const pestCode = z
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

export const createPestTypeSchema = z.object({
  code: pestCode,
  name: requiredText(100, 'Name must be at most 100 characters.'),
  // Binomial name, e.g. "Blattella germanica". The field staff do use it to tell
  // two look-alikes apart, so it is worth capturing.
  scientificName: text(120, 'Scientific name must be at most 120 characters.'),
  // Starting severity; a job may record something worse at the site.
  defaultSeverity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('MEDIUM'),
  description: text(1000, 'Description must be at most 1000 characters.'),
  // Drives the response SLA and which chemicals may legally be used.
  isPublicHealth: z.enum(['NONE', 'RODENT', 'INSECT', 'VECTOR', 'INVASIVE']).default('NONE'),
  isActive: z.boolean().default(true),
});

/**
 * The code is immutable: it is on every job docket, service report and invoice
 * line ever printed, and reprinting history is not an option.
 */
export const updatePestTypeSchema = z
  .object({
    name: requiredText(100, 'Name must be at most 100 characters.').optional(),
    scientificName: text(120, 'Scientific name must be at most 120 characters.'),
    defaultSeverity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
    description: text(1000, 'Description must be at most 1000 characters.'),
    isPublicHealth: z.enum(['NONE', 'RODENT', 'INSECT', 'VECTOR', 'INVASIVE']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to update.',
  });

export const listPestTypesSchema = z.object({
  ...paginationQuery,
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  vector: z.enum(['NONE', 'RODENT', 'INSECT', 'VECTOR', 'INVASIVE']).optional(),
  isActive: queryFlag.optional(),
  search,
});
