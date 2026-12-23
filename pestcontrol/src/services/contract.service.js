import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { assertCustomerScope } from '../middleware/auth.js';
import { AppError } from '../errors/AppError.js';
import { paginate } from '../utils/pagination.js';
import { createWithReference, references } from '../utils/reference.js';
import { logAudit } from './audit.service.js';

/**
 * Contract service - the recurring schedule a customer is served on.
 *
 * SCOPE: every read is filtered through assertCustomerScope, so a portal login
 * can only ever see its own agreements. A single-record fetch that falls outside
 * the caller's scope answers 404 rather than 403: "no such contract" leaks
 * nothing, "forbidden" confirms the id exists.
 *
 * MONEY: pricePerVisit is NUMERIC. Input is converted with Prisma.Decimal on the
 * way in and never touched with float arithmetic - a contract rate that drifts
 * by a cent per visit is a real invoice dispute.
 *
 * JOB GENERATION lives in the jobs module: creating the actual Job rows from a
 * contract's frequency is that module's job (it owns Job.reference, source and
 * assignment history). Nothing here generates visits; this module owns the
 * agreement those visits come from.
 */

// A contract ending inside this window is "expiring" - the renewal desk's list.
const EXPIRY_WINDOW_DAYS = 30;

const EDITABLE_STATUSES = ['DRAFT', 'ACTIVE'];
const CANCELLABLE_STATUSES = ['DRAFT', 'ACTIVE', 'SUSPENDED'];
const UPCOMING_JOB_STATUSES = ['SCHEDULED', 'DISPATCHED', 'EN_ROUTE'];
const UPCOMING_JOB_LIMIT = 5;

const CUSTOMER_SUMMARY = { id: true, code: true, name: true };
const ACTIVITY_SUMMARY = { id: true, code: true, name: true };

const LIST_INCLUDE = {
  customer: { select: CUSTOMER_SUMMARY },
  serviceActivity: { select: ACTIVITY_SUMMARY },
  _count: { select: { locations: true, jobs: true } },
};

const DETAIL_INCLUDE = {
  customer: {
    select: { ...CUSTOMER_SUMMARY, status: true, contactName: true, email: true, phone: true },
  },
  serviceActivity: {
    select: { ...ACTIVITY_SUMMARY, defaultDurationMinutes: true, requiresCertification: true },
  },
  locations: {
    include: {
      location: {
        select: {
          id: true,
          label: true,
          type: true,
          status: true,
          addressLine1: true,
          city: true,
          state: true,
          isPrimary: true,
          accessNotes: true,
          siteContactName: true,
          siteContactPhone: true,
        },
      },
    },
    // Sites are read in the order the field team walks them.
    orderBy: { location: { label: 'asc' } },
  },
  pests: {
    include: {
      pestType: {
        select: { id: true, code: true, name: true, defaultSeverity: true, isPublicHealth: true },
      },
    },
  },
  _count: { select: { jobs: true } },
};

const UPCOMING_JOB_INCLUDE = {
  location: { select: { id: true, label: true } },
  assignedTechnician: { select: { id: true, name: true } },
};

/**
 * Every site on a contract must belong to the customer who signed it. One
 * foreign locationId would schedule visits to a site we have no agreement for,
 * so the offending ids are named back to the caller. Returns the de-duplicated
 * list, ready for a createMany.
 */
async function assertLocationsOwnedByCustomer(locationIds, customerId) {
  const unique = [...new Set(locationIds)];
  const owned = await prisma.location.findMany({
    where: { id: { in: unique }, customerId },
    select: { id: true },
  });
  const ownedIds = new Set(owned.map((location) => location.id));
  const offending = unique.filter((locationId) => !ownedIds.has(locationId));

  if (offending.length > 0) {
    throw new AppError('Some of those locations do not belong to this customer.', {
      statusCode: 400,
      code: 'LOCATION_NOT_IN_CUSTOMER',
      details: { locationIds: offending },
    });
  }
  return unique;
}

