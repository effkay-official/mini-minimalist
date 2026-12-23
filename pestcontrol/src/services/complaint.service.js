import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { assertCustomerScope } from '../middleware/auth.js';
import { paginate } from '../utils/pagination.js';
import { createWithReference, references } from '../utils/reference.js';
import { logAudit } from './audit.service.js';

/**
 * Complaint service - the complaint book, and every prisma.* call in it.
 *
 * THE DOMAIN TRUTH: this table records "the customer says we let them down",
 * scoped to one Customer and one Location, and - critically - optionally to the
 * Job that caused it. That link is not bookkeeping, it is the whole point: a
 * complaint with a job behind it is a service failure we can name, and a
 * complaint without one is usually a phone call we did not answer or a bill we
 * got wrong. Everything that makes those two questions answerable lives here.
 *
 * RULES THAT ARE NOT NEGOTIABLE, and why:
 *   - A complaint's `reference` is minted here (CMP-2026-0007) and is never
 *     accepted from a client: it is what the customer quotes back to us.
 *   - A `jobId` must belong to the same customer AND the same location as the
 *     complaint. A complaint attached to somebody else's job would poison the
 *     service-quality reporting for both accounts, silently and permanently.
 *   - `isVisibleToCustomer` is derived here, never taken from the request body.
 *   - Money columns are Prisma.Decimal, in and out. Never float arithmetic.
 *   - Nothing here is ever hard-deleted. A complaint is a legal and regulatory
 *     record: it is closed or rejected, never removed. Deleting the row would
 *     also cascade away the whole answer chain and the status history, which is
 *     the evidence a disputed complaint is made of.
 */

// === Roles and priority ranks ===

// The complaint desk. Ownership and the office-only actions are gated on this
// list rather than on "not a customer", so a role added to the schema later
// starts out denied instead of silently inheriting desk powers.
const DESK_ROLES = ['ADMIN', 'DISPATCHER'];

// Priority as a number so "at least HIGH" is arithmetic and a future enum member
// cannot slip past a hand-written chain of comparisons.
const PRIORITY_RANK = { LOW: 0, NORMAL: 1, HIGH: 2, CRITICAL: 3 };

// === Status vocabulary ===

/**
 * Still live work. A complaint in one of these keeps both SLA clocks running and
 * belongs on somebody's queue; every "is it overdue?" filter in this file is
 * built on exactly this list so there is one answer, not three.
 */
const OPEN_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'ACTION_PLANNED'];

/**
 * Where the complaint desk stops working on it. RESOLVED is the remedy delivered
 * and the customer has not confirmed yet, CLOSED is the end of the record, and
 * REJECTED is our considered answer that this was not a service failure.
 */
const TERMINAL_STATUSES = ['RESOLVED', 'CLOSED', 'REJECTED'];

/**
 * The only legal moves, written out rather than derived.
 *
 * Deliberately explicit. A complaint that has been REJECTED or CLOSED is a
 * permanent record of what we told the customer and why, and a complaint that
 * sits in RESOLVED is a promise that the remedy has been delivered. A permissive
 * "any state to any state" rule lets a mis-click in a status dropdown silently
 * rewrite that record: the complaint reopens, nobody is paged, and the customer
 * who was told "we have closed your complaint" now finds an open one. The only
 * way back out of a closed record is a recorded transition, and it says who did
 * it.
 */
const STATUS_TRANSITIONS = {
  OPEN: ['ACKNOWLEDGED', 'INVESTIGATING', 'REJECTED'],
  ACKNOWLEDGED: ['INVESTIGATING', 'ACTION_PLANNED', 'RESOLVED', 'REJECTED'],
  INVESTIGATING: ['ACTION_PLANNED', 'RESOLVED', 'REJECTED'],
  ACTION_PLANNED: ['RESOLVED', 'REJECTED', 'INVESTIGATING'],
  // Reopening a resolved complaint is legal on purpose: the customer comes back
  // and the pest is still there. It is not legal from CLOSED, because closing is
  // the point at which the answer stops changing.
  RESOLVED: ['CLOSED', 'INVESTIGATING'],
  CLOSED: [],
  // A rejected complaint can be reopened by someone who found new evidence, and
  // the status history is what shows that this happened.
  REJECTED: ['INVESTIGATING'],
};

/** Pure map lookup - the caller has already loaded the record. */
export function isLegalTransition(from, to) {
  return (STATUS_TRANSITIONS[from] ?? []).includes(to);
}

// === SLA ===

/**
 * How much of the configured target a priority buys.
 *
 * env.sla.firstResponseHours and env.sla.resolutionHours are the NORMAL target,
 * so the multipliers below are relative to what the office has already promised
 * a normal complaint. CRITICAL is an injury, a chemical exposure or a regulator:
 * the customer is either in a hospital or has a lawyer, and a 4-hour
 * acknowledgement is a company-ending answer. LOW is a nuisance call, and
 * stretching it to 8 hours costs nothing because the desk works in days anyway.
 */
const PRIORITY_SLA_FACTOR = { LOW: 2, NORMAL: 1, HIGH: 0.5, CRITICAL: 0.25 };

// A multiplier can only shrink the target, never below an hour: "respond in 0
// milliseconds" is not a service level, it is a rounding artefact of a tight
// factor on a small baseline.
const MIN_SLA_HOURS = 1;

const HOUR_MS = 3_600_000;

/**
 * The general form, with optional baseline overrides.
 */
export function computeSla(priority, now = new Date(), options = {}) {
  const firstResponseHours = options.firstResponseHours ?? env.sla.firstResponseHours;
  const resolutionHours = options.resolutionHours ?? env.sla.resolutionHours;
  const factor = PRIORITY_SLA_FACTOR[priority] ?? PRIORITY_SLA_FACTOR.NORMAL;

  const responseWindow = Math.max(MIN_SLA_HOURS, firstResponseHours * factor);
  const resolutionWindow = Math.max(MIN_SLA_HOURS, resolutionHours * factor);

  return {
    responseDueAt: new Date(now.getTime() + responseWindow * HOUR_MS),
    resolutionDueAt: new Date(now.getTime() + resolutionWindow * HOUR_MS),
  };
}

/**
 * What the rest of the module calls: the two deadlines for a complaint raised at
 * `priority` at `now`, both starting their clocks at that instant.
 */
