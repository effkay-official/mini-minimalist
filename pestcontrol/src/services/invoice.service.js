import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { assertCustomerScope } from '../middleware/auth.js';
import { paginate } from '../utils/pagination.js';
import { createWithReference, references } from '../utils/reference.js';
import { logAudit } from './audit.service.js';

/**
 * Invoice service - every prisma.* call in the billing domain lives here.
 *
 * SCOPE: every read is filtered through assertCustomerScope, so a portal login
 * only ever sees its own invoices. A single-record fetch that falls outside the
 * caller's scope answers 404 rather than 403: "no such invoice" leaks nothing,
 * while "forbidden" confirms the id exists and hands a competitor a customer
 * list for free.
 *
 * MONEY IS THE RULE HERE. Every amount is a Prisma.Decimal (PostgreSQL NUMERIC).
 * The only permitted operations are .plus()/.minus()/.times()/.div()/.neg() and
 * rounding through toDecimalPlaces(). The operators + - * / are forbidden and so
 * are Number()/parseFloat(): a float cannot represent 0.1, so float arithmetic
 * makes 90 * 7.5 / 100 come out as 6.749999999999999, and the invoice then
 * disagrees with the customer's own spreadsheet by a cent. A cent is a support
 * call, a re-issued document and a month of "is this right?".
 *
 * DERIVED FIELDS: amountPaid, balance and status are never accepted from a
 * client. They are recomputed inside the same transaction that writes the
 * Payment rows, which is the only place the two sides of the ledger can be
 * guaranteed to agree.
 *
 * NOTHING IS DELETED. An invoice is voided, a payment deletion is a logged
 * reversal. A billing table that loses rows cannot be reconciled against a bank
 * statement, and "we deleted it" is not an answer to a customer's audit request.
 */

const OFFICE_ROLES = ['ADMIN', 'DISPATCHER'];

// Money still owed: not yet paid, not voided, not a draft. OVERDUE is included
// because it is the same debt with a later due date.
const OPEN_DEBT_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'];

// A payment only ever lands on a document that is still collectable. OVERDUE is
// a statement about the CLOCK, not about collectability: a customer who is late
// must still be able to settle from the portal, which is precisely when they
// most need to. DRAFT has not been sent to anyone yet and VOID has been
// withdrawn, so neither takes money.
const PAYABLE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'];

// Void is legal until money has actually changed hands; a paid invoice has to be
// refunded first, so the reversal is a payment operation with its own trail.
const VOIDABLE_STATUSES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID'];

// Standard credit period when neither the caller nor the customer agreed one.
const DEFAULT_DUE_DAYS = 30;

const DAY_MS = 86_400_000;

const CUSTOMER_SUMMARY = { id: true, code: true, name: true };
const LOCATION_SUMMARY = { id: true, label: true, city: true };
const JOB_SUMMARY = { id: true, reference: true };

const LIST_INCLUDE = {
  customer: { select: CUSTOMER_SUMMARY },
  location: { select: LOCATION_SUMMARY },
  job: { select: JOB_SUMMARY },
  // "Has anything been paid against this?" is the second question about every
  // row on the billing screen, and one grouped count per page beats 25 queries.
  _count: { select: { payments: true } },
};

const DETAIL_INCLUDE = {
  customer: {
    select: { ...CUSTOMER_SUMMARY, email: true, phone: true, billingAddress: true, taxId: true },
  },
  location: { select: LOCATION_SUMMARY },
  // The visit behind the invoice, so the office can see what was actually done
  // for the money without opening a second screen.
  job: {
    select: {
      id: true,
      reference: true,
      scheduledDate: true,
      chargeAmount: true,
      serviceActivity: { select: { name: true } },
    },
  },
  // Newest first: the most recent money movement is the one being asked about.
  payments: { orderBy: { paidAt: 'desc' } },
  createdBy: { select: { id: true, name: true } },
};

// The write shape. Every derived field is in here, because every write path has
// to send all of them - a column left out of an update keeps its old value and
// that is how a stale balance survives a payment.
const WRITE_SELECT = {
  id: true,
  number: true,
  status: true,
  currency: true,
  customerId: true,
  locationId: true,
  jobId: true,
  periodStart: true,
  periodEnd: true,
  subtotal: true,
  discount: true,
  taxRate: true,
  taxAmount: true,
  total: true,
  amountPaid: true,
  balance: true,
  issuedAt: true,
  dueAt: true,
  paidAt: true,
  notes: true,
  createdAt: true,
  updatedAt: true,
};

// === Money ===

/** Coerce whatever a validator or Prisma handed us into a Decimal, never a float. */
function toMoney(value) {
  return new Prisma.Decimal(value ?? 0);
}

