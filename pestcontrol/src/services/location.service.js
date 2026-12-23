import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { assertCustomerScope } from '../middleware/auth.js';
import { paginate } from '../utils/pagination.js';
import { logAudit } from './audit.service.js';
import { UPCOMING_JOB_STATUSES } from './customer.service.js';

/**
 * Locations service - the service sites we travel to.
 *
 * There is no DELETE route and no delete function. Jobs and invoices reference a
 * Location with onDelete: Restrict precisely because a site that appears on an
 * invoice or a job history must survive: deleting it would break the record of
 * work the customer is being billed for, and re-creating it would hand the same
 * address a new identity, splitting its pest history in two. A site that is
 * swept, sold or consolidated is switched to status INACTIVE, which takes it out
 * of scheduling and off the active lists while every past visit stays readable.
 */

/**
 * The full site record. The customer stub and the two counts ride along because
 * a location is never looked at on its own: the caller needs "whose site is
 * this" and "how much has happened here" in the same breath.
 */
const LOCATION_SELECT = {
  id: true,
  customerId: true,
  label: true,
  type: true,
  status: true,
  addressLine1: true,
  addressLine2: true,
  city: true,
  state: true,
  postalCode: true,
  country: true,
  latitude: true,
  longitude: true,
  accessNotes: true,
  siteContactName: true,
  siteContactPhone: true,
  isPrimary: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, code: true, name: true, phone: true } },
  _count: { select: { jobs: true, complaints: true } },
};

/** One line per visit for the per-site list. */
const LOCATION_JOB_SELECT = {
  id: true,
  reference: true,
  scheduledDate: true,
  status: true,
  serviceActivity: { select: { name: true } },
  assignedTechnician: { select: { name: true } },
};

/**
 * The visit as the office needs it when a customer calls about a recurrence:
 * what was treated, how bad it was, who did it, and what the technician wrote
 * down. pestTypes is a list because a visit routinely covers more than one pest.
 */
const LOCATION_JOB_DETAIL_SELECT = {
  ...LOCATION_JOB_SELECT,
  pestTypes: { select: { severity: true, pestType: { select: { name: true } } } },
  serviceReport: {
    select: { summary: true, workPerformed: true, followUpRequired: true, createdAt: true },
  },
};

const LOCATION_COMPLAINT_SELECT = {
  id: true,
  reference: true,
  subject: true,
  category: true,
  priority: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
};

function locationNotFound() {
  return new AppError('Location not found.', { statusCode: 404, code: 'LOCATION_NOT_FOUND' });
}

/**
 * Load a site the caller is allowed to see, or 404.
 *
 * As with customers, a portal login that guesses another customer's site id gets
 * the same 404 as a nonexistent one: a 403 would confirm the site is real.
 */
async function findLocationOrFail(id, scope, select = LOCATION_SELECT) {
  const location = await prisma.location.findUnique({ where: { id }, select });
  if (!location || (scope && location.customerId !== scope)) throw locationNotFound();
  return location;
}