export function slaFor(priority, now = new Date(), options = {}) {
  return computeSla(priority, now, options);
}

// === Query shapes ===

const CUSTOMER_SUMMARY = { id: true, code: true, name: true };
const LOCATION_SUMMARY = { id: true, label: true, city: true };

// One shape for every person-shaped relation: the answer to "who answered me?"
// must not change because somebody edited a role, and the role is worth seeing
// next to the name to tell an acknowledgement from a dispatcher's follow-up.
const PERSON_SUMMARY = { id: true, name: true, role: true };

const LIST_INCLUDE = {
  customer: { select: CUSTOMER_SUMMARY },
  location: { select: LOCATION_SUMMARY },
  // The job is on the row so the desk can judge it without a second request:
  // a complaint against a visit three weeks ago is a different conversation to
  // one against this morning's.
  job: { select: { id: true, reference: true, scheduledDate: true } },
  owner: { select: PERSON_SUMMARY },
  _count: { select: { responses: true } },
};

const DETAIL_INCLUDE = {
  customer: {
    select: { ...CUSTOMER_SUMMARY, status: true, contactName: true, email: true, phone: true },
  },
  location: {
    select: {
      ...LOCATION_SUMMARY,
      type: true,
      addressLine1: true,
      accessNotes: true,
      siteContactName: true,
      siteContactPhone: true,
      isPrimary: true,
    },
  },
  // The visit that went wrong, with the activity it was for and who did it.
  job: {
    select: {
      id: true,
      reference: true,
      scheduledDate: true,
      status: true,
      serviceActivity: { select: { name: true } },
      assignedTechnician: { select: { name: true } },
    },
  },
  pestType: { select: { id: true, code: true, name: true, defaultSeverity: true } },
  owner: { select: PERSON_SUMMARY },
  createdBy: { select: PERSON_SUMMARY },
  remedialJob: { select: { id: true, reference: true, status: true, scheduledDate: true } },
  // The answer chain and the status trail are the complaint's evidence, and both
  // are read in order - "the third response" has to mean one specific thing.
  responses: {
    include: { author: { select: PERSON_SUMMARY } },
    orderBy: { sequence: 'asc' },
  },
  statusHistory: {
    include: { changedBy: { select: PERSON_SUMMARY } },
    orderBy: { createdAt: 'asc' },
  },
};

// Selections for the write paths: only what a rule actually needs, so a load can
// never be fat enough to tempt a later edit into copying a whole row around.
const INTAKE_SELECT = {
  id: true,
  reference: true,
  customerId: true,
  locationId: true,
  jobId: true,
  pestTypeId: true,
  category: true,
  priority: true,
  status: true,
  ownerId: true,
};

const RESPONSE_SELECT = {
  id: true,
  status: true,
  firstResponseAt: true,
  responseDueAt: true,
  resolutionDueAt: true,
  isEscalated: true,
  escalationLevel: true,
};

const STATUS_SELECT = {
  id: true,
  status: true,
  resolutionDueAt: true,
  resolvedAt: true,
  closedAt: true,
  isEscalated: true,
  escalationLevel: true,
};

const REMEDIAL_SELECT = {
  id: true,
  reference: true,
  subject: true,
  customerId: true,
  locationId: true,
  jobId: true,
  remedialJobId: true,
  status: true,
  priority: true,
};

// How many open complaints are sampled when ranking the worst-performing service
// activities. Prisma cannot group by a relation's field, so the reduction below
// runs in JS; a bound keeps a five-year-old complaint book from being pulled
// into memory to count six activities.
const ACTIVITY_SAMPLE_LIMIT = 1000;

// Two dispatchers can claim the same response number in the same millisecond.
// The unique index on (complaintId, sequence) is the arbiter and the loser
// re-reads the maximum and tries again; two retries is far beyond a realistic
// collision, and the third failure is a real problem worth a 500.
const RESPONSE_SEQUENCE_ATTEMPTS = 3;

// === Small maths helpers ===

// Elapsed and remaining time, rounded to a tenth. A queue badge showing
// "0.0000001 hours" is noise; a tenth of an hour is about six minutes, which is
// the resolution anybody reading a deadline actually has.
const round1 = (value) => Math.round(value * 10) / 10;
const minutesBetween = (from, to) => round1((to - from) / 60_000);
const hoursBetween = (from, to) => round1((to - from) / HOUR_MS);

const average = (values) =>
  values.length > 0
    ? Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100
    : null;

const toCountMap = (rows, key) =>
  Object.fromEntries(rows.map((row) => [row[key], row._count._all]));

// === Errors and guards ===

function complaintNotFound() {
  return new AppError('Complaint not found.', { statusCode: 404, code: 'COMPLAINT_NOT_FOUND' });
}

/**
 * Who is allowed to run the complaint book.
 *
 * Technicians are excluded on purpose. They answer the phone about a visit and
 * they know the truth about what happened on site, but triaging, judging and
 * closing a complaint is a commercial decision the office makes - and letting a
 * technician mark their own visit "not our fault" would defeat the purpose of
 * the record.
 */
