import { z } from 'zod';
import {
  text,
  requiredText,
  id,
  money,
  percent,
  isoDate,
  optionalIsoDate,
  paginationQuery,
} from './common.validators.js';

/**
 * Invoices and payments - the billing domain.
 *
 * Three things are deliberately absent from every schema in this file, because
 * accepting them from a client is how a ledger starts lying:
 *   - `number`      the invoice number is read out over the phone like every other
 *                   human reference, so the service mints it with
 *                   createWithReference (INV-2026-0001).
 *   - `amountPaid` / `balance` / `status`  DERIVED values. They are recomputed
 *                   inside the same transaction that writes the Payment rows and
 *                   are never taken from a request body.
 *   - the job's charge  a Job carries the chargeAmount agreed at booking (from
 *                   the activity price or the contract rate). When an invoice is
 *                   raised from a job, that amount is the invoice, whatever the
 *                   request body says.
 *
 * The money helpers (`money`, `percent`) validate only. All arithmetic happens in
 * the service with Prisma.Decimal, because a float that has touched a tax figure
 * is already wrong.
 */

const INVOICE_STATUSES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID'];
const PAYMENT_METHODS = ['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CARD', 'CREDIT'];

/**
 * Query strings arrive as text, so a boolean filter has to understand "true" and
 * "false" as well as a real boolean. z.stringbool() parses the text form, and the
 * union keeps a JSON body working against the same schema.
 *
 * NOT z.coerce.boolean(): Boolean('false') === true, so every `?overdue=false`
 * would silently return the overdue screen.
 */
const queryFlag = z.union([z.stringbool(), z.boolean()]);

/**
 * A manual invoice for an ad-hoc job.
 *
 * `subtotal` defaults to 0 because it is ignored whenever `jobId` is present -
 * the job's own chargeAmount wins. It exists for the rarer invoice the office
 * writes by hand (a call-out fee, a stand-alone trap replacement).
 */
export const createInvoiceSchema = z
  .object({
    customerId: id,
    locationId: id.optional(),
    // Raising an invoice for a specific completed visit. The service checks that
    // the job belongs to this customer, is COMPLETED and is not already billed.
    jobId: id.optional(),
    subtotal: money.default(0),
    discount: money.default(0),
    // Left optional on purpose: the server falls back to env.billing.defaultTaxRate
    // so the office's VAT rate is a configuration change, not a per-invoice
    // decision, and a forgotten field cannot mean "0% VAT".
    taxRate: percent.optional(),
    // A period invoice covers a run of contract visits, so the window travels
    // with the document and can be printed on it.
    periodStart: optionalIsoDate,
    periodEnd: optionalIsoDate,
    dueAt: optionalIsoDate,
    // Defaulted here rather than in the service only so the contract module and
    // this one cannot drift apart on currency; the service still falls back to
    // env.billing.defaultCurrency when the field is omitted.
    currency: text(8, 'Currency code must be at most 8 characters.').default('NGN'),
    notes: text(2000, 'Notes must be at most 2000 characters.'),
  })
  .refine((data) => !data.periodStart || !data.periodEnd || data.periodEnd > data.periodStart, {
    message: 'The end date must be after the start date.',
    path: ['periodEnd'],
  });

/**
 * Partial edit of a DRAFT.
 *
 * Hand-written `.optional()` on every field instead of `.partial()`: in zod 4
 * `.partial()` does not neutralize a `.default()`, so a partial patch would
 * silently write 0 into the discount. No `customerId`, no `jobId`, no `status` -
 * a draft is edited, not re-pointed at another visit.
 */
export const updateInvoiceSchema = z
  .object({
    discount: money.optional(),
    taxRate: percent.optional(),
    dueAt: optionalIsoDate,
    notes: text(2000, 'Notes must be at most 2000 characters.'),
    periodStart: optionalIsoDate,
    periodEnd: optionalIsoDate,
    locationId: id.optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: 'Provide at least one field to update.',
  })
  .refine((data) => !data.periodStart || !data.periodEnd || data.periodEnd > data.periodStart, {
    message: 'The end date must be after the start date.',
    path: ['periodEnd'],
  });

/**
 * Issue a draft. The body is optional because the common case is "issue it with
 * our standard terms" - the service then sets dueAt to 30 days out. Supplying
 * dueAt is the customer who negotiated a shorter credit period.
 */
export const issueInvoiceSchema = z.object({
  dueAt: optionalIsoDate,
});

/** Voiding cancels a document the customer may already hold, so it needs a why. */
export const voidInvoiceSchema = z.object({
  reason: requiredText(500, 'Reason must be at most 500 characters.'),
});

/**
 * One payment against an invoice.
 *
 * `amount` is validated here (money rejects negatives) and again in the service
 * (which refuses zero) because the service is the gate the re-read in the
 * transaction sits behind. `status` is absent: a payment row this endpoint writes
 * is COMPLETED - a PENDING or FAILED row is a bank reconciliation concern, not
 * something a cashier can assert.
 */
export const recordPaymentSchema = z
  .object({
    amount: money,
    method: z.enum(PAYMENT_METHODS),
    // Bank/MDA transaction id. The office searches for it during reconciliation,
    // which is why it is a first-class field and not a note.
    reference: text(120, 'Payment reference must be at most 120 characters.'),
    // Absent means "now"; supplied means a cheque dated earlier is being banked
    // today, and the ledger should show when the money actually arrived.
    paidAt: optionalIsoDate,
    notes: text(500, 'Notes must be at most 500 characters.'),
  })
  .refine((data) => data.amount > 0, {
    message: 'Payment amount must be greater than zero.',
    path: ['amount'],
  });

/**
 * "Bill this customer for everything we did in March."
 *
 * The dispatcher names a customer and a period; the service finds the completed,
 * unbilled, chargeable visits in that window and raises ONE period invoice. The
 * filters are optional narrowings for the office that bills one site or one
 * activity at a time.
 */
export const generateFromJobsSchema = z
  .object({
    customerId: id,
    periodStart: isoDate,
    periodEnd: isoDate,
    locationIds: z.array(id).max(50, 'A period invoice cannot span more than 50 sites.').optional(),
    serviceActivityIds: z
      .array(id)
      .max(50, 'A period invoice cannot span more than 50 service activities.')
      .optional(),
    taxRate: percent.optional(),
    dueAt: optionalIsoDate,
  })
  .refine((data) => data.periodEnd > data.periodStart, {
    message: 'The end date must be after the start date.',
    path: ['periodEnd'],
  });

export const listInvoicesSchema = z.object({
  ...paginationQuery,
  status: z.enum(INVOICE_STATUSES).optional(),
  customerId: id.optional(),
  locationId: id.optional(),
  // A filter on the debt, not on a status label: it is resolved against dueAt so
  // the arrears screen is right even if the overdue sweeper has not run yet.
  overdue: queryFlag.default(false),
  // Applied to createdAt, the date the office raised the document.
  from: optionalIsoDate,
  to: optionalIsoDate,
  // Matches `number`, the only text on an invoice anybody searches for.
  search: z.string().trim().min(2, 'Search term must be at least 2 characters.').max(60).optional(),
});