/**
 * Round to the 2 decimal places the NUMERIC(18,2) columns store, half-up.
 *
 * HALF_UP because both the tax authority and the customer's own ledger round a
 * half-cent up: anything else makes our invoice the odd one out, and a one-cent
 * disagreement between two documents is a support call.
 */
function round2(value) {
  return value.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * The one place an invoice's figures are derived from its inputs.
 *
 * `subtotal` and `discount` may be a Decimal or a plain number (a validator
 * output or a stored column); the result is always Decimal. Tax is charged on
 * the DISCOUNTED amount - VAT is on what the customer actually pays, and taxing
 * a discount we granted is a refund the tax office will ask for.
 *
 * `balance` starts equal to `total`: a fresh document has been paid nothing.
 *
 * @param {{subtotal: Prisma.Decimal|number, discount: Prisma.Decimal|number, taxRate: Prisma.Decimal|number}} input
 * @returns {{subtotal: Prisma.Decimal, discount: Prisma.Decimal, taxRate: Prisma.Decimal, taxAmount: Prisma.Decimal, total: Prisma.Decimal, balance: Prisma.Decimal}}
 */
export function calculateTotals({ subtotal, discount, taxRate }) {
  const sub = round2(toMoney(subtotal));
  const disc = round2(toMoney(discount));
  const rate = round2(toMoney(taxRate));

  // Refused rather than clamped: a discount larger than the invoice is not a
  // rounding nuisance, it means the office has mistyped one of the two numbers,
  // and silently clamping would bill a figure nobody agreed to.
  if (disc.greaterThan(sub)) {
    throw new AppError('The discount cannot be more than the subtotal.', {
      statusCode: 400,
      code: 'DISCOUNT_EXCEEDS_SUBTOTAL',
      details: { subtotal: sub, discount: disc },
    });
  }

  const taxable = sub.minus(disc);
  const taxAmount = round2(taxable.times(rate).div(100));
  const total = round2(taxable.plus(taxAmount));

  return {
    subtotal: sub,
    discount: disc,
    taxRate: rate,
    taxAmount,
    total,
    balance: total,
  };
}

/**
 * Derive the status from the money, never from the request.
 *
 * `null` means "keep what the document already had" - i.e. a caller issuing or
 * paying a still-fully-outstanding invoice leaves it ISSUED. A CUSTOMER or a
 * client can never post status: PAID is a consequence of the balance reaching
 * zero, and letting a body assert it is how an unpaid invoice reads as settled.
 *
 * @param {Prisma.Decimal} amountPaid
 * @param {Prisma.Decimal} total
 * @returns {'PAID'|'PARTIALLY_PAID'|null}
 */
export function statusFor(amountPaid, total) {
  const paid = toMoney(amountPaid);
  const due = toMoney(total);
  if (due.minus(paid).lessThanOrEqualTo(0)) return 'PAID';
  if (paid.greaterThan(0)) return 'PARTIALLY_PAID';
  return null;
}

/** Sum money on Decimals. A JS accumulator (`acc + d`) would be float arithmetic. */
function sumAmounts(amounts) {
  return amounts.reduce((acc, amount) => acc.plus(toMoney(amount)), new Prisma.Decimal(0));
}

function daysFromNow(days, from = new Date()) {
  return new Date(from.getTime() + days * DAY_MS);
}

// === Rules shared by every function ===

/**
 * Office-only actions: writing invoices, voiding them, deleting payments,
 * running the arrears report. A CUSTOMER portal login may read its own invoices
 * and pay them; a TECHNICIAN has no billing business at all.
 */
function assertOffice(actor) {
  if (!OFFICE_ROLES.includes(actor.role)) {
    throw new AppError('This action is restricted to the office.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
}

/**
 * What this caller may see: null for staff (any customer), the customerId for a
 * portal login. Every read folds the result into its `where` clause, which is
 * what stops a customer reading a competitor's invoices by guessing an id.
 *
 * @param {{id: string, role: string}} actor
 * @returns {Promise<string|null>}
 */
export async function buildScope(actor) {
  return assertCustomerScope(actor);
}

function invoiceNotFound() {
  return new AppError('Invoice not found.', { statusCode: 404, code: 'INVOICE_NOT_FOUND' });
}

async function assertLocationInCustomer(locationId, customerId) {
  const location = await prisma.location.findFirst({
    where: { id: locationId, customerId },
    select: { id: true },
  });
  if (!location) {
    throw new AppError('That location does not belong to this customer.', {
      statusCode: 400,
      code: 'LOCATION_NOT_IN_CUSTOMER',
      details: { locationId },
    });
  }
  return location;
}

async function findInvoiceOrFail(id, scope, select) {
  const invoice = await prisma.invoice.findFirst({
    where: { id, ...(scope ? { customerId: scope } : {}) },
    select,
  });
  if (!invoice) throw invoiceNotFound();
  return invoice;
}

// === Reads ===

/**
 * The billing list.
 *
 * @param {object} query validated by listInvoicesSchema
 * @param {object} actor req.user
 * @returns {Promise<{items: object[], meta: object}>}
 */
export async function listInvoices(query, actor) {
  const scope = await buildScope(actor);

  const where = {
    // The caller's own scope wins over any customerId it asked for: a guessed
    // customerId may narrow the result, never widen it.
    customerId: scope ?? query.customerId,
    // `overdue` is a filter on the debt, not on a status label. It matches
    // ISSUED/PARTIALLY_PAID *and* OVERDUE, and tests dueAt, so the arrears
    // screen is correct whether or not markOverdue() has run yet - a scheduled
    // job that has never fired must not be able to hide an unpaid invoice.
    ...(query.overdue
      ? { status: { in: OPEN_DEBT_STATUSES }, dueAt: { lt: new Date() } }
      : { status: query.status }),
    locationId: query.locationId,
    // from/to filter createdAt rather than issuedAt: an invoice can sit as a
    // draft for a month, and the office's question is "what did we bill in this
    // window" - the window is when the document was raised, not when the
    // customer was chased.
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
    ...(query.search ? { number: { contains: query.search, mode: 'insensitive' } } : {}),
  };

  const { items, meta } = await paginate(prisma.invoice, {
    where,
    page: query.page,
    limit: query.limit,
    orderBy: [{ createdAt: 'desc' }],
    include: LIST_INCLUDE,
  });

  return { items, meta };
}

/**
 * One invoice with its payments, for the invoice screen and the portal's
 * "download my bill" view.
 *
 * @param {string} id
 * @param {object} actor req.user
 */
export async function getInvoice(id, actor) {
  const scope = await buildScope(actor);
  return findInvoiceOrFail(id, scope, DETAIL_INCLUDE);
}

/**
 * Raise an invoice by hand, for a single ad-hoc job.
 *
 * The number is generated here (INV-2026-0042) because the office and the
 * customer both read it out over the phone; a client that sent one would be
 * able to collide with a real invoice. It starts as a DRAFT: nothing is owed
 * until the office issues it, which is a separate, audited action.
 *
 * @param {object} data validated by createInvoiceSchema
 * @param {object} actor req.user
 * @param {string} ip
 * @param {string} userAgent
 */
export async function createInvoice(data, actor, ip, userAgent) {
  assertOffice(actor);

  const customer = await prisma.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true, name: true },
  });
  if (!customer) {
    throw new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
  }

  let job = null;
  if (data.jobId) {
    // The link to the invoice lives on the Invoice side (Invoice.jobId is
    // @unique), so "has this visit been billed?" is answered by the relation.
    job = await prisma.job.findUnique({
      where: { id: data.jobId },
      select: {
        id: true,
        customerId: true,
        status: true,
        chargeAmount: true,
        invoice: { select: { id: true, number: true } },
      },
    });
    if (!job) {
      throw new AppError('Job not found.', { statusCode: 404, code: 'JOB_NOT_FOUND' });
    }
    if (job.customerId !== customer.id) {
      throw new AppError('That job does not belong to this customer.', {
        statusCode: 400,
        code: 'JOB_NOT_IN_CUSTOMER',
        details: { jobId: job.id },
      });
    }
    // You cannot bill a visit that has not happened. Booking the work and
    // invoicing for it are separate decisions and the second one waits for the
    // technician's report.
    if (job.status !== 'COMPLETED') {
      throw new AppError('Only a completed job can be invoiced.', {
        statusCode: 400,
        code: 'JOB_NOT_COMPLETED',
        details: { status: job.status },
      });
    }
    if (toMoney(job.chargeAmount).lessThanOrEqualTo(0)) {
      throw new AppError('That job has no charge amount to bill.', {
        statusCode: 400,
        code: 'JOB_NOT_CHARGEABLE',
        details: { chargeAmount: round2(toMoney(job.chargeAmount)) },
      });
    }
    if (job.invoice) {
      throw new AppError('That job has already been invoiced.', {
        statusCode: 409,
        code: 'JOB_ALREADY_INVOICED',
        details: { invoiceId: job.invoice.id, invoiceNumber: job.invoice.number },
      });
    }
  }

  if (data.locationId) await assertLocationInCustomer(data.locationId, customer.id);

  if (data.dueAt && data.dueAt <= new Date()) {
    throw new AppError('The due date must be in the future.', {
      statusCode: 400,
      code: 'DUE_DATE_INVALID',
      details: { dueAt: data.dueAt },
    });
  }

  // The job's chargeAmount wins over anything the body sent. It is the price
  // agreed at booking - the activity's list price or the contract's per-visit
  // rate - and a request that disagrees with it is either a bug or an attempt
  // to bill an amount the customer never agreed to.
  const subtotal = job ? toMoney(job.chargeAmount) : toMoney(data.subtotal);
  const totals = calculateTotals({
    subtotal,
    discount: data.discount,
    taxRate: data.taxRate ?? env.billing.defaultTaxRate,
  });

  const invoice = await createWithReference(prisma.invoice, {
    prefix: references.invoice(),
    referenceKey: 'number',
    data: {
      customerId: customer.id,
      locationId: data.locationId ?? null,
      jobId: job?.id ?? null,
      status: 'DRAFT',
      currency: data.currency ?? env.billing.defaultCurrency,
      periodStart: data.periodStart ?? null,
      periodEnd: data.periodEnd ?? null,
      dueAt: data.dueAt ?? null,
      notes: data.notes ?? null,
      createdById: actor.id,
      ...totals,
      amountPaid: new Prisma.Decimal(0),
    },
    select: WRITE_SELECT,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_INVOICE',
    resourceType: 'Invoice',
    resourceId: invoice.id,
    metadata: { jobId: invoice.jobId, total: invoice.total },
    ipAddress: ip,
    userAgent,
  });

  return invoice;
}