export async function listLocations(query, actor) {
  const scope = await assertCustomerScope(actor);

  const where = {
    // Scope wins over anything the caller sent. Undefined means "no filter",
    // which is what a staff user asking for every site in a city wants.
    customerId: scope ?? query.customerId,
    type: query.type,
    status: query.status,
    city: query.city ? { equals: query.city, mode: 'insensitive' } : undefined,
    isPrimary: query.isPrimary,
    ...(query.search
      ? {
          OR: [
            { label: { contains: query.search, mode: 'insensitive' } },
            { addressLine1: { contains: query.search, mode: 'insensitive' } },
            { city: { contains: query.search, mode: 'insensitive' } },
            // The customer name, because the way the office finds a site is
            // "show me Acme's places" long before it is "show me Plot 14".
            { customer: { name: { contains: query.search, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  return paginate(prisma.location, {
    where,
    page: query.page,
    limit: query.limit,
    // Primary site of each account first, then alphabetical, so a chain of shops
    // does not have to be hunted through the list.
    orderBy: [{ isPrimary: 'desc' }, { label: 'asc' }],
    select: LOCATION_SELECT,
  });
}

export async function getLocation(id, actor) {
  const scope = await assertCustomerScope(actor);
  return findLocationOrFail(id, scope);
}

export async function createLocation(data, actor, ip, userAgent) {
  const scope = await assertCustomerScope(actor);

  // Checked, not assumed: a site with no customer behind it is invisible to the
  // whole office, cannot be billed, and would break the scope of every future
  // read against it.
  const customer = await prisma.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true },
  });
  if (!customer || (scope && customer.id !== scope)) {
    throw new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
  }

  const location = await prisma.$transaction(async (tx) => {
    // Only one primary site per customer, and the old flag has to go in the same
    // transaction as the new row: two dispatchers saving a different head
    // office at the same moment would otherwise leave two sites flagged
    // primary and the account would have two addresses in the phone book.
    if (data.isPrimary) {
      await tx.location.updateMany({
        where: { customerId: customer.id, isPrimary: true },
        data: { isPrimary: false },
      });
    }
    return tx.location.create({ data, select: LOCATION_SELECT });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_LOCATION',
    resourceType: 'Location',
    resourceId: location.id,
    metadata: { customerId: customer.id, label: location.label, isPrimary: location.isPrimary },
    ipAddress: ip,
    userAgent,
  });

  return location;
}

export async function updateLocation(id, data, actor, ip, userAgent) {
  const scope = await assertCustomerScope(actor);
  const existing = await findLocationOrFail(id, scope, {
    id: true,
    customerId: true,
    status: true,
    isPrimary: true,
  });

  let location;
  if (data.isPrimary === true && !existing.isPrimary) {
    // A PATCH can promote a site too, so it runs the same transaction as
    // POST /:id/primary rather than setting the flag on its own - the invariant
    // has to hold on every path that can touch it, not just the one with a
    // dedicated endpoint.
    location = await promoteToPrimary(existing, data);
  } else if (data.status === 'INACTIVE' && existing.status !== 'INACTIVE') {
    location = await deactivateLocation(existing, data);
  } else {
    location = await prisma.location.update({
      where: { id: existing.id },
      data,
      select: LOCATION_SELECT,
    });
  }

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_LOCATION',
    resourceType: 'Location',
    resourceId: location.id,
    metadata: { changed: Object.keys(data) },
    ipAddress: ip,
    userAgent,
  });

  return location;
}

/**
 * Switch a site off.
 *
 * Refused while work is still booked against it. Closing a site with a visit
 * scheduled for tomorrow does not cancel the visit - the technician is sent to a
 * door the office has just told them is closed, and the job still has to be
 * re-dispatched by hand. Making the office move or cancel the outstanding jobs
 * first is the difference between a clean status change and a wasted trip.
 */
export async function deactivateLocation(location, data) {
  const pendingJobs = await prisma.job.count({
    where: {
      locationId: location.id,
      status: { in: UPCOMING_JOB_STATUSES },
      scheduledDate: { gte: new Date() },
    },
  });

  if (pendingJobs > 0) {
    throw new AppError(
      "Reschedule or cancel this location's upcoming jobs before deactivating it.",
      {
        statusCode: 409,
        code: 'LOCATION_HAS_PENDING_JOBS',
        details: { pendingJobs },
      },
    );
  }

  return prisma.location.update({
    where: { id: location.id },
    data: { ...data, status: 'INACTIVE' },
    select: LOCATION_SELECT,
  });
}

/**
 * Flag this site as the customer's main address, clearing the previous one.
 *
 * Both writes go in one transaction: the invariant "one primary per customer" is
 * kept by the database round trip itself rather than by a read-then-write in the
 * application, which two concurrent requests can interleave. Between the two
 * statements the customer briefly has no primary site, which is why they cannot
 * be two separate round trips.
 */
async function promoteToPrimary(location, data) {
  return prisma.$transaction(async (tx) => {
    await tx.location.updateMany({
      where: { customerId: location.customerId, isPrimary: true },
      data: { isPrimary: false },
    });
    return tx.location.update({
      where: { id: location.id },
      data: { ...data, isPrimary: true },
      select: LOCATION_SELECT,
    });
  });
}

export async function setPrimaryLocation(id, actor, ip, userAgent) {
  const scope = await assertCustomerScope(actor);
  const location = await findLocationOrFail(id, scope, { id: true, customerId: true });

  const updated = await promoteToPrimary(location, { isPrimary: true });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'SET_PRIMARY_LOCATION',
    resourceType: 'Location',
    resourceId: updated.id,
    // The customer is the object that changed shape, not just the row: another
    // site of theirs stopped being their main address.
    metadata: { customerId: location.customerId, isPrimary: true },
    ipAddress: ip,
    userAgent,
  });

  return updated;
}

/**
 * The pest-control history of one site.
 *
 * This is the screen the office reads when a customer says "the roaches are
 * back": what was found at the last visit, what was applied, and whether the
 * technician asked to come back. Capped at the 50 most recent because the
 * question is about now, and a branch treated weekly has thousands of rows to
 * page through for an answer that is always in the last handful.
 */
export async function locationHistory(id, actor) {
  const scope = await assertCustomerScope(actor);
  const location = await findLocationOrFail(id, scope);

  const jobs = await prisma.job.findMany({
    where: { locationId: location.id },
    orderBy: { scheduledDate: 'desc' },
    take: 50,
    select: LOCATION_JOB_DETAIL_SELECT,
  });

  return { location, jobs };
}

export async function locationJobs(id, actor, query) {
  const scope = await assertCustomerScope(actor);
  const location = await findLocationOrFail(id, scope, { id: true, customerId: true });

  return paginate(prisma.job, {
    // customerId as well as locationId: the site was already checked against
    // the caller's scope, and carrying the ownership filter into the query keeps
    // the pager from ever being able to read past it.
    where: { locationId: location.id, customerId: scope ?? location.customerId },
    page: query.page,
    limit: query.limit,
    orderBy: [{ scheduledDate: 'desc' }],
    select: LOCATION_JOB_SELECT,
  });
}

export async function locationComplaints(id, actor, query) {
  const scope = await assertCustomerScope(actor);
  const location = await findLocationOrFail(id, scope, { id: true, customerId: true });

  return paginate(prisma.complaint, {
    where: { locationId: location.id, customerId: scope ?? location.customerId },
    page: query.page,
    limit: query.limit,
    orderBy: [{ createdAt: 'desc' }],
    select: LOCATION_COMPLAINT_SELECT,
  });
}
