import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { assertCustomerScope } from '../middleware/auth.js';
import { paginate } from '../utils/pagination.js';
import { createWithReference, references } from '../utils/reference.js';
import { logAudit } from './audit.service.js';

/**
 * Jobs service - the operational heart of the business, and every prisma call in
 * the job domain.
 *
 * A Job is one ServiceActivity performed at one Location for one Customer on one
 * date. Everything the company is judged on attaches to a job: the invoice line,
 * the service report, the complaint timeline, the follow-up chain.
 *
 * There is no delete, here or anywhere else, and there is no DELETE route. A job
 * is EVIDENCE: it appears on an invoice, in a service report signed on site, and
 * in the timeline a complaint is reconstructed from. Removing one would either
 * orphan those rows or cascade them away, and a company that can delete the
 * record of a visit it failed to make has no defence when the customer escalates.
 * A visit that did not happen is CANCELLED, and stays.
 *
 * Three concerns shape everything below:
 *
 *  1. SCOPE. Every read goes through buildScope, and every single-record load
 *     404s rather than 403s when the record is out of scope - "forbidden" is
 *     free confirmation that a competitor's job reference is real.
 *  2. ROLE. A TECHNICIAN sees only jobs assigned to them; a CUSTOMER portal login
 *     reads only its own customer's jobs. Those rules live here, not in the
 *     routes, because they depend on the record being touched rather than on the
 *     token alone - a requireRoles gate in the router could not express "only my
 *     own jobs" and would have to be duplicated in five services.
 *  3. MONEY. chargeAmount is NUMERIC(18,2). It is written with
 *     new Prisma.Decimal(...) and never touched with float arithmetic.
 */

// === The status machine ===

/**
 * The only legal moves, stated out loud.
 *
 * WHY an explicit map rather than a list of "terminal" states: a completed visit
 * is already invoiced and already has a service report. A dispatcher clicking
 * the wrong button on a stale screen must not be able to resurrect it - that
 * would put a second copy of the same visit back on the dispatch board while the
 * first one sits on a customer's statement. The reverse is true too: nothing may
 * move a job backwards past a point where money or evidence depends on it.
 *
 * COMPLETED, CANCELLED and NO_SHOW are all terminal. A NO_SHOW is a finished
 * visit, not a failed one: the technician attended and the site was shut, and
 * the remedy is a NEW job (usually created off the complaint), never a reopening
 * of this row.
 *
 * The two legal backwards moves - releasing a technician (DISPATCHED ->
 * SCHEDULED) and rescheduling - are NOT here. They are consequences of their own
 * actions, guarded by those actions, and they carry their own audit entry; letting
 * them through this machine would let a bare status POST move a job backwards.
 */
