import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { assertCustomerScope } from '../middleware/auth.js';
import { paginate } from '../utils/pagination.js';
import { createWithReference, references } from '../utils/reference.js';
import { logAudit } from './audit.service.js';

/**
 * Customers service - every prisma call in the customer domain lives here.
 *
 * Deletion is not a thing in this domain and there is no DELETE route: a
 * Customer that has ever had a Job, a Complaint or an Invoice is referenced by
 * those rows for good, so removing it would either orphan the operational record
 * or cascade it away with the invoices. A customer that leaves is moved to
 * status CHURNED by a PATCH, which keeps the history readable and the account
 * stop appearing in the active lists.
 */

/**
 * Booked but not yet done. This is the dispatcher's open board, so the same
 * three statuses decide what "the next visit" is and which sites cannot be
 * switched off. Exported because the location service needs the identical list
 * to decide whether a site still has work against it - a second copy of this
 * array would eventually disagree with this one.
 */
export const UPCOMING_JOB_STATUSES = ['SCHEDULED', 'DISPATCHED', 'EN_ROUTE'];

// A complaint stops being live work for the complaint desk at these three
// states; everything else is still somebody's open problem.
const CLOSED_COMPLAINT_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED'];

// Money still owed. A DRAFT invoice is not yet a debt, and a PAID or VOID one is
// not one either, so neither belongs in the outstanding figure.
const OUTSTANDING_INVOICE_STATUSES = ['ISSUED', 'PARTIALLY_PAID', 'OVERDUE'];

/**
 * The office list view. The related counts ride along because the first question
 * about any account is "how much history does it have?" - locations, work done,
 * complaints raised and money billed - and four extra round trips per row on a
 * 25-row page is four times the latency for numbers nobody scrolls back for.
 */
const CUSTOMER_LIST_SELECT = {
  id: true,
  code: true,
  name: true,
  type: true,
  status: true,
  contactName: true,
  email: true,
  phone: true,
  phoneAlt: true,
  taxId: true,
  createdAt: true,
  _count: { select: { locations: true, jobs: true, complaints: true, invoices: true } },
};

const CUSTOMER_DETAIL_SELECT = {
  ...CUSTOMER_LIST_SELECT,
  billingAddress: true,
  notes: true,
  referredBy: true,
  updatedAt: true,
  contracts: {
    orderBy: { startDate: 'desc' },
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
      startDate: true,
      endDate: true,
      frequency: true,
    },
  },
  // Primary site first: it is the address the office quotes back to the customer
  // and the default on a new booking.
  locations: {
    orderBy: [{ isPrimary: 'desc' }, { label: 'asc' }],
    select: { id: true, label: true, type: true, status: true, city: true, isPrimary: true },
  },
};

function customerNotFound() {
  return new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
}

/**
 * Load a customer the caller is allowed to see, or 404.
 *
 * A portal login asking for somebody else's id gets the same 404 as a made-up
 * one on purpose: a 403 ("forbidden, but it exists") is free confirmation that
 * a competitor's account is real, and confirming existence is the only thing the
 * scope check has to avoid leaking.
 */
async function findCustomerOrFail(id, scope, select) {
  const customer = await prisma.customer.findUnique({ where: { id }, select });
  if (!customer || (scope && customer.id !== scope)) throw customerNotFound();
  return customer;
}

