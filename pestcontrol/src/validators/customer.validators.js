import { z } from 'zod';
import { optionalEmail, optionalPhone, requiredText, text } from './common.validators.js';

const customerTypes = ['INDIVIDUAL', 'BUSINESS', 'CORPORATE', 'GOVERNMENT'];
const customerStatuses = ['PROSPECT', 'ACTIVE', 'SUSPENDED', 'CHURNED'];

/**
 * Customer account intake.
 *
 * `code` is deliberately absent from this schema. It is the short number the
 * office reads out over the phone (PC-0042), it is UNIQUE, and it is minted
 * server-side on insert - a client that sends one has it stripped as an unknown
 * key rather than honoured, so two offices can never mint the same "PC-0100".
 */
export const createCustomerSchema = z.object({
  name: requiredText(160, 'Customer name must be at most 160 characters.'),
  // BUSINESS because that is what almost every account is; the rare individual
  // is the exception the office corrects, not the default we would have to undo.
  type: z.enum(customerTypes).default('BUSINESS'),
  // ACTIVE for accounts the office opens from a signed agreement or a walk-in.
  // Portal self sign-ups are created as PROSPECT by the auth service instead.
  status: z.enum(customerStatuses).default('ACTIVE'),
  contactName: text(120),
  email: optionalEmail,
  phone: optionalPhone,
  phoneAlt: optionalPhone,
  taxId: text(60),
  billingAddress: text(300),
  notes: text(2000),
  referredBy: text(120),
});

/**
 * Partial edit. Every field is optional and the shape is a PATCH, not a
 * replacement: an omitted field keeps its stored value, which is what lets the
 * office fix one phone number without re-sending the whole record.
 */
export const updateCustomerSchema = z
  .object({
    name: requiredText(160, 'Customer name must be at most 160 characters.').optional(),
    type: z.enum(customerTypes).optional(),
    status: z.enum(customerStatuses).optional(),
    contactName: text(120),
    email: optionalEmail,
    phone: optionalPhone,
    phoneAlt: optionalPhone,
    taxId: text(60),
    billingAddress: text(300),
    notes: text(2000),
    referredBy: text(120),
  })
  // Key count rather than "some value is set": sending `notes: ''` IS an edit
  // (it clears the note), and the optional text fields collapse '' to undefined
  // while parsing, so a value check would reject a deliberate clear.
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  });

export const listCustomersSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(customerStatuses).optional(),
  type: z.enum(customerTypes).optional(),
  search: z
    .string()
    .trim()
    .min(2, 'Search term must be at least 2 characters.')
    .max(120)
    .optional(),
});