/** The pest scope is optional, but a stale id must not become a foreign-key error. */
async function assertPestTypesExist(pestTypeIds) {
  if (!pestTypeIds?.length) return [];

  const unique = [...new Set(pestTypeIds)];
  const found = await prisma.pestType.findMany({
    where: { id: { in: unique } },
    select: { id: true },
  });
  const foundIds = new Set(found.map((pest) => pest.id));
  const missing = unique.filter((pestTypeId) => !foundIds.has(pestTypeId));

  if (missing.length > 0) {
    throw new AppError('Some of those pests do not exist.', {
      statusCode: 400,
      code: 'PEST_TYPE_NOT_FOUND',
      details: { pestTypeIds: missing },
    });
  }
  return unique;
}

export async function listContracts(query, actor) {
  const scope = await assertCustomerScope(actor);

  const where = {
    // A portal login's own filter wins over anything it asked for: a guessed
    // customerId can narrow the result, never widen it.
    customerId: scope ?? query.customerId,
    // `expiring` is a status filter as much as a date filter, so asking for
    // expiring contracts and a different status at once means expiring.
    ...(query.expiring
      ? {
          status: 'ACTIVE',
          endDate: { not: null, lte: new Date(Date.now() + EXPIRY_WINDOW_DAYS * 86_400_000) },
        }
      : { status: query.status }),
    frequency: query.frequency,
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { code: { equals: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const { items, meta } = await paginate(prisma.contract, {
    where,
    page: query.page,
    limit: query.limit,
    orderBy: [{ startDate: 'desc' }],
    include: LIST_INCLUDE,
  });

  return { items, meta };
}

export async function getContract(id, actor) {
  const scope = await assertCustomerScope(actor);

  const contract = await prisma.contract.findFirst({
    where: { id, ...(scope ? { customerId: scope } : {}) },
    include: DETAIL_INCLUDE,
  });
  if (!contract) {
    throw new AppError('Contract not found.', { statusCode: 404, code: 'CONTRACT_NOT_FOUND' });
  }

  // A second query rather than a nested include: Prisma cannot filter and limit
  // one relation while including the rest, and "what is coming next" is the one
  // thing a dispatcher looks at alongside the terms. Scoped by contractId, which
  // the check above already tied to the caller's customer.
  const upcomingJobs = await prisma.job.findMany({
    where: { contractId: contract.id, status: { in: UPCOMING_JOB_STATUSES } },
    orderBy: { scheduledDate: 'asc' },
    take: UPCOMING_JOB_LIMIT,
    include: UPCOMING_JOB_INCLUDE,
  });

  return { ...contract, upcomingJobs };
}

export async function createContract(data, actor, ip, userAgent) {
  const { locationIds, pestTypeIds, ...fields } = data;

  const customer = await prisma.customer.findUnique({
    where: { id: fields.customerId },
    select: { id: true, name: true, status: true },
  });
  if (!customer) {
    throw new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
  }

  const activity = await prisma.serviceActivity.findUnique({
    where: { id: fields.serviceActivityId },
    select: { id: true, code: true, name: true, isActive: true },
  });
  if (!activity) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }
  // No new sign-ups for work we have retired: the contract would promise visits
  // nobody is certified or equipped to perform.
  if (!activity.isActive) {
    throw new AppError('That service activity has been retired and cannot be sold.', {
      statusCode: 400,
      code: 'ACTIVITY_INACTIVE',
    });
  }

  const locations = await assertLocationsOwnedByCustomer(locationIds, customer.id);
  const pests = await assertPestTypesExist(pestTypeIds);

  // The code is server-generated (CTR-2026-0001) and read out over the phone, so
  // it is never taken from the request.
  const contract = await createWithReference(prisma.contract, {
    prefix: references.contract(),
    referenceKey: 'code',
    data: { ...fields, pricePerVisit: new Prisma.Decimal(fields.pricePerVisit) },
  });

  // The join rows need the contract id, so they follow the insert. Both sets go in
  // one transaction: a contract listing its sites but not its pests would send a
  // technician out for work nobody scoped.
  await prisma.$transaction(async (tx) => {
    await tx.contractLocation.createMany({
      data: locations.map((locationId) => ({ contractId: contract.id, locationId })),
    });
    if (pests.length > 0) {
      await tx.contractPest.createMany({
        data: pests.map((pestTypeId) => ({ contractId: contract.id, pestTypeId })),
      });
    }
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_CONTRACT',
    resourceType: 'Contract',
    resourceId: contract.id,
    metadata: { code: contract.code, customerId: customer.id, locations: locations.length },
    ipAddress: ip,
    userAgent,
  });

  return getContract(contract.id, actor);
}

/**
 * Edit the terms of a live agreement.
 *
 * Only DRAFT and ACTIVE contracts are editable: a cancelled one is a closed
 * commercial record, and rewriting it after the fact would make the history
 * unreconstructable.
 */
export async function updateContract(id, patch, actor, ip, userAgent) {
  const { locationIds, pestTypeIds, ...fields } = patch;

  const contract = await prisma.contract.findUnique({
    where: { id },
    select: {
      id: true,
      code: true,
      status: true,
      customerId: true,
      startDate: true,
      endDate: true,
    },
  });
  if (!contract) {
    throw new AppError('Contract not found.', { statusCode: 404, code: 'CONTRACT_NOT_FOUND' });
  }
  if (!EDITABLE_STATUSES.includes(contract.status)) {
    throw new AppError('This contract is closed and can no longer be edited.', {
      statusCode: 409,
      code: 'CONTRACT_CLOSED',
      details: { status: contract.status },
    });
  }

  // DRAFT -> ACTIVE and anything -> CANCELLED have their own endpoints because
  // they have consequences of their own (activating promotes the customer,
  // cancelling records a reason). A bare status patch would skip both.
  if (patch.status && patch.status !== contract.status) {
    throw new AppError('Use the activate or cancel action to change a contract status.', {
      statusCode: 409,
      code: 'CONTRACT_STATUS_LOCKED',
    });
  }

  // The validator can only compare the values it was given, so the merged pair
  // is checked here against the stored terms.
  const frequency = patch.frequency ?? contract.frequency;
  const visitsPerPeriod = patch.visitsPerPeriod ?? contract.visitsPerPeriod;
  if (frequency === 'WEEKLY' && visitsPerPeriod > 4) {
    throw new AppError(
      'A weekly contract cannot have more than 4 visits a week for a single activity - split it into separate contracts.',
      { statusCode: 400, code: 'CONTRACT_SCHEDULE_CONTRADICTORY' },
    );
  }
  const startDate = patch.startDate ?? contract.startDate;
  const endDate = patch.endDate ?? contract.endDate;
  if (endDate && endDate <= startDate) {
    throw new AppError('The end date must be after the start date.', {
      statusCode: 400,
      code: 'CONTRACT_DATES_INVALID',
    });
  }

  const locations = locationIds
    ? await assertLocationsOwnedByCustomer(locationIds, contract.customerId)
    : null;
  const pests = pestTypeIds ? await assertPestTypesExist(pestTypeIds) : null;

  const data = { ...fields };
  if (patch.pricePerVisit !== undefined) {
    data.pricePerVisit = { set: new Prisma.Decimal(patch.pricePerVisit) };
  }

  await prisma.$transaction(async (tx) => {
    // Sent as a whole list, so the join rows are replaced rather than diffed: a
    // diff would need the caller to say "drop this one", which is a foot-gun on
    // the field that matters most - who we are allowed to visit.
    if (locations) {
      await tx.contractLocation.deleteMany({ where: { contractId: id } });
      await tx.contractLocation.createMany({
        data: locations.map((locationId) => ({ contractId: id, locationId })),
      });
    }
    if (pests) {
      await tx.contractPest.deleteMany({ where: { contractId: id } });
      await tx.contractPest.createMany({
        data: pests.map((pestTypeId) => ({ contractId: id, pestTypeId })),
      });
    }
    // Prisma rejects an empty update, and "replace the sites" is a legal patch
    // on its own.
    if (Object.keys(data).length > 0) {
      await tx.contract.update({ where: { id }, data });
    }
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_CONTRACT',
    resourceType: 'Contract',
    resourceId: id,
    metadata: { code: contract.code, changed: Object.keys(patch) },
    ipAddress: ip,
    userAgent,
  });

  return getContract(id, actor);
}

/**
 * Put a signed contract into service.
 *
 * The customer is promoted out of PROSPECT in the same transaction: a signed
 * agreement is what makes someone a client, and leaving them a prospect would
 * hide the contract from their own portal.
 */
export async function activateContract(id, actor, ip, userAgent) {
  const contract = await prisma.contract.findUnique({
    where: { id },
    select: { id: true, code: true, status: true, customerId: true },
  });
  if (!contract) {
    throw new AppError('Contract not found.', { statusCode: 404, code: 'CONTRACT_NOT_FOUND' });
  }

  // Activating something already active is the dispatcher clicking twice, not a
  // request to do anything new.
  if (contract.status === 'ACTIVE') return getContract(id, actor);
  if (contract.status !== 'DRAFT') {
    throw new AppError('Only a draft contract can be activated.', {
      statusCode: 409,
      code: 'CONTRACT_TRANSITION_INVALID',
      details: { status: contract.status },
    });
  }

  const customer = await prisma.customer.findUnique({
    where: { id: contract.customerId },
    select: { id: true, status: true },
  });

  await prisma.$transaction(async (tx) => {
    await tx.contract.update({ where: { id }, data: { status: 'ACTIVE' } });
    if (customer?.status === 'PROSPECT') {
      await tx.customer.update({ where: { id: customer.id }, data: { status: 'ACTIVE' } });
    }
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ACTIVATE_CONTRACT',
    resourceType: 'Contract',
    resourceId: id,
    metadata: { code: contract.code, customerPromoted: customer?.status === 'PROSPECT' },
    ipAddress: ip,
    userAgent,
  });

  return getContract(id, actor);
}

/**
 * End an agreement.
 *
 * Visits already generated are left in place on purpose: they are booked work,
 * some of it paid for, and cancelling one is the dispatcher's decision through
 * the jobs module - not something this service deletes behind their back. The
 * reason lands in the audit trail, because Contract itself has nowhere to put it.
 */
export async function cancelContract(id, { reason }, actor, ip, userAgent) {
  const contract = await prisma.contract.findUnique({
    where: { id },
    select: { id: true, code: true, status: true, customerId: true },
  });
  if (!contract) {
    throw new AppError('Contract not found.', { statusCode: 404, code: 'CONTRACT_NOT_FOUND' });
  }

  // Cancelling twice is a double click, not a second cancellation.
  if (contract.status === 'CANCELLED') return getContract(id, actor);
  if (!CANCELLABLE_STATUSES.includes(contract.status)) {
    throw new AppError('This contract cannot be cancelled.', {
      statusCode: 409,
      code: 'CONTRACT_TRANSITION_INVALID',
      details: { status: contract.status },
    });
  }

  const cancelled = await prisma.contract.update({
    where: { id },
    data: { status: 'CANCELLED' },
    select: { id: true, code: true, status: true },
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CANCEL_CONTRACT',
    resourceType: 'Contract',
    resourceId: id,
    metadata: { code: contract.code, reason },
    ipAddress: ip,
    userAgent,
  });

  // Returned through the same read path as the other writes, so every contract
  // response has the same shape.
  return getContract(cancelled.id, actor);
}

/** The visits this contract has produced, newest first, for the contract screen. */
export async function contractJobs(id, query, actor) {
  const scope = await assertCustomerScope(actor);

  const contract = await prisma.contract.findFirst({
    where: { id, ...(scope ? { customerId: scope } : {}) },
    select: { id: true },
  });
  if (!contract) {
    throw new AppError('Contract not found.', { statusCode: 404, code: 'CONTRACT_NOT_FOUND' });
  }

  const { items, meta } = await paginate(prisma.job, {
    where: { contractId: contract.id },
    page: query.page,
    limit: query.limit,
    orderBy: [{ scheduledDate: 'desc' }],
    include: {
      location: { select: { id: true, label: true, addressLine1: true, city: true } },
      serviceActivity: { select: ACTIVITY_SUMMARY },
      assignedTechnician: { select: { id: true, name: true, phone: true } },
    },
  });

  return { items, meta };
}