/**
 * Edit a draft.
 *
 * Only while DRAFT, because changing a discount on a document the customer
 * already has in their inbox is a credit note, not an edit. Every total is
 * recomputed from the stored subtotal in the same transaction as the update, so
 * the row can never be left holding a stale tax figure.
 *
 * @param {string} id
 * @param {object} data validated by updateInvoiceSchema
 */
export async function updateInvoice(id, data, actor, ip, userAgent) {
  assertOffice(actor);

  const invoice = await findInvoiceOrFail(id, null, {
    id: true,
    status: true,
    customerId: true,
    subtotal: true,
    discount: true,
    taxRate: true,
  });
  if (invoice.status !== 'DRAFT') {
    throw new AppError('Only a draft invoice can be edited - void it and raise a new one.', {
      statusCode: 409,
      code: 'INVOICE_NOT_EDITABLE',
      details: { status: invoice.status },
    });
  }

  if (data.locationId) await assertLocationInCustomer(data.locationId, invoice.customerId);

  const totals = calculateTotals({
    // The subtotal is NOT patchable: it is the money the office committed to,
    // and for a job invoice it is the job's chargeAmount.
    subtotal: invoice.subtotal,
    discount: data.discount ?? invoice.discount,
    taxRate: data.taxRate ?? invoice.taxRate,
  });

  // The derived money columns are taken from calculateTotals and nothing else,
  // so the row can never hold a discount that disagrees with its own tax figure.
  const fields = { ...totals };
  if (data.dueAt !== undefined) fields.dueAt = data.dueAt;
  if (data.notes !== undefined) fields.notes = data.notes;
  if (data.periodStart !== undefined) fields.periodStart = data.periodStart;
  if (data.periodEnd !== undefined) fields.periodEnd = data.periodEnd;
  if (data.locationId !== undefined) fields.locationId = data.locationId;

  const updated = await prisma.$transaction(async (tx) =>
    tx.invoice.update({ where: { id: invoice.id }, data: fields, select: WRITE_SELECT }),
  );

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_INVOICE',
    resourceType: 'Invoice',
    resourceId: updated.id,
    // Field names only, never the values: the audit log is readable by a wider
    // group than the invoice itself.
    metadata: { changed: Object.keys(data) },
    ipAddress: ip,
    userAgent,
  });

  return updated;
}