function assertDeskActor(actor) {
  if (!DESK_ROLES.includes(actor.role)) {
    throw new AppError('Only the complaint desk can perform this action.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
}

/**
 * The customer a caller is confined to, or null when they are staff.
 *
 * Every read funnels through this, which is the only reason a portal login
 * cannot reach another account's complaints by guessing an id.
 */
async function buildScope(actor) {
  return assertCustomerScope(actor);
}

/**
 * Load a complaint the caller is allowed to see, or 404.
 *
 * A portal login asking for somebody else's reference gets exactly the same
 * answer as one asking for a reference that was never issued: "forbidden, but
 * it exists" is free confirmation that a competitor's complaint is real, and
 * confirming existence is the one thing the scope check must not do.
 */
async function findComplaintOrFail(id, scope, shape) {
  const complaint = await prisma.complaint.findFirst({
    where: { id, ...(scope ? { customerId: scope } : {}) },
    ...shape,
  });
  if (!complaint) throw complaintNotFound();
  return complaint;
}

/**
 * The owner has to be somebody who can actually run a complaint.
 */
async function assertDeskOwner(ownerId) {
  const owner = await prisma.user.findUnique({
    where: { id: ownerId },
    select: { id: true, role: true },
  });
  if (!owner || !DESK_ROLES.includes(owner.role)) {
    throw new AppError('A complaint can only be owned by an admin or a dispatcher.', {
      statusCode: 400,
      code: 'INVALID_OWNER',
      details: { ownerId },
    });
  }
  return owner;
}

/**
 * The single integrity gate of this domain, shared by intake and triage so a
 * complaint cannot be linked to the wrong visit on the way in and then quietly
 * re-pointed later.
 *
 * The site must belong to the customer the complaint is filed against, and the
 * job - if there is one - must belong to that customer AND to that same site.
 * The second half is the important one: a complaint attached to another
 * customer's job would be counted against that customer's service quality and
 * against our technician's, from evidence about a completely different site.
 * That is a reporting error nobody would ever find.
 */
async function verifyIntakeLinks({ customerId, locationId, jobId, pestTypeId, ownerId }) {
  const location = await prisma.location.findUnique({
    where: { id: locationId },
    select: { id: true, customerId: true },
  });
  if (!location || location.customerId !== customerId) {
    throw new AppError('That site does not belong to this customer.', {
      statusCode: 400,
      code: 'LOCATION_NOT_IN_CUSTOMER',
      details: { locationIds: [locationId], customerId },
    });
  }

  if (pestTypeId) {
    const pestType = await prisma.pestType.findUnique({
      where: { id: pestTypeId },
      select: { id: true },
    });
    if (!pestType) {
      throw new AppError('Pest type not found.', {
        statusCode: 400,
        code: 'PEST_TYPE_NOT_FOUND',
        details: { pestTypeId },
      });
    }
  }

  if (jobId) {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
      select: { id: true, customerId: true, locationId: true },
    });
    if (!job || job.customerId !== customerId || job.locationId !== locationId) {
      throw new AppError('That job was not carried out for this customer at this site.', {
        statusCode: 400,
        code: 'JOB_NOT_FOR_CUSTOMER',
        details: { jobId, customerId, locationId },
      });
    }
  }

  if (ownerId) await assertDeskOwner(ownerId);
}

/** Priority is never allowed to sit below HIGH once a complaint is escalated. */
function atLeastHigh(priority) {
  return PRIORITY_RANK[priority] >= PRIORITY_RANK.HIGH ? priority : 'HIGH';
}

// The only fields triage may touch, and the only keys it copies into the audit's
// from/to pair. A field that is not on this list cannot be triaged, which is
// what keeps "edit the complaint" from quietly becoming a general-purpose
// update endpoint: subject, description and the reporter's details are the
// customer's words and are not ours to rewrite.
const TRIAGE_FIELDS = ['category', 'priority', 'locationDetail', 'ownerId', 'jobId', 'pestTypeId'];

// === Reads ===

/**
 * The complaint queue.
 *
 * Every filter is ANDed with the caller's scope, so a portal login asking for
 * "all RESOLVED complaints from customer X" can only ever be narrowed by the
 * customerId it supplies, never widened by it.
 */
export async function listComplaints(query, actor) {
  const scope = await buildScope(actor);
  const now = new Date();

  // Two filters can both want an OR (breached, and the free-text search), and a
  // single `where` has room for exactly one. Collecting them into AND keeps both
  // working instead of letting whichever was built last silently win.
  const andFilters = [];

  if (query.breached) {
    andFilters.push({
      OR: [
        // Past the first-response deadline and nobody has said anything yet.
        { responseDueAt: { lt: now }, firstResponseAt: null, status: { in: OPEN_STATUSES } },
        // Answered, but never actually fixed and now past the resolution date.
        { resolutionDueAt: { lt: now }, resolvedAt: null, status: { in: OPEN_STATUSES } },
      ],
    });
  }

  if (query.search) {
    andFilters.push({
      OR: [
        { reference: { contains: query.search, mode: 'insensitive' } },
        { subject: { contains: query.search, mode: 'insensitive' } },
      ],
    });
  }

  const where = {
    ...(scope ? { customerId: scope } : query.customerId ? { customerId: query.customerId } : {}),
    status: query.status,
    priority: query.priority,
    category: query.category,
    channel: query.channel,
    locationId: query.locationId,
    jobId: query.jobId,
    // assignedToMe wins over ownerId: it is the narrower, more deliberate
    // statement of intent. It is meaningless for a portal login anyway - the
    // office owns complaints, never the customer - and the scope above has
    // already decided that set.
    ...(query.assignedToMe
      ? { ownerId: actor.id }
      : query.ownerId
        ? { ownerId: query.ownerId }
        : {}),
    ...(query.escalated === undefined ? {} : { isEscalated: query.escalated }),
    ...(query.from || query.to
      ? {
          createdAt: {
            ...(query.from ? { gte: query.from } : {}),
            ...(query.to ? { lte: query.to } : {}),
          },
        }
      : {}),
    ...(andFilters.length > 0 ? { AND: andFilters } : {}),
  };

  return paginate(prisma.complaint, {
    where,
    page: query.page,
    limit: query.limit,
    // reference is the tie-break so pagination is stable when a page boundary
    // falls between two complaints with the same createdAt - without it, rows
    // repeat and vanish as new complaints arrive.
    orderBy: [{ [query.sort]: 'desc' }, { reference: 'desc' }],
    include: LIST_INCLUDE,
  });
}

/**
 * One complaint, whole: the answer chain and the status trail in order.
 */
export async function getComplaint(id, actor) {
  const scope = await buildScope(actor);
  const complaint = await findComplaintOrFail(id, scope, { include: DETAIL_INCLUDE });
  return scope ? forCustomerPortal(complaint) : complaint;
}

/**
 * Strip the responses a portal login must never read.
 *
 * Prisma cannot filter one to-many relation in the same query that includes the
 * others, so the visibility rule is applied here - before the object leaves the
 * service, which is the only place it can be applied safely. Internal notes go
 * with their rows, and are stripped again from the rows that survive, because a
 * dispatcher's note on a phone call is exactly as internal as one on a NO_REPLY.
 */
function forCustomerPortal(complaint) {
  return {
    ...complaint,
    responses: complaint.responses
      .filter((response) => response.isVisibleToCustomer)
      .map((response) => withoutInternalFields(response)),
  };
}

// Listed rather than destructured away: everything else on a response is
// something the customer is entitled to read, and a new column should be visible
// by default. Only this one is ours.
const INTERNAL_RESPONSE_FIELDS = ['internalNotes'];

