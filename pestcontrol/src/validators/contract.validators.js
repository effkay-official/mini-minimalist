import { z } from 'zod';
import {
  text,
  requiredText,
  id,
  isoDate,
  optionalIsoDate,
  money,
  paginationQuery,
  search,
} from './common.validators.js';

/**
 * Contracts - the recurring schedule behind a customer.
 *
 * The contract `code` is deliberately absent from both schemas: it is read out
 * over the phone like every other human reference, so the service generates it.
 */

const FREQUENCIES = ['WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY'];
const STATUSES = ['DRAFT', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'CANCELLED'];

/**
 * Query strings arrive as text, so a boolean filter has to understand "true" and
 * "false" as well as a real boolean - z.stringbool() parses the text form, and
 * the union keeps a JSON body working against the same schema.
 */
const queryFlag = z.union([z.stringbool(), z.boolean()]);

export const createContractSchema = z
  .object({
    customerId: id,
    name: requiredText(160, 'Name must be at most 160 characters.'),
    status: z.enum(STATUSES).default('DRAFT'),
    startDate: isoDate,
    endDate: optionalIsoDate,
    frequency: z.enum(FREQUENCIES).default('MONTHLY'),
    // One activity per contract: the whole point is that every generated visit
    // is the same piece of work.
    serviceActivityId: id,
    visitsPerPeriod: z.coerce
      .number()
      .int()
      .min(1, 'A contract must have at least one visit per period.')
      .max(31, 'That is more visits in a period than a month can hold.')
      .default(1),
    // Agreed rate per visit. Converted to a Decimal by the service; the API
    // never does arithmetic on it.
    pricePerVisit: money.default(0),
    // Hard-coded rather than env.billing.defaultCurrency: validators run before
    // any config is loaded, and a bad currency code fails in the service.
    currency: text(8, 'Currency code must be at most 8 characters.').default('NGN'),
    autoRenew: z.boolean().default(false),
    terms: text(4000, 'Terms must be at most 4000 characters.'),
    notes: text(2000, 'Notes must be at most 2000 characters.'),
    // A contract with no site generates no visits, so at least one is required.
    locationIds: z
      .array(id)
      .min(1, 'A contract must cover at least one site.')
      .max(50, 'A contract cannot cover more than 50 sites.'),
    pestTypeIds: z.array(id).max(50, 'A contract cannot name more than 50 pests.').optional(),
  })
  .refine((data) => !data.endDate || data.endDate > data.startDate, {
    message: 'The end date must be after the start date.',
    path: ['endDate'],
  })
  .refine((data) => data.frequency !== 'WEEKLY' || data.visitsPerPeriod <= 4, {
    message:
      'A weekly contract cannot have more than 4 visits a week for a single activity - split it into separate contracts.',
    path: ['visitsPerPeriod'],
  });

/**
 * The customer is immutable: a contract belongs to the account that signed it,
 * and moving it silently would rewrite the meaning of every job it generated.
 * lifecycle transitions go through the activate and cancel actions instead.
 */
export const updateContractSchema = z
  .object({
    name: requiredText(160, 'Name must be at most 160 characters.').optional(),
    status: z.enum(STATUSES).optional(),
    startDate: isoDate.optional(),
    endDate: optionalIsoDate,
    frequency: z.enum(FREQUENCIES).optional(),
    serviceActivityId: id.optional(),
    visitsPerPeriod: z.coerce
      .number()
      .int()
      .min(1, 'A contract must have at least one visit per period.')
      .max(31, 'That is more visits in a period than a month can hold.')
      .optional(),
    pricePerVisit: money.optional(),
    currency: text(8, 'Currency code must be at most 8 characters.'),
    autoRenew: z.boolean().optional(),
    terms: text(4000, 'Terms must be at most 4000 characters.'),
    notes: text(2000, 'Notes must be at most 2000 characters.'),
    // Sent as a full replacement list, never as additions to keep.
    locationIds: z
      .array(id)
      .min(1, 'A contract must cover at least one site.')
      .max(50, 'A contract cannot cover more than 50 sites.')
      .optional(),
    pestTypeIds: z.array(id).max(50, 'A contract cannot name more than 50 pests.').optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to update.',
  })
  .refine((data) => !data.endDate || !data.startDate || data.endDate > data.startDate, {
    message: 'The end date must be after the start date.',
    path: ['endDate'],
  })
  .refine(
    (data) =>
      data.frequency !== 'WEEKLY' ||
      data.visitsPerPeriod === undefined ||
      data.visitsPerPeriod <= 4,
    {
      message:
        'A weekly contract cannot have more than 4 visits a week for a single activity - split it into separate contracts.',
      path: ['visitsPerPeriod'],
    },
  );

export const listContractsSchema = z.object({
  ...paginationQuery,
  status: z.enum(STATUSES).optional(),
  customerId: id.optional(),
  frequency: z.enum(FREQUENCIES).optional(),
  // "Renewal desk": active contracts ending within the next 30 days. It is a
  // status filter as much as a date filter, so it wins over `status`.
  expiring: queryFlag.default(false),
  search,
});

/** Jobs generated from a contract. Paged; the jobs module owns the rest. */
export const listContractJobsSchema = z.object({ ...paginationQuery });

/** Cancelling a contract has to leave a reason behind: it is a commercial event. */
export const cancelContractSchema = z.object({
  reason: requiredText(500, 'Reason must be at most 500 characters.'),
});