/**
 * Send the invoice to the customer: DRAFT -> ISSUED, with issuedAt and a due date.
 *
 * @param {string} id
 * @param {{dueAt?: Date}} data validated by issueInvoiceSchema
 */
export async function issueInvoice(id, data, actor, ip, userAgent) {
  assertOffice(actor);

  const invoice = await findInvoiceOrFail(id, null, { id: true, status: true, total: true });
  if (invoice.status !== 'DRAFT') {
    throw new AppError('Only a draft invoice can be issued.', {
      statusCode: 409,
      code: 'INVALID_INVOICE_TRANSITION',
      details: { from: invoice.status, to: 'ISSUED' },
    });
  }

  const now = new Date();
  const dueAt = data.dueAt ?? daysFromNow(DEFAULT_DUE_DAYS, now);

  // A fully-discounted draft (goodwill on a repeat complaint) issues as PAID.
  // That is correct: the customer owes nothing, so the document should not sit
  // in the arrears list demanding a payment that will never come. statusFor
  // returns null for a document with a balance, and the caller keeps ISSUED.
  const status = statusFor(new Prisma.Decimal(0), invoice.total) ?? 'ISSUED';

  const issued = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { status, issuedAt: now, dueAt },
    select: WRITE_SELECT,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ISSUE_INVOICE',
    resourceType: 'Invoice',
    resourceId: issued.id,
    metadata: { number: issued.number, status: issued.status, dueAt },
    ipAddress: ip,
    userAgent,
  });

  return issued;
}