const withoutInternalFields = (response) =>
  Object.fromEntries(
    Object.entries(response).filter(([field]) => !INTERNAL_RESPONSE_FIELDS.includes(field)),
  );

/**
 * The SLA position of one complaint, flattened for a queue badge or a status bar.
 *
 * Every "not applicable yet" value is null, never a zero: minutesToFirstResponse
 * of 0 would read as "we answered instantly" on a complaint that has not been
 * answered at all, and a fabricated zero is the one number nobody questions.
 */
export async function complaintSla(id, actor) {
  const scope = await buildScope(actor);
  const complaint = await findComplaintOrFail(id, scope, {
    select: {
      reference: true,
      priority: true,
      status: true,
      createdAt: true,
      responseDueAt: true,
      firstResponseAt: true,
      resolutionDueAt: true,
      resolvedAt: true,
      isEscalated: true,
      escalationLevel: true,
    },
  });

  const now = new Date();
  const isOpen = OPEN_STATUSES.includes(complaint.status);

  // A late answer stays late once it has been given: the breach is a fact about
  // what happened, not a snapshot that heals when the customer replies.
  const responseBreached = complaint.firstResponseAt
    ? complaint.firstResponseAt > complaint.responseDueAt
    : isOpen && complaint.responseDueAt < now;
  const resolutionBreached = complaint.resolvedAt
    ? complaint.resolvedAt > complaint.resolutionDueAt
    : isOpen && complaint.resolutionDueAt < now;

  return {
    reference: complaint.reference,
    priority: complaint.priority,
    status: complaint.status,
    responseDueAt: complaint.responseDueAt,
    firstResponseAt: complaint.firstResponseAt,
    minutesToFirstResponse: complaint.firstResponseAt
      ? minutesBetween(complaint.createdAt, complaint.firstResponseAt)
      : null,
    responseMet: complaint.firstResponseAt ? !responseBreached : null,
    resolutionDueAt: complaint.resolutionDueAt,
    resolvedAt: complaint.resolvedAt,
    hoursToResolution: complaint.resolvedAt
      ? hoursBetween(complaint.createdAt, complaint.resolvedAt)
      : null,
    resolutionMet: complaint.resolvedAt ? !resolutionBreached : null,
    responseBreached,
    resolutionBreached,
    // Signed on purpose: negative means the deadline has already passed, and
    // that is information a queue badge needs.
    hoursToResponseDeadline: hoursBetween(now, complaint.responseDueAt),
    hoursToResolutionDeadline: hoursBetween(now, complaint.resolutionDueAt),
    isOpen,
    escalated: complaint.isEscalated,
    escalationLevel: complaint.escalationLevel,
  };
}

/**
 * How the complaint book is doing.
 *
 * Office only: this is the company's own view of its own service, and a portal
 * login being able to see that it is our worst-performing activity for that
 * customer is a conversation nobody wants to have through a filter.
 */