const JOB_STATUS_TRANSITIONS = {
  SCHEDULED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['EN_ROUTE', 'IN_PROGRESS', 'CANCELLED'],
  EN_ROUTE: ['IN_PROGRESS', 'NO_SHOW', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function isLegalTransition(from, to) {
  return (JOB_STATUS_TRANSITIONS[from] ?? []).includes(to);
}

/** Booked work: what the dispatcher still has to see to. */
export const UPCOMING_STATUSES = ['SCHEDULED', 'DISPATCHED', 'EN_ROUTE'];

/**
 * The four states a technician may report from the field.
 *
 * DISPATCHED is deliberately absent: deciding that a visit is off (EN_ROUTE) or
 * finished is the office's bookkeeping, and letting a field device set it would
 * make the board lie about who moved the job. Everything from arriving at the
 * gate onwards is the technician's to record.
 */
export const TECHNICIAN_SETTABLE_STATUSES = ['EN_ROUTE', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'];

/** The work the board shows: booked, on the way, or happening right now. */
const BOARD_STATUSES = [...UPCOMING_STATUSES, 'IN_PROGRESS'];

/** A job in one of these has happened (or not happened) and is not bookable any more. */
const CLOSED_STATUSES = ['COMPLETED', 'CANCELLED', 'NO_SHOW'];

/** Once the technician is on the road or on site, the booking is a fact, not a plan. */
const STARTED_STATUSES = ['EN_ROUTE', 'IN_PROGRESS'];

/** A visit whose pest list may still be corrected after the fact. */
const PEST_EDITABLE_STATUSES = ['DISPATCHED', 'EN_ROUTE', 'IN_PROGRESS', 'COMPLETED'];

/**
 * A job holds a technician's day from the moment it is assigned until it is
 * finished, so these are what "already booked" means for the overlap check.
 */
const OCCUPYING_STATUSES = [...UPCOMING_STATUSES, 'IN_PROGRESS'];

/** A complaint stops being live work at these three states (same list the complaint desk uses). */
const CLOSED_COMPLAINT_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED'];

/** What a report suggests when the technician asked for a follow-up without saying when. */
const DEFAULT_FOLLOW_UP_DAYS = 14;

const DAY_MS = 86_400_000;
const CALENDAR_DAYS = ['WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY'];
const FREQUENCY_INTERVAL_DAYS = { WEEKLY: 7, BIWEEKLY: 14 };

// === Includes and selects ===

const CUSTOMER_SUMMARY = { id: true, code: true, name: true };
const LOCATION_SUMMARY = { id: true, label: true, city: true };
const ACTIVITY_SUMMARY = { id: true, code: true, name: true };
const TECHNICIAN_SUMMARY = { id: true, name: true };

/**
 * The list row. Customer, site, activity and technician names ride along because
 * a worklist that shows ids forces the client into a lookup call per row to render
 * one screen, which is the whole point of a worklist.
 */
const JOB_LIST_INCLUDE = {
  customer: { select: CUSTOMER_SUMMARY },
  location: { select: LOCATION_SUMMARY },
  serviceActivity: { select: ACTIVITY_SUMMARY },
  assignedTechnician: { select: TECHNICIAN_SUMMARY },
};

/**
 * The whole record. Complaints, invoice, follow-up chain and the job that caused
 * this one are included because they are the four questions a job screen is
 * opened for, and the answer to "what happened here" is never in one table.
 */
const JOB_DETAIL_INCLUDE = {
  customer: { select: { ...CUSTOMER_SUMMARY, status: true } },
  location: { select: { ...LOCATION_SUMMARY, addressLine1: true, accessNotes: true } },
  serviceActivity: {
    select: { ...ACTIVITY_SUMMARY, defaultDurationMinutes: true, requiresCertification: true },
  },
  assignedTechnician: { select: { ...TECHNICIAN_SUMMARY, phone: true } },
  // Note the relation is named `pestTypes` on the Job model (it holds JobPest
  // rows); the API still calls the block "pests" in prose.
  pestTypes: { include: { pestType: true } },
  assignments: {
    include: {
      technician: { select: TECHNICIAN_SUMMARY },
      assignedBy: { select: TECHNICIAN_SUMMARY },
    },
    orderBy: { assignedAt: 'desc' },
  },
  serviceReport: { include: { technician: { select: TECHNICIAN_SUMMARY } } },
  contract: { select: { id: true, code: true, name: true } },
  followUpOf: { select: { id: true, reference: true, scheduledDate: true } },
  followUps: { select: { id: true, reference: true, scheduledDate: true, status: true } },
  complaints: {
    select: {
      id: true,
      reference: true,
      status: true,
      category: true,
      priority: true,
      createdAt: true,
    },
  },
  invoice: { select: { id: true, number: true, status: true, total: true } },
  remedialComplaint: { select: { id: true, reference: true, status: true } },
};

/**
 * Everything a write path needs to decide whether the move is legal, in one read.
 * The invoice stub is on it because "has this visit been billed" is the question
 * that blocks cancellation and rescheduling.
 */
const JOB_GATE_SELECT = {
  id: true,
  reference: true,
  status: true,
  priority: true,
  customerId: true,
  locationId: true,
  serviceActivityId: true,
  scheduledDate: true,
  assignedTechnicianId: true,
  startedAt: true,
  completedAt: true,
  durationMinutes: true,
  chargeAmount: true,
  invoice: { select: { id: true, number: true, status: true } },
};

/** One board card: enough to act on without a second call, no more. */
const BOARD_SELECT = {
  id: true,
  reference: true,
  status: true,
  priority: true,
  source: true,
  scheduledDate: true,
  windowStart: true,
  windowEnd: true,
  assignedTechnicianId: true,
  customer: { select: CUSTOMER_SUMMARY },
  location: { select: { ...LOCATION_SUMMARY, city: true } },
  serviceActivity: { select: ACTIVITY_SUMMARY },
  assignedTechnician: { select: TECHNICIAN_SUMMARY },
};

// === Errors and guards ===

function jobNotFound() {
  return new AppError('Job not found.', { statusCode: 404, code: 'JOB_NOT_FOUND' });
}

function forbidden(message = 'You do not have permission to perform this action.') {
  return new AppError(message, { statusCode: 403, code: 'FORBIDDEN' });
}

/** Office = the people who run the day. Technicians are deliberately not here. */
function isOffice(actor) {
  return actor.role === 'ADMIN' || actor.role === 'DISPATCHER';
}

/**
 * Any write at all. A portal login is a reader: it can look at its own visits
 * and raise a complaint about one, but a job is our operational record, not the
 * customer's to edit.
 */
function assertMayWrite(actor) {
  if (actor.role === 'CUSTOMER') throw forbidden('Customers cannot modify jobs.');
}

/**
 * The dispatch desk: booking, assigning, the day board and contract generation.
 * A technician on the road does not get to hand work to a colleague or invent
 * visits, and a portal login certainly does not.
 */
function assertMayDispatch(actor) {
  if (!isOffice(actor)) {
    throw forbidden('Only the office can schedule and dispatch work.');
  }
}

// === Scope and loading ===

/**
 * The `where` fragment that keeps a caller inside their own data.
 *
 * Customer scope is applied LAST so a caller-supplied filter can only ever
 * narrow the result, never widen it: a portal login that sends
 * `customerId=<someone else>` gets its own jobs back, not somebody else's.
 *
 * The second argument exists so a call site can seed the fragment with the
 * technician or date narrowing it already knows about, in one spread.
 */
export async function buildScope(actor, filters = {}) {
  const scope = await assertCustomerScope(actor);
  return scope ? { ...filters, customerId: scope } : { ...filters };
}

/**
 * Load one job the caller is allowed to act on, or 404.
 *
 * 404 rather than 403 for anything out of scope, including a technician reaching
 * for a colleague's job: "you may not see this" confirms the job exists, and the
 * reference is guessable from the sequence. The technician filter is part of the
 * query rather than a check after it so the row is never loaded at all.
 */
async function findJobOrFail(id, actor, query = {}) {
  const scope = await buildScope(actor);
  const technicianScope = actor.role === 'TECHNICIAN' ? { assignedTechnicianId: actor.id } : {};

  const job = await prisma.job.findFirst({ where: { id, ...scope, ...technicianScope }, ...query });
  if (!job) throw jobNotFound();
  return job;
}

/**
 * Who the worklist may be filtered by.
 *
 * A technician's list is always their own, whatever the query asked for. A
 * portal login is never filtered by technician - it is already pinned to its
 * customer's rows. For the office, `assignedToMe` is just the same filter
 * written without having to know your own user id.
 */
function technicianFilter(actor, query) {
  if (actor.role === 'TECHNICIAN') return { assignedTechnicianId: actor.id };
  if (actor.role === 'CUSTOMER') return {};
  return { assignedTechnicianId: query.assignedToMe ? actor.id : query.technicianId };
}

/**
 * The pests must exist before they can be written.
 *
 * Returns the rows rather than just the ids, because the JobPest severity starts
 * from the catalogue's `defaultSeverity` for that pest and that lives on the row
 * we already fetched. A missing id is a 400 naming the offenders, not a
 * foreign-key error 500 from deep inside the insert.
 */
async function loadPestTypes(pestTypeIds) {
  const unique = [...new Set(pestTypeIds)];
  const found = await prisma.pestType.findMany({
    where: { id: { in: unique } },
    select: { id: true, defaultSeverity: true },
  });
  const byId = new Map(found.map((pest) => [pest.id, pest]));

  const missing = unique.filter((pestTypeId) => !byId.has(pestTypeId));
  if (missing.length > 0) {
    throw new AppError('Some of those pests do not exist.', {
      statusCode: 400,
      code: 'PEST_TYPE_NOT_FOUND',
      details: { pestTypeIds: missing },
    });
  }
  return unique.map((pestTypeId) => byId.get(pestTypeId));
}

/** Calendar-day boundaries in the server's own timezone - the unit routing works in. */
function dayBounds(date) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** 'YYYY-MM-DD' in UTC, matching how the validator turns '2026-03-01' into a Date. */
function dayKey(date) {
  return new Date(date).toISOString().slice(0, 10);
}

function elapsedMinutes(from, to) {
  return Math.max(0, Math.round((to.getTime() - new Date(from).getTime()) / 60_000));
}

// === Technician eligibility ===

/**
 * May this technician take this job, and do we already know they cannot?
 *
 * Three gates, in the order that produces the most useful message:
 *
 *  1. The user must be an ACTIVE TECHNICIAN. Handing a job to a suspended
 *     technician is refused even by an admin, because the alternative is a visit
 *     nobody qualified turns up to.
 *  2. If the activity REQUIRES CERTIFICATION, the technician must hold a
 *     TechnicianQualification for it that has not expired. Rodenticide and
 *     fumigant work is legally restricted to certified operators: a dispatcher
 *     booking an uncertified technician is not a preference, it is a licence
 *     problem, and it is refused here rather than discovered at the customer's
 *     door. `expiresAt: null` means the certificate has no expiry date.
 *  3. No other live commitment on the same calendar day. DAY granularity is
 *     deliberate: field routing is planned by the day, and the day sheet a
 *     technician carries has no slot for "free between 10:14 and 10:46". A
 *     minute-accurate check would pass bookings the office cannot actually
 *     honour, and would fail the ordinary case of one full-day visit plus
 *     another.
 */
async function assertTechnicianAvailable(
  technicianId,
  activity,
  { excludeJobId, scheduledDate } = {},
) {
  const technician = await prisma.user.findUnique({
    where: { id: technicianId },
    select: { id: true, name: true, role: true, status: true },
  });
  if (!technician || technician.role !== 'TECHNICIAN' || technician.status !== 'ACTIVE') {
    throw new AppError('That user is not an active technician.', {
      statusCode: 400,
      code: 'INVALID_TECHNICIAN',
      details: { technicianId },
    });
  }

  if (activity.requiresCertification) {
    const qualification = await prisma.technicianQualification.findFirst({
      where: {
        userId: technicianId,
        serviceActivityId: activity.id,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (!qualification) {
      throw new AppError(
        `${technician.name} is not certified for ${activity.name}, which requires certification.`,
        {
          statusCode: 422,
          code: 'TECHNICIAN_NOT_QUALIFIED',
          details: { technicianId, serviceActivityId: activity.id, activity: activity.name },
        },
      );
    }
  }

  if (!scheduledDate) return technician;

  const { start, end } = dayBounds(scheduledDate);
  const clash = await prisma.job.findFirst({
    where: {
      id: excludeJobId ? { not: excludeJobId } : undefined,
      assignedTechnicianId: technicianId,
      status: { in: OCCUPYING_STATUSES },
      scheduledDate: { gte: start, lt: end },
    },
    orderBy: { scheduledDate: 'asc' },
    select: { id: true, reference: true, scheduledDate: true },
  });
  if (clash) {
    throw new AppError('That technician already has work booked on that day.', {
      statusCode: 409,
      code: 'TECHNICIAN_ALREADY_BOOKED',
      details: { technicianId, conflictingJobId: clash.id, conflictingReference: clash.reference },
    });
  }

  return technician;
}

// === Reads ===

/**
 * The worklist.
 *
 * The same endpoint serves the office's board filters, a technician's own day
 * and a portal customer's visit history; which of the three you are is decided by
 * the scope and the technician filter above, not by a separate URL.
 */
export async function listJobs(query, actor) {
  const scope = await buildScope(actor);

  const where = {
    ...scope,
    // Scope wins over anything the caller sent: a guessed customerId can narrow
    // the result, never widen it.
    customerId: scope.customerId ?? query.customerId,
    ...technicianFilter(actor, query),
    status: query.status,
    priority: query.priority,
    source: query.source,
    locationId: query.locationId,
    serviceActivityId: query.serviceActivityId,
    ...(query.from || query.to
      ? {
          scheduledDate: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
    // The reference is the only free-text thing worth searching: it is printed on
    // the work order and read over the phone, and it is the one field the caller
    // can be certain about having typed correctly.
    ...(query.search ? { reference: { contains: query.search, mode: 'insensitive' } } : {}),
    // Jobs someone is still unhappy about, for the service-quality review. The
    // closed list matches the complaint desk's own definition of "done".
    ...(query.hasOpenComplaint
      ? { complaints: { some: { status: { notIn: CLOSED_COMPLAINT_STATUSES } } } }
      : {}),
  };

  const { items, meta } = await paginate(prisma.job, {
    where,
    page: query.page,
    limit: query.limit,
    // The reference tie-break is not cosmetic: without it, two jobs on the same
    // day can swap places between pages and a dispatcher paging the board would
    // watch a job fall out of the list and reappear.
    orderBy: [{ [query.sort]: query.direction }, { reference: 'asc' }],
    include: JOB_LIST_INCLUDE,
  });

  return { items, meta };
}

export async function getJob(id, actor) {
  return findJobOrFail(id, actor, { include: JOB_DETAIL_INCLUDE });
}

/**
 * Revise a booking.
 *
 * The customer, the site and the activity are not editable - a visit that moved
 * to a different account or a different door is a different visit, and moving it
 * would re-file the service report and the complaint history under the wrong
 * place. Same for the status: it has its own endpoint so every state change goes
 * through the transition machine with a from/to pair in the audit trail.
 */
export async function updateJob(id, patch, actor, ip, userAgent) {
  assertMayWrite(actor);
  const existing = await findJobOrFail(id, actor, {
    select: { id: true, reference: true, status: true },
  });

  // Moving the date of a visit that has already happened would desynchronise the
  // evidence from the statement, so the closed jobs are frozen. Their notes and
  // priority are still correctable.
  if (
    CLOSED_STATUSES.includes(existing.status) &&
    (patch.scheduledDate || patch.windowStart || patch.windowEnd)
  ) {
    throw new AppError('A closed job cannot be moved to another date.', {
      statusCode: 409,
      code: 'JOB_CLOSED',
      details: { status: existing.status },
    });
  }

  await prisma.job.update({ where: { id: existing.id }, data: patch });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_JOB',
    resourceType: 'Job',
    resourceId: existing.id,
    metadata: { reference: existing.reference, changed: Object.keys(patch) },
    ipAddress: ip,
    userAgent,
  });

  return getJob(existing.id, actor);
}

// === Booking ===

/**
 * Book a visit.
 *
 * The reference is minted here, never taken from the request, and the prefix
 * carries the year OF THE VISIT rather than the year of the booking: a visit
 * being back-entered in January for last December has to sort under last year's
 * group, and the whole point of a per-year prefix is that the numbering follows
 * the visit.
 */
export async function createJob(data, actor, ip, userAgent) {
  assertMayDispatch(actor);

  const customer = await prisma.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true },
  });
  if (!customer) {
    throw new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
  }

  // The site has to belong to the customer on the same request. A mismatched pair
  // is a booking against somebody else's door, and it would bill the wrong
  // account while the work happens somewhere else entirely - so both ids come
  // back in the error for the dispatcher to see the mix-up.
  const location = await prisma.location.findUnique({
    where: { id: data.locationId },
    select: { id: true, customerId: true },
  });
  if (!location) {
    throw new AppError('Location not found.', { statusCode: 404, code: 'LOCATION_NOT_FOUND' });
  }
  if (location.customerId !== customer.id) {
    throw new AppError('That location does not belong to this customer.', {
      statusCode: 400,
      code: 'LOCATION_NOT_IN_CUSTOMER',
      details: { locationId: data.locationId, customerId: data.customerId },
    });
  }

  const activity = await prisma.serviceActivity.findUnique({
    where: { id: data.serviceActivityId },
    select: {
      id: true,
      name: true,
      isActive: true,
      requiresCertification: true,
      standardPrice: true,
    },
  });
  if (!activity) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }
  // No new bookings for a retired activity: nobody is certified or equipped for
  // it any more, and the visit would have to be re-dispatched by hand.
  if (!activity.isActive) {
    throw new AppError('That service activity has been retired and cannot be booked.', {
      statusCode: 400,
      code: 'ACTIVITY_INACTIVE',
      details: { serviceActivityId: activity.id },
    });
  }

  // A contract is a promise to serve. Booking against a draft, suspended or
  // cancelled one books a visit nobody agreed to pay for, so it is a conflict
  // (409) rather than a bad field (400): both ids exist, they just disagree.
  let contract = null;
  if (data.contractId) {
    contract = await prisma.contract.findUnique({
      where: { id: data.contractId },
      select: { id: true, status: true, customerId: true, pricePerVisit: true },
    });
    if (!contract || contract.customerId !== customer.id || contract.status !== 'ACTIVE') {
      throw new AppError('That contract is not active for this customer.', {
        statusCode: 409,
        code: 'CONTRACT_NOT_ACTIVE',
        details: { contractId: data.contractId },
      });
    }
  }

  if (data.followUpOfJobId) {
    const original = await prisma.job.findUnique({
      where: { id: data.followUpOfJobId },
      select: { id: true },
    });
    if (!original) throw jobNotFound();
  }

  const pests = data.pestTypeIds?.length ? await loadPestTypes(data.pestTypeIds) : [];

  // Booking with a technician rides along on the same rule as a later
  // assignment, so the dispatcher cannot get a job on the road that a separate
  // assign call would have refused.
  if (data.assignedTechnicianId) {
    await assertTechnicianAvailable(data.assignedTechnicianId, activity, {
      scheduledDate: data.scheduledDate,
    });
  }

  // The contract rate wins over the catalogue list price whenever there is a
  // contract: an agreed recurring rate is a negotiated figure, and quoting the
  // list price instead would overbill every contract customer.
  const chargeAmount = new Prisma.Decimal(
    contract ? contract.pricePerVisit : activity.standardPrice,
  );

  const job = await createWithReference(prisma.job, {
    prefix: references.job(data.scheduledDate),
    referenceKey: 'reference',
    data: {
      customerId: customer.id,
      locationId: location.id,
      serviceActivityId: activity.id,
      scheduledDate: data.scheduledDate,
      windowStart: data.windowStart,
      windowEnd: data.windowEnd,
      // A job with a technician on it has left the unassigned pile, so it starts
      // at DISPATCHED. The status machine would allow SCHEDULED -> DISPATCHED
      // anyway; doing it here means the board is right from the first read.
      status: data.assignedTechnicianId ? 'DISPATCHED' : 'SCHEDULED',
      priority: data.priority,
      // A booking made under a contract IS a contract visit whatever the form
      // said, because source is the traceability field the invoice run groups on.
      source: contract ? 'CONTRACT' : data.source,
      chargeAmount,
      instructions: data.instructions,
      contractId: contract?.id,
      followUpOfJobId: data.followUpOfJobId,
      assignedTechnicianId: data.assignedTechnicianId,
      createdById: actor.id,
    },
  });

  // The pest and assignment rows need the job id, so they follow the insert.
  // One transaction, because a job with a technician and no assignment row has
  // no record of who put them on it.
  await prisma.$transaction(async (tx) => {
    if (pests.length > 0) {
      await tx.jobPest.createMany({
        data: pests.map((pest) => ({
          jobId: job.id,
          pestTypeId: pest.id,
          severity: pest.defaultSeverity,
        })),
      });
    }
    if (data.assignedTechnicianId) {
      await tx.jobAssignment.create({
        data: {
          jobId: job.id,
          technicianId: data.assignedTechnicianId,
          assignedById: actor.id,
          reason: 'Assigned at booking.',
        },
      });
    }
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_JOB',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: {
      reference: job.reference,
      customerId: customer.id,
      locationId: location.id,
      status: job.status,
      // An ISO string, not a Date: the audit metadata column is JSON, and a date
      // that survives as a date on one driver and a string on another is not
      // something a year-end reconstruction should have to cope with.
      scheduledDate: job.scheduledDate.toISOString(),
    },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

// === Assignment ===

/**
 * Hand a job to a technician.
 *
 * The previous holder is released rather than overwritten: JobAssignment is the
 * handover history, and "who had this at 09:00 and why did it change" is exactly
 * the question a disputed visit turns on.
 */
export async function assignTechnician(id, data, actor, ip, userAgent) {
  assertMayDispatch(actor);
  const job = await findJobOrFail(id, actor, {
    select: {
      ...JOB_GATE_SELECT,
      serviceActivity: {
        select: { id: true, name: true, requiresCertification: true },
      },
    },
  });

  if (CLOSED_STATUSES.includes(job.status)) {
    throw new AppError('This job has already been closed and cannot be assigned.', {
      statusCode: 409,
      code: 'JOB_NOT_ASSIGNABLE',
      details: { status: job.status },
    });
  }

  // The job's own booking is excluded from the overlap test, so handing a job
  // back to the technician who already holds it is a legal no-op rather than a
  // clash with itself - which is what a dispatcher pressing the same button twice
  // would otherwise be told.
  await assertTechnicianAvailable(data.technicianId, job.serviceActivity, {
    excludeJobId: job.id,
    scheduledDate: job.scheduledDate,
  });

  const previousTechnicianId = job.assignedTechnicianId;
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    // Released rather than deleted: a handover is history, and deleting the row
    // would erase the evidence that somebody else was already on the job.
    await tx.jobAssignment.updateMany({
      where: { jobId: job.id, releasedAt: null },
      data: { releasedAt: now, reason: data.reason ?? 'Reassigned.' },
    });
    await tx.jobAssignment.create({
      data: {
        jobId: job.id,
        technicianId: data.technicianId,
        assignedById: actor.id,
        reason: data.reason,
      },
    });
    await tx.job.update({
      where: { id: job.id },
      // An unassigned job becomes dispatched; a job that was already on the road
      // keeps its field status, because the technician is still travelling.
      data: {
        assignedTechnicianId: data.technicianId,
        status: job.status === 'SCHEDULED' ? 'DISPATCHED' : job.status,
      },
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ASSIGN_TECHNICIAN',
    resourceType: 'Job',
    resourceId: job.id,
    // Both ids: the handover is only reconstructable if the audit says who it
    // came from, not only who it went to.
    metadata: { reference: job.reference, technicianId: data.technicianId, previousTechnicianId },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

/**
 * Take a technician off a job.
 *
 * Refused once the technician is on the road or on site. At that point the visit
 * is a fact in the world - the customer was told to expect someone, the gate code
 * was used - and quietly detaching the technician would leave a visit that
 * happened with nobody accountable for it. It has to be a cancellation or a
 * no-show, both of which are recorded.
 */
export async function unassignTechnician(id, data, actor, ip, userAgent) {
  assertMayDispatch(actor);
  const job = await findJobOrFail(id, actor, { select: JOB_GATE_SELECT });

  if (CLOSED_STATUSES.includes(job.status)) {
    throw new AppError('This job has already been closed and cannot be unassigned.', {
      statusCode: 409,
      code: 'JOB_NOT_ASSIGNABLE',
      details: { status: job.status },
    });
  }
  if (STARTED_STATUSES.includes(job.status)) {
    throw new AppError('This job has already started and cannot be unassigned.', {
      statusCode: 409,
      code: 'JOB_ALREADY_STARTED',
      details: { status: job.status },
    });
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.jobAssignment.updateMany({
      where: { jobId: job.id, releasedAt: null },
      data: { releasedAt: now, reason: data.reason ?? 'Unassigned.' },
    });
    await tx.job.update({
      where: { id: job.id },
      // Back to the unassigned pile, where the board can pick it up again.
      data: { assignedTechnicianId: null, status: 'SCHEDULED' },
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UNASSIGN_TECHNICIAN',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: {
      reference: job.reference,
      technicianId: job.assignedTechnicianId,
      reason: data.reason,
    },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

// === Status ===

/**
 * Move a job through the state machine.
 *
 * The legality of the move is decided here rather than in the validator because
 * only the stored status makes it decidable. A technician is further limited to
 * the four field states: the office's bookkeeping (booking, dispatching) is not
 * theirs to move, and a device that could set them could also mark a visit
 * dispatched to itself.
 */
export async function setJobStatus(id, data, actor, ip, userAgent) {
  assertMayWrite(actor);
  const job = await findJobOrFail(id, actor, { select: JOB_GATE_SELECT });

  // findJobOrFail has already made sure a technician only ever gets here for
  // their own job; this is the second half of the rule, the one about which
  // buttons their device shows.
  if (actor.role === 'TECHNICIAN' && !TECHNICIAN_SETTABLE_STATUSES.includes(data.status)) {
    throw forbidden('Technicians can only record on-site progress and completion.');
  }

  if (!isLegalTransition(job.status, data.status)) {
    throw new AppError(`A job cannot go from ${job.status} to ${data.status}.`, {
      statusCode: 409,
      code: 'INVALID_STATUS_TRANSITION',
      // The legal moves come back with the refusal so the client can grey out the
      // buttons that do not apply instead of showing an error after the click.
      details: {
        from: job.status,
        to: data.status,
        allowed: JOB_STATUS_TRANSITIONS[job.status] ?? [],
      },
    });
  }

  const now = new Date();
  const update = { status: data.status };

  // Only the first transition stamps the clock. A repeated IN_PROGRESS (a flaky
  // connection retrying the same button) must not move startedAt and shorten the
  // measured duration of the visit.
  if (data.status === 'IN_PROGRESS' && !job.startedAt) update.startedAt = now;
  if (data.status === 'COMPLETED') {
    if (!job.completedAt) update.completedAt = now;
    // Measured from startedAt, or from the booked date when the visit was never
    // marked as started: a completed job with no duration is worse than a
    // slightly wrong one, because it drops out of every on-time report.
    update.durationMinutes = elapsedMinutes(
      job.startedAt ?? job.scheduledDate,
      job.completedAt ?? now,
    );
  }
  // The technician's note is the only place a cancellation can explain itself,
  // and a cancellation with no reason is the one the office cannot act on.
  if (data.status === 'CANCELLED') update.cancellationReason = data.note;

  await prisma.job.update({ where: { id: job.id }, data: update });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'JOB_STATUS_CHANGE',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: { reference: job.reference, from: job.status, to: data.status, note: data.note },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

/**
 * Cancel a booked visit.
 *
 * Blocked once an invoice exists, whatever the invoice's state: a cancelled
 * visit on a statement is a credit note conversation, and cancelling the job
 * behind the office's back would leave the two documents disagreeing about
 * whether the work happened. The office voids the invoice first, then cancels.
 */
export async function cancelJob(id, data, actor, ip, userAgent) {
  assertMayWrite(actor);
  const job = await findJobOrFail(id, actor, { select: JOB_GATE_SELECT });

  if (!UPCOMING_STATUSES.includes(job.status)) {
    throw new AppError('Only a booked visit can be cancelled.', {
      statusCode: 409,
      code: 'JOB_NOT_CANCELLABLE',
      details: { status: job.status },
    });
  }
  if (job.invoice) {
    throw new AppError('This job has already been invoiced. Void the invoice first.', {
      statusCode: 409,
      code: 'JOB_ALREADY_INVOICED',
      details: { invoiceId: job.invoice.id, invoiceNumber: job.invoice.number },
    });
  }

  const update = {
    status: 'CANCELLED',
    cancellationReason: data.reason,
  };
  // A missed call is not billed: the customer paid nothing for a visit we did not
  // make, and leaving the charge on the job would let it reach a statement by
  // accident. `chargeable: true` is the deliberate exception for a cancellation
  // the customer asked for and is paying for.
  if (data.chargeable === false) update.chargeAmount = new Prisma.Decimal(0);

  await prisma.job.update({ where: { id: job.id }, data: update });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CANCEL_JOB',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: { reference: job.reference, reason: data.reason, chargeable: data.chargeable },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

/**
 * Move a visit to another date.
 *
 * The technician is released and the status drops back to SCHEDULED. The old
 * booking no longer holds anybody: leaving it in place would block that
 * technician's whole day for a visit that is not happening then, and the new date
 * has to be re-dispatched deliberately rather than dragging a technician who may
 * have re-planned the week around it.
 */
export async function rescheduleJob(id, data, actor, ip, userAgent) {
  assertMayWrite(actor);
  const job = await findJobOrFail(id, actor, { select: JOB_GATE_SELECT });

  if (!UPCOMING_STATUSES.includes(job.status)) {
    throw new AppError('Only a booked visit can be rescheduled.', {
      statusCode: 409,
      code: 'JOB_NOT_RESCHEDULABLE',
      details: { status: job.status },
    });
  }
  if (job.invoice) {
    throw new AppError('This job has already been invoiced. Void the invoice first.', {
      statusCode: 409,
      code: 'JOB_ALREADY_INVOICED',
      details: { invoiceId: job.invoice.id, invoiceNumber: job.invoice.number },
    });
  }

  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.jobAssignment.updateMany({
      where: { jobId: job.id, releasedAt: null },
      data: { releasedAt: now, reason: data.reason },
    });
    await tx.job.update({
      where: { id: job.id },
      data: {
        scheduledDate: data.scheduledDate,
        // Nulled, not left alone. An omitted window means "no window agreed", and
        // Prisma ignores an undefined value - so without the explicit null the
        // new date would silently inherit "arrive between 08:00 and 12:00" from a
        // visit that is no longer happening then.
        windowStart: data.windowStart ?? null,
        windowEnd: data.windowEnd ?? null,
        assignedTechnicianId: null,
        status: 'SCHEDULED',
      },
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'RESCHEDULE_JOB',
    resourceType: 'Job',
    resourceId: job.id,
    // The old date is the point of the audit entry: "the visit moved" is not
    // reconstructable from the current row, only from here.
    metadata: {
      reference: job.reference,
      previousScheduledDate: job.scheduledDate.toISOString(),
      reason: data.reason,
    },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

// === Field records ===

/**
 * What the technician found.
 *
 * Replaced rather than merged: the sheet is a checklist they work through, and
 * the value of this record is that it matches the site as it was on the day. A
 * merge would leave rows from an earlier visit of the same job looking current.
 */
export async function setJobPests(id, data, actor, ip, userAgent) {
  assertMayWrite(actor);
  const job = await findJobOrFail(id, actor, { select: JOB_GATE_SELECT });

  if (!PEST_EDITABLE_STATUSES.includes(job.status)) {
    throw new AppError('The pest list can only be recorded once a job is on the road.', {
      statusCode: 409,
      code: 'JOB_NOT_EDITABLE',
      details: { status: job.status },
    });
  }

  const requested = [...new Map(data.pests.map((pest) => [pest.pestTypeId, pest])).values()];
  const pests = await loadPestTypes(requested.map((pest) => pest.pestTypeId));
  const byId = new Map(requested.map((pest) => [pest.pestTypeId, pest]));

  await prisma.$transaction(async (tx) => {
    await tx.jobPest.deleteMany({ where: { jobId: job.id } });
    await tx.jobPest.createMany({
      data: pests.map((pest) => ({
        jobId: job.id,
        pestTypeId: pest.id,
        severity: byId.get(pest.id).severity,
        isClear: byId.get(pest.id).isClear,
        notes: byId.get(pest.id).notes,
      })),
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'SET_JOB_PESTS',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: { reference: job.reference, pestTypeIds: pests.map((pest) => pest.id) },
    ipAddress: ip,
    userAgent,
  });

  return getJob(job.id, actor);
}

/**
 * The service report: the signed-off account of the visit.
 *
 * ONE report per job (the schema makes jobId unique), so a second submission is a
 * conflict rather than an update. Editing a report that the customer has already
 * seen would mean the record no longer matches what was signed on site; a
 * correction is a new job or a complaint response, both of which are visible.
 *
 * The follow-up is SUGGESTED, not created. The technician knows the site needs
 * another visit; the office knows whether the customer wants it, when, and at
 * what charge. Creating it here would fill the board with visits nobody agreed
 * to, so the suggestion goes back and the client confirms it.
 */
export async function submitServiceReport(id, data, actor, ip, userAgent) {
  assertMayWrite(actor);
  const job = await findJobOrFail(id, actor, {
    select: {
      ...JOB_GATE_SELECT,
      serviceActivity: { select: { id: true, defaultDurationMinutes: true } },
    },
  });

  const existingReport = await prisma.serviceReport.findUnique({
    where: { jobId: job.id },
    select: { id: true },
  });
  if (existingReport) {
    throw new AppError('A service report has already been submitted for this job.', {
      statusCode: 409,
      code: 'REPORT_ALREADY_SUBMITTED',
      details: { serviceReportId: existingReport.id },
    });
  }

  if (!['IN_PROGRESS', 'COMPLETED'].includes(job.status)) {
    throw new AppError('Only a visit that is under way or finished can be reported on.', {
      statusCode: 409,
      code: 'JOB_NOT_IN_PROGRESS',
      details: { status: job.status },
    });
  }

  // The report belongs to a technician. Office staff may file it on someone's
  // behalf - the paper form from a visit done last week - but it can only ever be
  // attributed to the technician who was actually on the job.
  const technicianId = actor.role === 'TECHNICIAN' ? actor.id : job.assignedTechnicianId;
  if (!technicianId) {
    throw new AppError('Assign a technician to this job before filing a service report.', {
      statusCode: 409,
      code: 'JOB_NOT_ASSIGNED',
      details: { reference: job.reference },
    });
  }

  const serviceReport = await prisma.serviceReport.create({
    data: {
      jobId: job.id,
      technicianId,
      summary: data.summary,
      workPerformed: data.workPerformed,
      // Json columns, written as the arrays the validator produced. Stringifying
      // them here would store a JSON string inside JSON and make the chemical
      // lines unreadable to the invoice run.
      ...(data.chemicalsUsed ? { chemicalsUsed: data.chemicalsUsed } : {}),
      equipmentUsed: data.equipmentUsed,
      ...(data.photos ? { photos: data.photos } : {}),
      safetyNotes: data.safetyNotes,
      followUpRequired: data.followUpRequired,
      followUpInDays: data.followUpInDays,
      clientSignedBy: data.clientSignedBy,
    },
    include: { technician: { select: TECHNICIAN_SUMMARY } },
  });

  const now = new Date();
  const completedAt = job.completedAt ?? now;
  // Measured on site when the visit was started properly; otherwise the
  // catalogue's planning figure, which is what the office quoted for.
  const durationMinutes = job.startedAt
    ? elapsedMinutes(job.startedAt, completedAt)
    : job.serviceActivity.defaultDurationMinutes;

  await prisma.job.update({
    where: { id: job.id },
    data: {
      durationMinutes,
      // Filing the report IS the completion: a report that left the job sitting
      // in IN_PROGRESS would stay on the dispatch board forever.
      completedAt,
      status: 'COMPLETED',
    },
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'SUBMIT_SERVICE_REPORT',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: {
      reference: job.reference,
      technicianId,
      durationMinutes,
      followUpRequired: data.followUpRequired,
    },
    ipAddress: ip,
    userAgent,
  });

  const suggestedFollowUp = data.followUpRequired
    ? {
        activityId: job.serviceActivityId,
        inDays: data.followUpInDays ?? DEFAULT_FOLLOW_UP_DAYS,
      }
    : null;

  return { job: await getJob(job.id, actor), serviceReport, suggestedFollowUp };
}

// === Dispatch screen ===

/**
 * The day board.
 *
 * Office only, and deliberately so: a technician asking for the day board is
 * asking for other people's jobs and other customers' addresses. Their view is
 * the filtered list endpoint, which forces them to their own assignments.
 *
 * Grouped in the application rather than with two queries and a merge: one day is
 * one bounded result set (a technician cannot be in more places than there are
 * sites), and the grouping is what makes the screen readable - a flat list of
 * forty visits with a technician name repeated is not a dispatch board.
 */
export async function dayBoard(query, actor) {
  assertMayDispatch(actor);

  const { start, end } = dayBounds(query.date);

  const jobs = await prisma.job.findMany({
    where: {
      status: { in: BOARD_STATUSES },
      scheduledDate: { gte: start, lt: end },
      assignedTechnicianId: query.technicianId,
    },
    // Unassigned first (nulls sort first), then each technician's day in booking
    // order: the shape a dispatcher reads down, not an arbitrary database order.
    orderBy: [{ assignedTechnicianId: 'asc' }, { scheduledDate: 'asc' }],
    select: BOARD_SELECT,
  });

  const unassigned = [];
  const buckets = new Map();

  for (const job of jobs) {
    if (!job.assignedTechnicianId) {
      unassigned.push(job);
      continue;
    }
    if (!buckets.has(job.assignedTechnicianId)) {
      buckets.set(job.assignedTechnicianId, { technician: job.assignedTechnician, jobs: [] });
    }
    buckets.get(job.assignedTechnicianId).jobs.push(job);
  }

  const byTechnician = [...buckets.values()].map((bucket) => ({
    technician: bucket.technician,
    jobs: bucket.jobs,
    // High and urgent are counted rather than filtered because they are the only
    // two numbers anyone reads off a dispatch screen before deciding the order
    // of the day.
    totals: {
      jobs: bucket.jobs.length,
      highPriority: bucket.jobs.filter((job) => job.priority === 'HIGH').length,
      urgent: bucket.jobs.filter((job) => job.priority === 'URGENT').length,
    },
  }));

  return { date: start, unassigned, byTechnician };
}

// === Contract generation ===

/**
 * Walk a date forward by one contract interval.
 *
 * The month-based steps use setMonth rather than 30 days: a MONTHLY contract that
 * lands on 31 January has to be re-booked in February, and "the same day of the
 * following month" is what both the customer and the office expect to read off
 * the calendar. JS rolls a 31 January + 1 month into March, which is the closest
 * a plain Date gets without a calendar library.
 */
function addInterval(date, frequency) {
  const next = new Date(date);
  if (frequency === 'WEEKLY' || frequency === 'BIWEEKLY') {
    next.setDate(next.getDate() + FREQUENCY_INTERVAL_DAYS[frequency]);
    return next;
  }
  if (frequency === 'MONTHLY' || frequency === 'QUARTERLY') {
    next.setMonth(next.getMonth() + (frequency === 'MONTHLY' ? 1 : 3));
    return next;
  }
  return null;
}

/**
 * Turn a signed agreement into booked visits.
 *
 * IDEMPOTENT, deliberately. A dispatcher re-running a period - because they
 * widened it, because the end date moved, because they were not sure the first run
 * worked - must not double-book a customer. Every date that already has a job on
 * that site for that activity is skipped and counted, and the caller sees
 * `skipped` next to `created` so a suspicious run is visible rather than silent.
 *
 * That is also why nothing here is an error for a duplicate: the only thing worse
 * than a double-booked visit is a dispatcher who cannot re-run their own schedule.
 */
export async function generateFromContract(contractId, data, actor, ip, userAgent) {
  assertMayDispatch(actor);

  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    select: {
      id: true,
      code: true,
      name: true,
      status: true,
      customerId: true,
      startDate: true,
      endDate: true,
      frequency: true,
      visitsPerPeriod: true,
      pricePerVisit: true,
      serviceActivityId: true,
      serviceActivity: { select: { id: true, name: true, isActive: true } },
      locations: { select: { locationId: true } },
      pests: { select: { pestTypeId: true } },
    },
  });
  if (!contract) {
    throw new AppError('Contract not found.', { statusCode: 404, code: 'CONTRACT_NOT_FOUND' });
  }
  if (contract.status !== 'ACTIVE') {
    throw new AppError('Visits can only be generated from an active contract.', {
      statusCode: 409,
      code: 'CONTRACT_NOT_ACTIVE',
      details: { status: contract.status },
    });
  }
  if (!contract.serviceActivity.isActive) {
    throw new AppError("This contract's service activity has been retired.", {
      statusCode: 409,
      code: 'ACTIVITY_INACTIVE',
      details: { serviceActivityId: contract.serviceActivityId },
    });
  }
  if (!CALENDAR_DAYS.includes(contract.frequency)) {
    throw new AppError('This contract has no usable frequency.', {
      statusCode: 409,
      code: 'CONTRACT_FREQUENCY_UNSUPPORTED',
      details: { frequency: contract.frequency },
    });
  }

  // Only the sites the agreement actually names. A dispatcher asking for a site
  // that is not on the contract gets the ids back, because the usual cause is a
  // site that moved between contracts and the answer is a different contract.
  const onContract = contract.locations.map((row) => row.locationId);
  const requested = data.locationIds?.length ? data.locationIds : onContract;
  const locationIds = requested.filter((locationId) => onContract.includes(locationId));

  const offContract = [...new Set(requested)].filter(
    (locationId) => !onContract.includes(locationId),
  );
  if (offContract.length > 0) {
    throw new AppError('Some of those locations are not on this contract.', {
      statusCode: 400,
      code: 'LOCATION_NOT_ON_CONTRACT',
      details: { locationIds: offContract },
    });
  }

  // A period that ends before the agreement even began is a mistyped range, not
  // an empty schedule: saying so is far more useful than creating nothing.
  if (data.periodEnd < contract.startDate) {
    throw new AppError('That period is entirely before the contract started.', {
      statusCode: 400,
      code: 'PERIOD_BEFORE_CONTRACT',
      details: { contractStartDate: contract.startDate, periodStart: data.periodStart },
    });
  }

  // The contract's own end date caps the walk: a signed agreement that expired
  // last month must not quietly produce visits for next month.
  const lastDate =
    contract.endDate && contract.endDate < data.periodEnd ? contract.endDate : data.periodEnd;

  // One read for the whole run, so the skip test costs the same whether the
  // dispatcher asked for one week or a quarter. Day-granular, matching the
  // validator's 'YYYY-MM-DD' -> UTC midnight conversion and the routing unit.
  const existing = await prisma.job.findMany({
    where: {
      locationId: { in: locationIds },
      serviceActivityId: contract.serviceActivityId,
      scheduledDate: { gte: data.periodStart, lte: lastDate },
    },
    select: { id: true, reference: true, locationId: true, scheduledDate: true },
  });
  const taken = new Set(existing.map((job) => `${job.locationId}|${dayKey(job.scheduledDate)}`));

  const plan = [];
  let skipped = 0;

  for (const locationId of locationIds) {
    // visitsPerPeriod visits from the start of the range, then repeated at the
    // contract's interval - the period is the anchor, the interval is the step.
    let cursor = new Date(data.periodStart);
    for (let visit = 0; visit < contract.visitsPerPeriod; visit += 1) {
      if (cursor > lastDate) break;
      if (taken.has(`${locationId}|${dayKey(cursor)}`)) {
        skipped += 1;
      } else {
        taken.add(`${locationId}|${dayKey(cursor)}`);
        plan.push({ locationId, scheduledDate: new Date(cursor) });
      }
      const next = addInterval(cursor, contract.frequency);
      if (!next) break;
      cursor = next;
    }
  }

  const chargeAmount = new Prisma.Decimal(contract.pricePerVisit);
  const pestTypeIds = contract.pests.map((row) => row.pestTypeId);

  // One transaction for the whole run: a half-generated month is a customer told
  // they have visits booked that do not exist, and the dispatcher has no way of
  // telling which half is real.
  const created = await prisma.$transaction(async (tx) => {
    const rows = [];
    for (const entry of plan) {
      const job = await createWithReference(tx.job, {
        prefix: references.job(entry.scheduledDate),
        referenceKey: 'reference',
        data: {
          customerId: contract.customerId,
          locationId: entry.locationId,
          serviceActivityId: contract.serviceActivityId,
          scheduledDate: entry.scheduledDate,
          status: 'SCHEDULED',
          source: 'CONTRACT',
          chargeAmount,
          contractId: contract.id,
          createdById: actor.id,
        },
        select: {
          id: true,
          reference: true,
          locationId: true,
          scheduledDate: true,
          serviceActivity: { select: { id: true, name: true } },
        },
      });

      if (pestTypeIds.length > 0) {
        await tx.jobPest.createMany({
          data: pestTypeIds.map((pestTypeId) => ({ jobId: job.id, pestTypeId })),
        });
      }
      rows.push(job);
    }
    return rows;
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'GENERATE_CONTRACT_JOBS',
    resourceType: 'Contract',
    resourceId: contract.id,
    metadata: {
      code: contract.code,
      periodStart: data.periodStart.toISOString(),
      periodEnd: data.periodEnd.toISOString(),
      created: created.length,
      skipped,
    },
    ipAddress: ip,
    userAgent,
  });

  return { created: created.length, skipped, jobs: created };
}