export async function listCustomers(query, actor) {
  const scope = await assertCustomerScope(actor);

  const where = {
    // Narrowed to the caller's own account for a portal login. Spread
    // conditionally because id: null would be a real filter matching nothing,
    // not the "no filter" we mean by staff.
    ...(scope ? { id: scope } : {}),
    status: query.status,
    type: query.type,
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
            // The code is searchable because the office has it on a printed
            // quote in front of them and types it straight into the search box.
            { code: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  return paginate(prisma.customer, {
    where,
    page: query.page,
    limit: query.limit,
    orderBy: [{ name: 'asc' }],
    select: CUSTOMER_LIST_SELECT,
  });
}

export async function getCustomer(id, actor) {
  const scope = await assertCustomerScope(actor);
  return findCustomerOrFail(id, scope, CUSTOMER_DETAIL_SELECT);
}

/**
 * Open a new account. The only caller-supplied fields are the ones the office
 * actually types; `code` is minted here by createWithReference from the highest
 * existing one, so it is sequential, zero-padded and collision-proof under two
 * dispatchers saving at the same instant.
 */
export async function createCustomer(data, actor, ip, userAgent) {
  const customer = await createWithReference(prisma.customer, {
    prefix: references.customer(),
    referenceKey: 'code',
    data,
    select: CUSTOMER_DETAIL_SELECT,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_CUSTOMER',
    resourceType: 'Customer',
    resourceId: customer.id,
    metadata: { code: customer.code, type: customer.type, status: customer.status },
    ipAddress: ip,
    userAgent,
  });

  return customer;
}

export async function updateCustomer(id, data, actor, ip, userAgent) {
  const scope = await assertCustomerScope(actor);
  const existing = await findCustomerOrFail(id, scope, { id: true });

  const customer = await prisma.customer.update({
    where: { id: existing.id },
    data,
    select: CUSTOMER_DETAIL_SELECT,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_CUSTOMER',
    resourceType: 'Customer',
    resourceId: customer.id,
    // Field names only, never the values: a PATCH carries the customer's tax id
    // and bank details, and the audit log is readable by a wider group than the
    // account screen is.
    metadata: { changed: Object.keys(data) },
    ipAddress: ip,
    userAgent,
  });

  return customer;
}

/**
 * Everything the customer screen shows above the tabs, in one round trip.
 *
 * Six independent reads, so they run concurrently rather than in sequence: this
 * screen is the first thing the office opens on an inbound call.
 */
export async function customerSummary(id, actor) {
  const scope = await assertCustomerScope(actor);
  const customer = await findCustomerOrFail(id, scope, {
    id: true,
    code: true,
    name: true,
    status: true,
  });

  const [locations, groupedJobs, openComplaints, outstanding, nextJob] = await Promise.all([
    prisma.location.count({ where: { customerId: customer.id } }),
    // Grouped rather than one count per status: eight statuses would be eight
    // round trips to fill in one card.
    prisma.job.groupBy({
      by: ['status'],
      where: { customerId: customer.id },
      _count: { _all: true },
    }),
    prisma.complaint.count({
      where: { customerId: customer.id, status: { notIn: CLOSED_COMPLAINT_STATUSES } },
    }),
    prisma.invoice.aggregate({
      where: { customerId: customer.id, status: { in: OUTSTANDING_INVOICE_STATUSES } },
      _sum: { balance: true },
    }),
    // No lower bound on the date: a visit booked for this morning that was never
    // dispatched is still the next thing the office has to chase, and hiding it
    // behind a "gte now" filter would let a missed visit sit unnoticed.
    prisma.job.findFirst({
      where: { customerId: customer.id, status: { in: UPCOMING_JOB_STATUSES } },
      orderBy: { scheduledDate: 'asc' },
      select: {
        reference: true,
        scheduledDate: true,
        serviceActivity: { select: { name: true } },
      },
    }),
  ]);

  const jobsByStatus = {};
  let totalJobs = 0;
  for (const row of groupedJobs) {
    jobsByStatus[row.status] = row._count._all;
    totalJobs += row._count._all;
  }

  return {
    customer: {
      id: customer.id,
      code: customer.code,
      name: customer.name,
      status: customer.status,
    },
    locations,
    jobs: { total: totalJobs, byStatus: jobsByStatus },
    openComplaints,
    // Decimal, never Number(): this is NUMERIC(18,2) money and must not be
    // rounded through a float on its way to the client.
    outstandingBalance: outstanding._sum.balance ?? new Prisma.Decimal(0),
    nextJob,
  };
}