export async function complaintMetrics(actor) {
  assertDeskActor(actor);

  const now = new Date();
  const openWhere = { status: { in: OPEN_STATUSES } };

  // Thirteen independent reads, run concurrently: this is the screen the office
  // opens on when the complaint desk is drowning, and it should not take the sum
  // of thirteen round trips to paint.
  const [
    byStatusRows,
    byCategoryRows,
    byPriorityRows,
    openTotal,
    unassignedTotal,
    escalatedOpenTotal,
    breachedResponse,
    breachedResolution,
    respondedComplaints,
    resolvedComplaints,
    satisfaction,
    topCustomerGroups,
    activitySample,
  ] = await Promise.all([
    prisma.complaint.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.complaint.groupBy({ by: ['category'], _count: { _all: true } }),
    prisma.complaint.groupBy({ by: ['priority'], _count: { _all: true } }),
    prisma.complaint.count({ where: openWhere }),
    prisma.complaint.count({ where: { ...openWhere, ownerId: null } }),
    prisma.complaint.count({ where: { ...openWhere, isEscalated: true } }),
    prisma.complaint.count({
      where: { ...openWhere, firstResponseAt: null, responseDueAt: { lt: now } },
    }),
    prisma.complaint.count({
      where: { ...openWhere, resolvedAt: null, resolutionDueAt: { lt: now } },
    }),
    prisma.complaint.findMany({
      where: { firstResponseAt: { not: null } },
      select: { createdAt: true, firstResponseAt: true },
    }),
    prisma.complaint.findMany({
      where: { resolvedAt: { not: null } },
      select: { createdAt: true, resolvedAt: true },
    }),
    prisma.complaint.aggregate({ _avg: { satisfactionRating: true } }),
    prisma.complaint.groupBy({
      by: ['customerId'],
      where: openWhere,
      _count: { _all: true },
      orderBy: { _count: { customerId: 'desc' } },
      take: 5,
    }),
    // Prisma cannot group by a field that lives behind a relation, and the
    // activity is Job.serviceActivityId, so the worst activities are counted in
    // JS over a bounded recent sample rather than with a groupBy that does not
    // exist. See ACTIVITY_SAMPLE_LIMIT for why it is bounded.
    prisma.complaint.findMany({
      where: { ...openWhere, jobId: { not: null } },
      orderBy: { createdAt: 'desc' },
      take: ACTIVITY_SAMPLE_LIMIT,
      select: { job: { select: { serviceActivityId: true } } },
    }),
  ]);

  // Averages are the one number Prisma cannot produce. `_avg` only sums numeric
  // columns, and "how long did we take" is a difference between two DateTimes,
  // which the database would have to be asked to compute. Aggregating each column
  // separately would be wrong as well: the complaints with a first response are
  // not the same set as the complaints with a resolution, so averaging the two
  // timestamps separately and subtracting invents an answer. Reduce in JS over
  // the pairs instead.
  const averageMinutesToFirstResponse = average(
    respondedComplaints.map((row) => minutesBetween(row.createdAt, row.firstResponseAt)),
  );
  const averageHoursToResolution = average(
    resolvedComplaints.map((row) => hoursBetween(row.createdAt, row.resolvedAt)),
  );

  // Reduction, for the same "not behind a relation" reason as above.
  const activityCounts = new Map();
  for (const row of activitySample) {
    const activityId = row.job?.serviceActivityId;
    if (!activityId) continue;
    activityCounts.set(activityId, (activityCounts.get(activityId) ?? 0) + 1);
  }
  const topActivityIds = [...activityCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

  // Names for the two rankings, in one more concurrent pair. Nulls are kept
  // rather than dropped: a top-5 list that silently loses a row when a customer
  // was deleted is worse than one that says it could not find it.
  const [topCustomerRows, topActivityRows] = await Promise.all([
    topCustomerGroups.length > 0
      ? prisma.customer.findMany({
          where: { id: { in: topCustomerGroups.map((row) => row.customerId) } },
          select: CUSTOMER_SUMMARY,
        })
      : Promise.resolve([]),
    topActivityIds.length > 0
      ? prisma.serviceActivity.findMany({
          where: { id: { in: topActivityIds.map(([id]) => id) } },
          select: { id: true, code: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const customerById = new Map(topCustomerRows.map((customer) => [customer.id, customer]));
  const activityById = new Map(topActivityRows.map((activity) => [activity.id, activity]));

  return {
    byStatus: toCountMap(byStatusRows, 'status'),
    byCategory: toCountMap(byCategoryRows, 'category'),
    byPriority: toCountMap(byPriorityRows, 'priority'),
    openTotal,
    // Nobody owns these. They are the complaints that age quietly, because
    // nobody's name is attached to being told they are late.
    unassignedTotal,
    breachedResponse,
    breachedResolution,
    averageMinutesToFirstResponse,
    averageHoursToResolution,
    // Percentage of the open book that has been escalated. Zero on an empty
    // book is a true statement, not a missing one.
    escalationRate: openTotal > 0 ? round1((escalatedOpenTotal / openTotal) * 100) : 0,
    // Null when nobody has rated us yet, which is a different thing from a
    // rating of zero.
    averageSatisfactionRating:
      satisfaction._avg.satisfactionRating === null
        ? null
        : Math.round(satisfaction._avg.satisfactionRating * 100) / 100,
    topCustomers: topCustomerGroups.map((row) => ({
      id: row.customerId,
      code: customerById.get(row.customerId)?.code ?? null,
      name: customerById.get(row.customerId)?.name ?? null,
      openComplaints: row._count._all,
    })),
    topActivities: topActivityIds.map(([activityId, count]) => ({
      id: activityId,
      code: activityById.get(activityId)?.code ?? null,
      name: activityById.get(activityId)?.name ?? null,
      openComplaints: count,
    })),
  };
}

// === Writes ===

/**
 * THE INTAKE PATH. Everything about a new complaint is decided here.
 */
export async function createComplaint(data, actor, ip, userAgent) {
  const scope = await buildScope(actor);
  const now = new Date();

  // `origin` and `isRegulatory` are intake facts, not columns: they steer the
  // channel and the escalation fields below and must not be written as columns.
  const { origin, isRegulatory, ...fields } = data;

  // A portal login's customer comes from its session and never from the body: a
  // client-supplied customerId is the whole attack.
  const customerId = scope ?? fields.customerId;
  if (!customerId) {
    throw new AppError('A customer is required to log a complaint.', {
      statusCode: 400,
      code: 'CUSTOMER_REQUIRED',
    });
  }

  // Checked so a bad customerId gives the honest error. Without it, the site
  // check below would answer "that site does not belong to this customer" for an
  // account that simply does not exist.
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { id: true, code: true },
  });
  if (!customer) {
    throw new AppError('Customer not found.', { statusCode: 404, code: 'CUSTOMER_NOT_FOUND' });
  }

  const isPortalLogin = actor.role === 'CUSTOMER';

  // A customer cannot own the complaint: the office is what they are complaining
  // to, and "assigned to the customer" is a queue nobody works.
  const ownerId = isPortalLogin ? null : (fields.ownerId ?? null);

  await verifyIntakeLinks({
    customerId,
    locationId: fields.locationId,
    jobId: fields.jobId ?? null,
    pestTypeId: fields.pestTypeId ?? null,
    ownerId,
  });

  // A complaint a customer raised in the portal arrived in the portal, whatever
  // the client claims to have sent it from. Staff keep the supplied channel
  // because origin PORTAL for the office means "the customer sent this in and we
  // are writing it down", and the office knows which door it came through.
  const channel = isPortalLogin ? 'PORTAL' : fields.channel;

  // A regulator involved is non-negotiable, so the stored priority is floored at
  // HIGH whatever the body said. The validator already refuses the bad
  // combinations; this is the last line of defence for any other caller.
  const priority = isRegulatory ? atLeastHigh(fields.priority) : fields.priority;

  const { responseDueAt, resolutionDueAt } = slaFor(priority, now);

  const complaint = await createWithReference(prisma.complaint, {
    prefix: references.complaint(now),
    referenceKey: 'reference',
    data: {
      customerId,
      locationId: fields.locationId,
      jobId: fields.jobId ?? null,
      pestTypeId: fields.pestTypeId ?? null,
      category: fields.category,
      channel,
      priority,
      subject: fields.subject,
      description: fields.description,
      locationDetail: fields.locationDetail ?? null,
      occurredAt: fields.occurredAt ?? null,
      reporterName: fields.reporterName ?? null,
      reporterPhone: fields.reporterPhone ?? null,
      reporterEmail: fields.reporterEmail ?? null,
      ownerId,
      createdById: actor.id,
      // A regulatory complaint starts escalated at level 1 without anybody having
      // to remember to escalate it: by the time an inspector's letter arrives,
      // the level on the record is what proves we took it seriously on day one.
      isEscalated: isRegulatory,
      escalationLevel: isRegulatory ? 1 : 0,
      responseDueAt,
      resolutionDueAt,
      // Explicit zero rather than relying on the column default: the number the
      // office reads is the number that was asked for, not whatever the schema
      // happens to say today.
      compensationAmount: new Prisma.Decimal(0),
    },
  });

  // The trail entry follows the insert, in its own transaction, because the row
  // needs the generated reference first. From here on the complaint always has
  // an OPEN status change behind it, so "how did this get here" has an answer
  // from the very first second of its life.
  await prisma.$transaction(async (tx) => {
    await tx.complaintStatusChange.create({
      data: {
        complaintId: complaint.id,
        fromStatus: null,
        toStatus: 'OPEN',
        changedById: actor.id,
        note: 'Complaint logged',
      },
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_COMPLAINT',
    resourceType: 'Complaint',
    resourceId: complaint.id,
    metadata: {
      jobId: complaint.jobId,
      locationId: complaint.locationId,
      category: complaint.category,
      priority: complaint.priority,
      ownerId: complaint.ownerId,
      // The audit log is the only place intake origin can live - there is no
      // column for it - and it is what answers "how do customers actually reach
      // us", which is the number that decides whether the phone line or the
      // portal is worth investing in.
      origin,
      channel: complaint.channel,
    },
    ipAddress: ip,
    userAgent,
  });

  // Returned through the read path, so an intake response has exactly the shape
  // a later fetch would give.
  return getComplaint(complaint.id, actor);
}

/**
 * Triage: re-categorise, re-prioritise, assign, or attach the job once the desk
 * realises what it is actually looking at.
 */
export async function triageComplaint(id, data, actor, ip, userAgent) {
  assertDeskActor(actor);
  const scope = await buildScope(actor);
  const existing = await findComplaintOrFail(id, scope, { select: INTAKE_SELECT });

  // The same gate intake uses. A job attached here is just as capable of
  // poisoning the service-quality report as one attached at intake.
  await verifyIntakeLinks({
    customerId: existing.customerId,
    locationId: existing.locationId,
    jobId: data.jobId ?? undefined,
    pestTypeId: data.pestTypeId ?? undefined,
    ownerId: data.ownerId ?? undefined,
  });

  const now = new Date();
  const patch = {};
  const from = {};
  const to = {};

  // Explicitly one field at a time, and no .partial() anywhere: in zod 4 a
  // partial() does not neutralise a .default(), so a defaulted field would come
  // back as a value and quietly reset whatever the complaint already said.
  // ownerId, jobId and pestTypeId also accept null, which is the edit: unassign
  // the complaint, or unlink the visit it is sitting on.
  for (const field of TRIAGE_FIELDS) {
    if (data[field] !== undefined) {
      patch[field] = data[field];
      from[field] = existing[field];
      to[field] = data[field];
    }
  }

  // A priority change re-bases both clocks on now. Keeping the old deadlines
  // would be indefensible in both directions: a de-escalation would leave the
  // tighter deadline in place and fail complaints that now have none, and an
  // escalation would leave a deadline measured from an intake that happened
  // before anyone knew this was serious. The old and new targets both go into
  // the audit metadata so the change of clock is reconstructable.
  if (data.priority !== undefined && data.priority !== existing.priority) {
    Object.assign(patch, slaFor(data.priority, now));
  }

  const complaint = await prisma.complaint.update({ where: { id: existing.id }, data: patch });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'TRIAGE_COMPLAINT',
    resourceType: 'Complaint',
    resourceId: complaint.id,
    metadata: {
      changed: Object.keys(data),
      from,
      to,
      slaRecomputed: data.priority !== undefined && data.priority !== existing.priority,
      responseDueAt: complaint.responseDueAt,
      resolutionDueAt: complaint.resolutionDueAt,
    },
    ipAddress: ip,
    userAgent,
  });

  return getComplaint(complaint.id, actor);
}

/**
 * THE RESPONSE PATH, and the point of the whole module.
 *
 * Only staff may write here. A customer can read the answers we gave them, but
 * the words "we accept responsibility for this" are ours to write, and a portal
 * that let the complainant type them would make the whole chain worthless.
 */
export async function addResponse(id, data, actor, ip, userAgent) {
  if (actor.role === 'CUSTOMER') {
    throw new AppError('Only our staff can answer a complaint.', {
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  }
  // Staff-only endpoint, so there is no customer scope to narrow.
  const complaint = await findComplaintOrFail(id, null, { select: RESPONSE_SELECT });

  // Derived, never taken from the body. A NO_REPLY is an internal note, full
  // stop: if the client could set isVisibleToCustomer directly it could mark its
  // own "we did nothing" note as visible and hand the customer our internal
  // reasoning.
  const isVisibleToCustomer = data.channel !== 'NO_REPLY';

  // The message column is NOT NULL, so an internal note with no customer-facing
  // body stores an empty string. The note itself lives in internalNotes.
  const respondedAt = new Date();
  let response = null;

  for (let attempt = 1; attempt <= RESPONSE_SEQUENCE_ATTEMPTS; attempt += 1) {
    try {
      // The sequence, the first-response stamp and any status move all land
      // together: a response that exists without its number, or a complaint whose
      // SLA clock is running against a response nobody can see, are both states
      // the reporting can never recover from.
      response = await prisma.$transaction(async (tx) => {
        // max + 1, read and written inside this transaction. Two dispatchers
        // replying in the same millisecond both compute the same number, the
        // unique index on (complaintId, sequence) rejects the loser, and the
        // retry below re-reads the new maximum.
        const last = await tx.complaintResponse.findFirst({
          where: { complaintId: complaint.id },
          orderBy: { sequence: 'desc' },
          select: { sequence: true },
        });
        const sequence = (last?.sequence ?? 0) + 1;

        const created = await tx.complaintResponse.create({
          data: {
            complaintId: complaint.id,
            sequence,
            authorId: actor.id,
            // Denormalised on purpose: "who answered me" must not change later
            // because somebody edited a role in the users screen.
            authorRole: actor.role,
            type: data.type,
            channel: data.channel,
            message: data.message ?? '',
            internalNotes: data.internalNotes ?? null,
            actionTaken: data.actionTaken ?? null,
            chemicalUsed: data.chemicalUsed ?? null,
            followUpJobId: data.followUpJobId ?? null,
            isVisibleToCustomer,
            respondedAt,
          },
          include: { author: { select: PERSON_SUMMARY } },
        });

        const patch = {};

        // The response SLA clock starts here, on the first customer-visible
        // answer, and not when the complaint was logged: the office is judged on
        // when the customer heard from us, and an internal note nobody was
        // waiting for is not an answer. Only set once, and never overwritten, so
        // the breach cannot be rewritten by a second response.
        if (sequence === 1 && isVisibleToCustomer && !complaint.firstResponseAt) {
          patch.firstResponseAt = created.respondedAt;
        }

        // "We received it" is the single highest-value first contact there is,
        // and an ACKNOWLEDGEMENT is the status the customer is owed. Moving the
        // record to match the conversation is what stops a complaint sitting
        // OPEN with an answer already sent - which is how a real complaint gets
        // missed twice.
        const acknowledgementMove =
          data.type === 'ACKNOWLEDGEMENT' &&
          isLegalTransition(complaint.status, 'ACKNOWLEDGED') &&
          complaint.status !== 'ACKNOWLEDGED';
        // A rejection is a conclusion, so the record is moved to match it -
        // but only if the map allows, and only from the two states where telling
        // the customer "we do not accept this" is a legitimate next step.
        const rejectionMove =
          data.type === 'REJECTION' &&
          ['OPEN', 'ACKNOWLEDGED'].includes(complaint.status) &&
          isLegalTransition(complaint.status, 'REJECTED');

        let statusChange = null;
        if (acknowledgementMove) {
          patch.status = 'ACKNOWLEDGED';
          statusChange = {
            fromStatus: complaint.status,
            toStatus: 'ACKNOWLEDGED',
            note: 'Acknowledgement sent to the customer',
          };
        } else if (rejectionMove) {
          patch.status = 'REJECTED';
          statusChange = {
            fromStatus: complaint.status,
            toStatus: 'REJECTED',
            note: 'Rejected while responding',
          };
        }

        if (Object.keys(patch).length > 0) {
          await tx.complaint.update({ where: { id: complaint.id }, data: patch });
        }
        if (statusChange) {
          await tx.complaintStatusChange.create({
            data: { complaintId: complaint.id, changedById: actor.id, ...statusChange },
          });
        }

        return { created, statusChange, firstResponseAt: patch.firstResponseAt ?? null };
      });
      break;
    } catch (err) {
      const isSequenceCollision =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
      if (!isSequenceCollision || attempt === RESPONSE_SEQUENCE_ATTEMPTS) throw err;
      // Somebody else took this sequence number between our read and our insert.
      // The transaction rolled back, so simply read the new maximum and try.
    }
  }

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ADD_COMPLAINT_RESPONSE',
    resourceType: 'ComplaintResponse',
    resourceId: response.created.id,
    metadata: {
      complaintId: complaint.id,
      sequence: response.created.sequence,
      type: response.created.type,
      channel: response.created.channel,
      isVisibleToCustomer,
      startedResponseClock: Boolean(response.firstResponseAt),
      statusChange: response.statusChange?.toStatus ?? null,
    },
    ipAddress: ip,
    userAgent,
  });

  return response.created;
}

/**
 * Move the complaint along, and record why.
 */
export async function changeStatus(id, data, actor, ip, userAgent) {
  assertDeskActor(actor);
  const scope = await buildScope(actor);
  const complaint = await findComplaintOrFail(id, scope, { select: STATUS_SELECT });
  const now = new Date();
  const toStatus = data.toStatus;

  const extras = {};
  applyStatusExtras(data, extras);
  const hasExtras = Object.keys(extras).length > 0;

  // Setting the status a complaint is already in is the dispatcher clicking
  // twice, not a request to do anything new. The notes they typed in the same
  // breath are still worth saving, so the request is honoured without inventing
  // a second status-change entry in the trail.
  if (complaint.status === toStatus) {
    if (hasExtras) {
      await prisma.complaint.update({ where: { id: complaint.id }, data: extras });
    }
    return getComplaint(complaint.id, actor);
  }

  if (!isLegalTransition(complaint.status, toStatus)) {
    const allowed = STATUS_TRANSITIONS[complaint.status] ?? [];
    throw new AppError(
      TERMINAL_STATUSES.includes(complaint.status)
        ? `A ${complaint.status.toLowerCase()} complaint is a record of what we told the customer - it can only be reopened by a recorded investigation.`
        : `A complaint cannot move from ${complaint.status} to ${toStatus}.`,
      {
        statusCode: 409,
        code: 'INVALID_STATUS_TRANSITION',
        details: { from: complaint.status, to: toStatus, allowed },
      },
    );
  }

  const patch = { status: toStatus, ...extras };

  // Stamped once and never cleared. A complaint that goes RESOLVED ->
  // INVESTIGATING because the customer came back keeps the first resolution
  // date, because that is when we actually did the work.
  if (toStatus === 'RESOLVED' && !complaint.resolvedAt) patch.resolvedAt = now;
  if (toStatus === 'CLOSED' && !complaint.closedAt) patch.closedAt = now;

  // A late resolution is still a resolution. We were late - that is a fact to be
  // recorded, not a reason to stop the work, and blocking it would only leave
  // the customer waiting while the argument was settled. So the move goes
  // through and the complaint is escalated for the record, because a promise we
  // missed is exactly what the next escalation review needs to see.
  const isLateClosure =
    (toStatus === 'RESOLVED' || toStatus === 'CLOSED') && complaint.resolutionDueAt < now;
  if (isLateClosure && !complaint.isEscalated) {
    patch.isEscalated = true;
    patch.escalationLevel = complaint.escalationLevel + 1;
  }

  // The complaint and its trail entry appear together or not at all: a status
  // with no history line is how a complaint ends up unexplained.
  await prisma.$transaction(async (tx) => {
    await tx.complaint.update({ where: { id: complaint.id }, data: patch });
    await tx.complaintStatusChange.create({
      data: {
        complaintId: complaint.id,
        fromStatus: complaint.status,
        toStatus,
        changedById: actor.id,
        note: data.note ?? null,
      },
    });
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CHANGE_COMPLAINT_STATUS',
    resourceType: 'Complaint',
    resourceId: complaint.id,
    metadata: {
      from: complaint.status,
      to: toStatus,
      // Recorded because a missed resolution deadline is the thing the
      // post-mortem asks about, and by then the escalation flags have moved on.
      late: isLateClosure,
    },
    ipAddress: ip,
    userAgent,
  });

  return getComplaint(complaint.id, actor);
}

/** Root cause, notes, rating and money - only what was actually supplied. */
function applyStatusExtras(data, patch) {
  if (data.rootCause !== undefined) patch.rootCause = data.rootCause;
  if (data.resolutionNotes !== undefined) patch.resolutionNotes = data.resolutionNotes;
  if (data.satisfactionRating !== undefined) patch.satisfactionRating = data.satisfactionRating;
  if (data.customerFeedback !== undefined) patch.customerFeedback = data.customerFeedback;
  if (data.compensationAmount !== undefined) {
    patch.compensationAmount = new Prisma.Decimal(data.compensationAmount);
  }
}

/**
 * Raise it. Deliberately one-way: an escalation level only ever counts up.
 *
 * Putting a complaint back down is a new, higher-level decision - somebody has
 * to look again and say so - not the undo of an earlier one. If levels could
 * decrease, the record would show a complaint that was escalated to a
 * supervisor, un-escalated, and escalated again, with no way to tell whether it
 * is currently at level 1 or 3. Rewriting history is exactly what this table
 * exists to prevent.
 */
export async function escalateComplaint(id, data, actor, ip, userAgent) {
  assertDeskActor(actor);
  const scope = await buildScope(actor);
  const complaint = await findComplaintOrFail(id, scope, {
    select: { id: true, priority: true, escalationLevel: true },
  });

  // The level counts up every time, including on a complaint that is already
  // escalated. An escalated complaint is at least HIGH whatever was asked for:
  // "escalate this, but keep it a nuisance" is not a decision that can be honoured.
  const priority = atLeastHigh(data.bumpPriorityTo ?? complaint.priority);

  await prisma.complaint.update({
    where: { id: complaint.id },
    data: {
      isEscalated: true,
      escalationLevel: complaint.escalationLevel + 1,
      priority,
    },
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ESCALATE_COMPLAINT',
    resourceType: 'Complaint',
    resourceId: complaint.id,
    metadata: {
      reason: data.reason,
      from: complaint.priority,
      to: priority,
      escalationLevel: complaint.escalationLevel + 1,
    },
    ipAddress: ip,
    userAgent,
  });

  return getComplaint(complaint.id, actor);
}

/**
 * The free retreat.
 *
 * One complaint, one remedial job - enforced here rather than by a nullable
 * column, because a second visit is a different piece of work with its own
 * reason, its own reference and its own report, and that is a job raised through
 * the jobs module, not a second freebie bolted onto this complaint.
 */
export async function createRemedialJob(id, data, actor, ip, userAgent) {
  assertDeskActor(actor);
  const scope = await buildScope(actor);
  const complaint = await findComplaintOrFail(id, scope, { select: REMEDIAL_SELECT });

  if (complaint.remedialJobId) {
    throw new AppError('This complaint already has its remedial visit.', {
      statusCode: 409,
      code: 'REMEDIAL_JOB_EXISTS',
      details: { complaintId: complaint.id, remedialJobId: complaint.remedialJobId },
    });
  }

  const activity = await prisma.serviceActivity.findUnique({
    where: { id: data.serviceActivityId },
    select: { id: true, name: true, isActive: true },
  });
  if (!activity) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }
  // A retreat is a promise of work. Booking it against a retired activity means
  // nobody is certified or equipped to turn up, and the promise is broken twice.
  if (!activity.isActive) {
    throw new AppError('That service activity has been retired and cannot be dispatched.', {
      statusCode: 400,
      code: 'ACTIVITY_INACTIVE',
      details: { serviceActivityId: data.serviceActivityId },
    });
  }

  // Same integrity rule as the complaint's own job, one level down: a remedial
  // visit that points at somebody else's job as its origin would drag a stranger
  // into our service-quality history.
  if (data.technicianId) {
    const technician = await prisma.user.findUnique({
      where: { id: data.technicianId },
      select: { id: true, role: true },
    });
    if (!technician || technician.role !== 'TECHNICIAN') {
      throw new AppError('That user cannot be dispatched to a visit.', {
        statusCode: 400,
        code: 'INVALID_TECHNICIAN',
        details: { technicianId: data.technicianId },
      });
    }
  }

  // Assigned means dispatched, unassigned means on the board waiting for one:
  // the dispatcher's board shows exactly one of those two lists.
  const isUrgent = complaint.priority === 'CRITICAL' || complaint.priority === 'HIGH';

  const job = await createWithReference(prisma.job, {
    prefix: references.job(data.scheduledDate),
    referenceKey: 'reference',
    data: {
      customerId: complaint.customerId,
      locationId: complaint.locationId,
      serviceActivityId: activity.id,
      scheduledDate: data.scheduledDate,
      status: data.technicianId ? 'DISPATCHED' : 'SCHEDULED',
      priority: isUrgent ? 'URGENT' : 'HIGH',
      source: 'COMPLAINT',
      instructions:
        data.instructions ??
        `Remedial visit for complaint ${complaint.reference}: ${complaint.subject}`,
      assignedTechnicianId: data.technicianId ?? null,
      createdById: actor.id,
      // Zero, and it stays zero. A retreat is service recovery, never a bill:
      // the customer has already paid for the treatment that failed.
      chargeAmount: new Prisma.Decimal(0),
      // Points back at the visit that caused this, which is what makes the chain
      // complaint -> job -> complaint readable when a site keeps having problems.
      followUpOfJobId: complaint.jobId ?? null,
    },
    select: {
      id: true,
      reference: true,
      status: true,
      priority: true,
      source: true,
      scheduledDate: true,
      assignedTechnicianId: true,
      chargeAmount: true,
      instructions: true,
    },
  });

  // Booking the remedy is the complaint moving to "we know the cause and we are
  // doing something", so the record says that - when the map allows it. A
  // complaint already at REJECTED is left alone: promising a visit and refusing
  // the complaint are not both true.
  const moveToActionPlanned = isLegalTransition(complaint.status, 'ACTION_PLANNED');

  await prisma.$transaction(async (tx) => {
    await tx.complaint.update({
      where: { id: complaint.id },
      data: {
        remedialJobId: job.id,
        ...(moveToActionPlanned ? { status: 'ACTION_PLANNED' } : {}),
      },
    });
    if (moveToActionPlanned) {
      await tx.complaintStatusChange.create({
        data: {
          complaintId: complaint.id,
          fromStatus: complaint.status,
          toStatus: 'ACTION_PLANNED',
          changedById: actor.id,
          note: `Remedial visit ${job.reference} booked`,
        },
      });
    }
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_REMEDIAL_JOB',
    resourceType: 'Job',
    resourceId: job.id,
    metadata: {
      complaintId: complaint.id,
      complaintReference: complaint.reference,
      jobReference: job.reference,
      chargeAmount: '0',
    },
    ipAddress: ip,
    userAgent,
  });

  return { complaint: await getComplaint(complaint.id, actor), job };
}