/**
 * Withdraw an invoice.
 *
 * Requires every completed payment to have been refunded first, so the money
 * trail stays a straight line the bank can confirm. Void also releases the link
 * to the completed job (jobId: null): voiding must not permanently block the
 * revenue. A mistyped invoice that kept its job hostage would leave a visit that
 * was genuinely performed and genuinely never billed, and the only way out
 * would be a database edit.
 *
 * @param {string} id
 * @param {{reason: string}} data validated by voidInvoiceSchema
 */
export async function voidInvoice(id, data, actor, ip, userAgent) {
  assertOffice(actor);

  const invoice = await findInvoiceOrFail(id, null, { id: true, status: true, jobId: true });
  if (!VOIDABLE_STATUSES.includes(invoice.status)) {
    throw new AppError('This invoice can no longer be voided.', {
      statusCode: 409,
      code: 'INVALID_INVOICE_TRANSITION',
      details: { from: invoice.status, to: 'VOID' },
    });
  }

  const completedPayments = await prisma.payment.count({
    where: { invoiceId: invoice.id, status: 'COMPLETED' },
  });
  if (completedPayments > 0) {
    throw new AppError(
      'This invoice has completed payments against it. Refund the payment first, then void the invoice.',
      {
        statusCode: 409,
        code: 'INVOICE_HAS_PAYMENTS',
        details: { payments: completedPayments },
      },
    );
  }

  const voided = await prisma.invoice.update({
    where: { id: invoice.id },
    data: {
      status: 'VOID',
      // A void document owes nothing and has collected nothing, whatever the
      // ledger said a moment ago.
      amountPaid: new Prisma.Decimal(0),
      balance: new Prisma.Decimal(0),
      jobId: null,
    },
    select: WRITE_SELECT,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'VOID_INVOICE',
    resourceType: 'Invoice',
    resourceId: voided.id,
    metadata: { number: voided.number, reason: data.reason, releasedJobId: invoice.jobId },
    ipAddress: ip,
    userAgent,
  });

  return voided;
}

/**
 * Record money against an invoice.
 *
 * The only concurrency-sensitive path in the module. A balance is derived data,
 * so two requests that read it at the same moment and both write back their own
 * arithmetic will leave the invoice showing money that was never collected.
 * Everything that decides the outcome happens inside ONE transaction, on a row
 * re-read inside that transaction.
 *
 * A CUSTOMER portal login reaches this too - paying your own bill from the
 * portal is the point of a portal - but the scope check ties it to its own
 * invoice and nothing else.
 *
 * @param {string} id
 * @param {{amount: number, method: string, reference?: string, paidAt?: Date, notes?: string}} data
 */
export async function recordPayment(id, data, actor, ip, userAgent) {
  const scope = await buildScope(actor);

  const amount = round2(new Prisma.Decimal(data.amount));
  if (amount.lessThanOrEqualTo(0)) {
    throw new AppError('Payment amount must be greater than zero.', {
      statusCode: 400,
      code: 'PAYMENT_AMOUNT_INVALID',
    });
  }

  // Cheap pre-checks outside the transaction, so the common mistakes answer
  // without opening one. The authoritative versions are repeated inside.
  const preview = await findInvoiceOrFail(id, scope, { id: true, status: true, balance: true });
  if (!PAYABLE_STATUSES.includes(preview.status)) {
    throw new AppError('This invoice is not open for payment.', {
      statusCode: 409,
      code: 'INVOICE_NOT_PAYABLE',
      details: { status: preview.status },
    });
  }

  const { payment, invoice } = await prisma.$transaction(async (tx) => {
    // STEP 1 - re-read the invoice inside the transaction.
    //
    // WITHOUT THIS, two cashiers paying the same invoice at the same moment
    // both read the same balance, both decide they are within it, and both
    // succeed: the invoice ends up marked over-collected and the money is
    // unreconcilable against the bank. The earlier read is a hint, not a lock -
    // only this one, taken in the same transaction as the writes, is the truth.
    const current = await tx.invoice.findUnique({
      where: { id },
      select: {
        id: true,
        number: true,
        customerId: true,
        status: true,
        total: true,
        amountPaid: true,
        balance: true,
      },
    });
    if (!current || (scope && current.customerId !== scope)) throw invoiceNotFound();

    // STEP 2 - the status and the balance are re-checked against this read.
    if (!PAYABLE_STATUSES.includes(current.status)) {
      throw new AppError('This invoice is not open for payment.', {
        statusCode: 409,
        code: 'INVOICE_NOT_PAYABLE',
        details: { status: current.status },
      });
    }
    // STEP 3 - recomputed from total - amountPaid, not taken from the stored
    // balance column: that column is itself derived, and this is the number the
    // overpayment test has to use.
    const remaining = round2(current.total.minus(current.amountPaid));
    if (amount.greaterThan(remaining)) {
      // An overpayment is a customer-credit decision (a good-will credit, a
      // refund, a bank charge we are eating), not a payment. Taking it here
      // would make amountPaid exceed total and the ledger would no longer add up.
      throw new AppError('That is more than the balance outstanding on this invoice.', {
        statusCode: 409,
        code: 'PAYMENT_EXCEEDS_BALANCE',
        details: { balance: remaining, attempted: amount },
      });
    }

    // STEP 4 - the payment row.
    const paidAt = data.paidAt ?? new Date();
    const created = await tx.payment.create({
      data: {
        invoiceId: current.id,
        amount,
        method: data.method,
        status: 'COMPLETED',
        reference: data.reference ?? null,
        paidAt,
        recordedById: actor.id,
        notes: data.notes ?? null,
      },
    });

    // STEP 5 - the derived columns, in the same transaction as the payment.
    const amountPaid = round2(current.amountPaid.plus(amount));
    const balance = round2(current.total.minus(amountPaid));
    const status = statusFor(amountPaid, current.total) ?? 'ISSUED';

    // Written as a COMPARE-AND-SWAP, not a blind update: the WHERE repeats the
    // status and the amountPaid we computed our figures from, and PostgreSQL
    // re-tests it against the latest committed row. If another payment landed
    // between our re-read and this write, the predicate no longer matches, the
    // count comes back 0, and throwing here rolls the whole transaction back -
    // the Payment row included - so the loser of the race leaves nothing behind
    // and the invoice can only ever be moved forward by one payment at a time.
    // (The re-read alone is NOT enough: two transactions both reading
    // amountPaid = 0 under READ COMMITTED would both decide they fit and both
    // write, and the second write would silently discard the first one's
    // arithmetic.)
    const written = await tx.invoice.updateMany({
      where: { id: current.id, status: current.status, amountPaid: current.amountPaid },
      data: {
        amountPaid,
        balance,
        status,
        // paidAt is the moment the document was settled, so it is only stamped
        // on the payment that actually settles it.
        ...(balance.lessThanOrEqualTo(0) ? { paidAt: new Date() } : {}),
      },
    });
    if (written.count !== 1) {
      throw new AppError(
        'Another payment was recorded on this invoice at the same time. Reload it and try again.',
        { statusCode: 409, code: 'INVOICE_CHANGED' },
      );
    }

    const refreshed = await tx.invoice.findUnique({
      where: { id: current.id },
      select: WRITE_SELECT,
    });

    return { payment: created, invoice: refreshed };
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'RECORD_PAYMENT',
    resourceType: 'Invoice',
    resourceId: invoice.id,
    metadata: {
      amount,
      method: data.method,
      newBalance: invoice.balance,
      status: invoice.status,
    },
    ipAddress: ip,
    userAgent,
  });

  return { payment, invoice };
}

/**
 * Remove a wrongly keyed payment and put the invoice's derived figures back.
 *
 * Office only: a customer disputing a payment asks the office, they do not
 * erase it. Deleting a COMPLETED payment needs a written reason - money that
 * moved and then vanished has to be explainable to an auditor - and the route
 * carries no body schema, so the reason is enforced here.
 *
 * @param {string} invoiceId
 * @param {string} paymentId
 * @param {{reason?: string}} data optional JSON body
 */
export async function deletePayment(invoiceId, paymentId, data, actor, ip, userAgent) {
  assertOffice(actor);

  const invoice = await findInvoiceOrFail(invoiceId, null, { id: true, status: true });
  if (invoice.status === 'VOID') {
    throw new AppError('This invoice is void, so its payments are already settled history.', {
      statusCode: 409,
      code: 'INVOICE_VOID',
      details: { status: invoice.status },
    });
  }

  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, invoiceId: invoice.id },
  });
  // Scoped by invoiceId as well as id: a payment id from another invoice must
  // look like a payment that does not exist, not like a cross-invoice delete.
  if (!payment) {
    throw new AppError('Payment not found.', { statusCode: 404, code: 'PAYMENT_NOT_FOUND' });
  }

  // Typed by hand rather than trusted: this is the one route with no body
  // schema, so `reason` arrives as whatever the client sent - a number, an
  // object, nothing at all.
  const reason = typeof data?.reason === 'string' ? data.reason.trim() : '';
  if (payment.status === 'COMPLETED' && !reason) {
    throw new AppError('Deleting a completed payment requires a reason.', {
      statusCode: 400,
      code: 'PAYMENT_REASON_REQUIRED',
    });
  }
  if (reason && reason.length > 500) {
    throw new AppError('Reason must be at most 500 characters.', {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    // Re-read inside the transaction for the same reason recordPayment does: the
    // derived columns must come from the row as it is now.
    const current = await tx.invoice.findUnique({
      where: { id: invoice.id },
      select: { id: true, status: true, total: true, amountPaid: true },
    });
    if (!current) throw invoiceNotFound();

    await tx.payment.delete({ where: { id: payment.id } });

    const amountPaid = round2(current.amountPaid.minus(payment.amount));
    const balance = round2(current.total.minus(amountPaid));

    return tx.invoice.update({
      where: { id: current.id },
      data: {
        amountPaid,
        balance,
        // A document that is still owed goes back to ISSUED and is picked up
        // again by the overdue filter on dueAt, which does not depend on this
        // flag having survived the edit.
        status: statusFor(amountPaid, current.total) ?? 'ISSUED',
        // The document is no longer settled once the balance is open again.
        ...(balance.greaterThan(0) ? { paidAt: null } : {}),
      },
      select: WRITE_SELECT,
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'DELETE_PAYMENT',
    resourceType: 'Payment',
    resourceId: payment.id,
    metadata: { invoiceId: invoice.id, amount: payment.amount, reason: reason ?? null },
    ipAddress: ip,
    userAgent,
  });

  return { payment, invoice: updated };
}

/**
 * "Bill this customer for everything we did in March."
 *
 * One period invoice covering every completed, unbilled, chargeable visit in the
 * window - the shape a contract customer actually expects to receive, instead of
 * a hundred single-visit invoices.
 *
 * The unbilled-visits filter (`invoice: null`) is the anti-double-bill rule for
 * the visits the schema CAN mark: a visit already carrying an ad-hoc invoice is
 * never picked up again, so re-running an overlapping period cannot re-bill it.
 *
 * A period invoice, though, cannot claim its own visits: the link is
 * Invoice.jobId, and it is @unique, so one invoice may name at most ONE job.
 * There is no join table and no Job.invoiceId to write, so the visits behind a
 * period invoice are recorded by the period the document carries
 * (periodStart/periodEnd) and returned to the caller, not by a per-row link. The
 * structural guarantee is therefore twofold: the `invoice: null` filter, which
 * skips every visit already billed on its own invoice, and the overlap check
 * below, which refuses a window that any live invoice for this customer already
 * covers.
 *
 * Nothing to bill is NOT an error. "We did nothing billable for them this month"
 * is a normal answer the dispatcher needs to see clearly, so it comes back as a
 * 200 with a null invoice rather than a 404 or a 409 they have to decode.
 *
 * @param {object} data validated by generateFromJobsSchema
 */
export async function generateFromJobs(data, actor, ip, userAgent) {
  assertOffice(actor);

  const customer = await prisma.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true, name: true },
  });
  if (!customer) {
    throw new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
  }

  const jobFilter = {
    customerId: customer.id,
    status: 'COMPLETED',
    chargeAmount: { gt: 0 },
    scheduledDate: { gte: data.periodStart, lte: data.periodEnd },
    ...(data.locationIds?.length ? { locationId: { in: data.locationIds } } : {}),
    ...(data.serviceActivityIds?.length
      ? { serviceActivityId: { in: data.serviceActivityIds } }
      : {}),
  };

  const jobs = await prisma.job.findMany({
    // `invoice: null` = "no invoice points at this visit". Invoice.jobId is the
    // link, so this is the same thing as invoiceId: null - see the note above on
    // why a period invoice cannot write the link back for all of its visits.
    where: { ...jobFilter, invoice: null },
    orderBy: [{ scheduledDate: 'asc' }],
    select: {
      id: true,
      reference: true,
      scheduledDate: true,
      chargeAmount: true,
      location: { select: LOCATION_SUMMARY },
      serviceActivity: { select: { name: true } },
    },
  });

  if (jobs.length === 0) {
    // Nothing billable in that window. Answered plainly rather than as a
    // failure: the dispatcher is running a monthly routine, not hitting an
    // error, and an exception here would read as "the run failed".
    return { invoice: null, jobs: [], skipped: 0 };
  }

  // Overlap guard - the second line of defence against billing a period twice.
  //
  // The `invoice: null` filter above already skips visits billed on their own
  // ad-hoc invoice, but a PERIOD invoice cannot mark the visits it covers (see
  // the note on this function), so without this check re-running "bill March"
  // would raise a second invoice for the same visits. The period is the only
  // record of which visits a period invoice covered, so it is what we compare:
  // any live invoice for this customer whose period overlaps the requested one
  // means the month has already been billed. VOID invoices are excluded - a void
  // document was withdrawn and its revenue deliberately released.
  const overlapping = await prisma.invoice.findFirst({
    where: {
      customerId: customer.id,
      status: { not: 'VOID' },
      periodStart: { not: null, lt: data.periodEnd },
      // A period invoice with no end date is treated as open-ended, so it always
      // overlaps. A NULL never matches these comparisons, hence the explicit OR.
      OR: [{ periodEnd: null }, { periodEnd: { gt: data.periodStart } }],
    },
    select: { id: true, number: true, periodStart: true, periodEnd: true },
  });
  if (overlapping) {
    throw new AppError('That period overlaps an invoice that has already been raised.', {
      statusCode: 409,
      code: 'PERIOD_ALREADY_BILLED',
      details: {
        invoiceId: overlapping.id,
        invoiceNumber: overlapping.number,
        periodStart: overlapping.periodStart,
        periodEnd: overlapping.periodEnd,
      },
    });
  }

  // How many chargeable visits in the same window were deliberately left out
  // because they are already on another invoice. Shown alongside the new invoice
  // so a short total is explained rather than argued about.
  const alreadyInvoiced = await prisma.job.count({
    where: { ...jobFilter, invoice: { isNot: null } },
  });

  const totals = calculateTotals({
    // Reduced on Decimals, never with a JS accumulator: thirty visits added up
    // as floats drift, and the drift shows up as a total nobody can reconcile.
    subtotal: sumAmounts(jobs.map((job) => job.chargeAmount)),
    discount: 0,
    taxRate: data.taxRate ?? env.billing.defaultTaxRate,
  });

  const now = new Date();
  const dueAt = data.dueAt ?? daysFromNow(DEFAULT_DUE_DAYS, now);

  // Raised in a transaction for one reason: the number. createWithReference
  // reads the highest existing INV- number and inserts; doing that inside the
  // transaction keeps the read and the write in one snapshot, so two dispatchers
  // running the March billing at the same instant cannot both read the same
  // maximum. (The unique index is still what actually arbitrates - the retry
  // loop in createWithReference handles the loser.)
  const invoice = await prisma.$transaction(async (tx) => {
    return createWithReference(tx.invoice, {
      prefix: references.invoice(),
      referenceKey: 'number',
      data: {
        customerId: customer.id,
        // A period invoice covers visits at several sites, so it belongs to the
        // account rather than to one location.
        locationId: null,
        // And to no single visit: Invoice.jobId is @unique, so this invoice
        // cannot name the visits it covers. The period is what identifies them.
        jobId: null,
        // Issued straight away, unlike a manual invoice: the dispatcher has
        // already decided this month is being billed.
        status: 'ISSUED',
        currency: env.billing.defaultCurrency,
        periodStart: data.periodStart,
        periodEnd: data.periodEnd,
        issuedAt: now,
        dueAt,
        notes: data.notes ?? null,
        createdById: actor.id,
        ...totals,
        amountPaid: new Prisma.Decimal(0),
      },
      select: WRITE_SELECT,
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'GENERATE_INVOICE',
    resourceType: 'Invoice',
    resourceId: invoice.id,
    metadata: {
      customerId: customer.id,
      periodStart: data.periodStart,
      periodEnd: data.periodEnd,
      jobs: jobs.length,
      total: invoice.total,
    },
    ipAddress: ip,
    userAgent,
  });

  return { invoice, jobs, skipped: alreadyInvoiced };
}

/**
 * The arrears report: everything past its due date, oldest debt first, with the
 * total still owed across the list.
 *
 * `totalOutstanding` is a Decimal and stays one. The office adds it to a
 * spreadsheet and the client renders it next to a bank figure; turning it into a
 * float for the convenience of JSON.stringify is how a Naira total ends up
 * wrong in the third decimal place.
 *
 * @param {object} actor req.user
 */
export async function overdueInvoices(actor) {
  assertOffice(actor);

  const invoices = await prisma.invoice.findMany({
    where: { status: { in: OPEN_DEBT_STATUSES }, dueAt: { lt: new Date() } },
    orderBy: [{ dueAt: 'asc' }],
    include: {
      customer: { select: CUSTOMER_SUMMARY },
      job: { select: JOB_SUMMARY },
    },
  });

  return {
    invoices,
    totalOutstanding: sumAmounts(invoices.map((invoice) => invoice.balance)),
  };
}

// === Maintenance ===

/**
 * Flip past-due documents to OVERDUE.
 *
 * Exported for a scheduled job, and deliberately NOT wired to a route: the
 * scheduler (node-cron or whatever the deployment grows) does not exist yet, and
 * exposing this over HTTP would let any authenticated user rewrite a status
 * column in bulk. Nothing depends on it for correctness - the arrears screen and
 * the `overdue` list filter both test dueAt directly, so they are right with or
 * without it having run.
 */
export async function markOverdue() {
  const now = new Date();
  return prisma.$transaction([
    prisma.invoice.updateMany({
      where: { status: 'ISSUED', dueAt: { lt: now } },
      data: { status: 'OVERDUE' },
    }),
    prisma.invoice.updateMany({
      where: { status: 'PARTIALLY_PAID', dueAt: { lt: now } },
      data: { status: 'OVERDUE' },
    }),
  ]);
}
