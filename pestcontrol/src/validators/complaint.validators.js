import { z } from 'zod';
import {
  id,
  isoDate,
  money,
  optionalEmail,
  optionalIsoDate,
  optionalPhone,
  paginationQuery,
  requiredText,
  search,
  text,
} from './common.validators.js';

/**
 * Complaint schemas - the complaint book.
 *
 * The `reference` (CMP-2026-0007) is absent from every schema here: it is the
 * number the office reads out over the phone, and the service mints it.
 *
 * TWO ENUMS MATTER MORE THAN THE REST. `category` is what the service-quality
 * report is built on - a complaint with a job behind it is our failure, one
 * without is usually a phone call we did not answer - and `priority` is the only
 * thing that moves the SLA deadlines.
 */

const COMPLAINT_CATEGORIES = [
  'SERVICE_QUALITY',
  'MISSED_VISIT',
  'DELAYED_VISIT',
  'POOR_RESULTS',
  'RECURRENCE',
  'OVERCHARGING',
  'PROPERTY_DAMAGE',
  'SAFETY_CONCERN',
  'COMMUNICATION',
  'OTHER',
];

const COMPLAINT_CHANNELS = [
  'PHONE',
  'SMS',
  'EMAIL',
  'WHATSAPP',
  'IN_PERSON',
  'PORTAL',
  'SOCIAL_MEDIA',
];

const COMPLAINT_PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'];

const COMPLAINT_STATUSES = [
  'OPEN',
  'ACKNOWLEDGED',
  'INVESTIGATING',
  'ACTION_PLANNED',
  'RESOLVED',
  'CLOSED',
  'REJECTED',
];

const RESPONSE_TYPES = [
  'ACKNOWLEDGEMENT',
  'CLARIFICATION',
  'SITE_VISIT',
  'RETREAT',
  'CORRECTIVE_ACTION',
  'GOODWILL_CREDIT',
  'COMPENSATION',
  'UPDATE',
  'REJECTION',
  'CLOSURE',
];

const RESPONSE_CHANNELS = ['PHONE', 'SMS', 'EMAIL', 'WHATSAPP', 'IN_PERSON', 'PORTAL', 'NO_REPLY'];

// Where the complaint entered the office's awareness, as opposed to how the
// customer told us. DISPATCHER is a phone call taken by the desk; PORTAL means it
// came through the customer portal (by the customer themselves, or relayed by
// the office on their behalf).
const COMPLAINT_ORIGINS = ['DISPATCHER', 'PORTAL'];

// A regulator only ever turns up over a safety incident or damage to property.
const REGULATORY_CATEGORIES = ['SAFETY_CONCERN', 'PROPERTY_DAMAGE'];

// Response types that can legitimately create a visit, so only they may point at
// a follow-up job. A "we sent an update" email has no visit attached to it.
const JOB_BEARING_RESPONSE_TYPES = ['SITE_VISIT', 'RETREAT', 'CORRECTIVE_ACTION'];

/**
 * Priority as a number, so "at least HIGH" is an arithmetic comparison instead
 * of a hand-written chain of ORs that a future enum member would silently break.
 */
const PRIORITY_RANK = { LOW: 0, NORMAL: 1, HIGH: 2, CRITICAL: 3 };

/**
 * Query strings arrive as text, so a boolean filter has to understand "true" and
 * "false" as well as a real boolean. z.stringbool() parses the text form, and
 * the union keeps a JSON body working against the same schema.
 *
 * z.coerce.boolean() is the bug this avoids: Boolean('false') === true, so
 * `?breached=false` would return exactly the complaints you did not ask for.
 */
const queryFlag = z.union([z.stringbool(), z.boolean()]);

/**
 * Intake. This is the only place a complaint is born, and it is the place where
 * the complaint gets its reference, its SLA clocks and (for a portal login) its
 * customer, none of which the client is trusted to supply.
 */
export const createComplaintSchema = z
  .object({
    // Optional HERE, not in the database: a CUSTOMER portal login has its
    // customer resolved from the session and any customerId in the body is
    // ignored. Office staff must supply it (the service 400s otherwise).
    customerId: id.optional(),
    locationId: id,
    // The visit being complained about. Optional on purpose - plenty of
    // complaints are about the office (billing, unanswered calls) and have no
    // job - but when present it must belong to this customer AND this location.
    jobId: id.optional(),
    pestTypeId: id.optional(),
    category: z.enum(COMPLAINT_CATEGORIES),
    channel: z.enum(COMPLAINT_CHANNELS).default('PHONE'),
    priority: z.enum(COMPLAINT_PRIORITIES).default('NORMAL'),
    subject: requiredText(200, 'Subject must be at most 200 characters.'),
    description: requiredText(4000, 'Description must be at most 4000 characters.'),
    locationDetail: text(300),
    // When the customer experienced it, not when they told us: a smell noticed
    // on Monday and reported on Wednesday is a three-day-old incident.
    occurredAt: optionalIsoDate,
    // The person who reported it is rarely the account holder - a site manager,
    // a night-shift guard, a neighbour calling about a smell.
    reporterName: text(120),
    reporterPhone: optionalPhone,
    reporterEmail: optionalEmail,
    ownerId: id.optional(),
    origin: z.enum(COMPLAINT_ORIGINS).default('PORTAL'),
    isRegulatory: z.boolean().default(false),
  })
  // A regulatory complaint is a legal matter with a deadline attached, so it is
  // refused rather than quietly re-classified: the office must say what kind of
  // incident it is and take responsibility for the priority. Silently rewriting
  // either field here would produce a record that disagrees with what the
  // customer was told on the phone.
  .refine((data) => !data.isRegulatory || REGULATORY_CATEGORIES.includes(data.category), {
    message: 'A regulatory complaint must be categorised as SAFETY_CONCERN or PROPERTY_DAMAGE.',
    path: ['category'],
  })
  // The same argument for priority, and note the default is deliberately in the
  // way: omitting priority on a regulatory complaint is an error the office has
  // to answer for, not a quiet NORMAL.
  .refine((data) => !data.isRegulatory || PRIORITY_RANK[data.priority] >= PRIORITY_RANK.HIGH, {
    message: 'A regulatory complaint must be logged at HIGH or CRITICAL priority.',
    path: ['priority'],
  });

/**
 * Triage: the dispatcher's first pass over a freshly logged complaint.
 *
 * Built field by field with .optional() and NO .partial(): in zod 4 a partial()
 * does not neutralise a .default(), so a defaulted field would come back as a
 * value and silently overwrite the stored one on every triage.
 */
export const triageComplaintSchema = z
  .object({
    category: z.enum(COMPLAINT_CATEGORIES).optional(),
    priority: z.enum(COMPLAINT_PRIORITIES).optional(),
    // Nullable rather than merely optional: sending null is how a dispatcher
    // hands a complaint back to the unassigned queue.
    ownerId: id.nullable().optional(),
    locationDetail: text(300),
    jobId: id.nullable().optional(),
    pestTypeId: id.nullable().optional(),
  })
  // Key count, not "a value is set": `ownerId: null` IS the edit (it unassigns).
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to triage.',
  });

/**
 * One entry in the ordered answer chain. Only staff may write these - the
 * complaint desk speaks for the company.
 */
export const addResponseSchema = z
  .object({
    type: z.enum(RESPONSE_TYPES),
    channel: z.enum(RESPONSE_CHANNELS).default('PHONE'),
    message: text(4000),
    internalNotes: text(4000),
    actionTaken: text(2000),
    chemicalUsed: text(500),
    followUpJobId: id.optional(),
  })
  // NO_REPLY is the internal-note channel: there is no customer-facing message
  // because nothing was sent to the customer, so the body is the only thing that
  // can be missing. Every other channel without a message is a dispatcher who
  // saved an empty letter.
  .refine((data) => data.channel === 'NO_REPLY' || Boolean(data.message), {
    message: 'Write the message the customer is receiving.',
    path: ['message'],
  })
  // A follow-up job is the paperwork for a visit we are promising, so it only
  // makes sense on a response that actually arranges one.
  .refine((data) => !data.followUpJobId || JOB_BEARING_RESPONSE_TYPES.includes(data.type), {
    message:
      'A follow-up job can only be attached to a SITE_VISIT, RETREAT or CORRECTIVE_ACTION response.',
    path: ['followUpJobId'],
  });

/**
 * Moving the complaint along. Root cause and resolution notes are only
 * meaningful once a conclusion exists, and money only moves with a closure, so
 * both combinations are refused instead of being quietly dropped.
 */
export const changeStatusSchema = z
  .object({
    toStatus: z.enum(COMPLAINT_STATUSES),
    note: text(2000),
    rootCause: text(2000),
    resolutionNotes: text(4000),
    satisfactionRating: z
      .number()
      .int()
      .min(1, 'Satisfaction must be between 1 and 5.')
      .max(5, 'Satisfaction must be between 1 and 5.')
      .nullable()
      .optional(),
    customerFeedback: text(2000),
    // Converted to Prisma.Decimal by the service: a goodwill figure is money
    // that will be credited, and float arithmetic on it is an invoice dispute
    // waiting to happen.
    compensationAmount: money.optional(),
  })
  .refine((data) => !data.rootCause || ['RESOLVED', 'REJECTED'].includes(data.toStatus), {
    message: 'A root cause is recorded when the complaint is resolved or rejected.',
    path: ['rootCause'],
  })
  .refine((data) => !data.resolutionNotes || ['RESOLVED', 'REJECTED'].includes(data.toStatus), {
    message: 'Resolution notes belong on a RESOLVED or REJECTED complaint.',
    path: ['resolutionNotes'],
  })
  .refine((data) => !data.compensationAmount || ['RESOLVED', 'CLOSED'].includes(data.toStatus), {
    message: 'Compensation is recorded when the complaint is resolved or closed.',
    path: ['compensationAmount'],
  });

/**
 * Escalation always leaves a written reason: a complaint raised a level is a
 * decision somebody has to be able to explain to the customer and to a regulator.
 */
export const escalateComplaintSchema = z.object({
  reason: requiredText(1000, 'Reason must be at most 1000 characters.'),
  bumpPriorityTo: z.enum(COMPLAINT_PRIORITIES).optional(),
});

export const listComplaintsSchema = z.object({
  ...paginationQuery,
  status: z.enum(COMPLAINT_STATUSES).optional(),
  priority: z.enum(COMPLAINT_PRIORITIES).optional(),
  category: z.enum(COMPLAINT_CATEGORIES).optional(),
  channel: z.enum(COMPLAINT_CHANNELS).optional(),
  // Overridden by the caller's own scope when it is a portal login: a guessed
  // customerId can narrow the list, never widen it.
  customerId: id.optional(),
  locationId: id.optional(),
  jobId: id.optional(),
  ownerId: id.optional(),
  // "My desk": the complaint desk's personal queue.
  assignedToMe: queryFlag.default(false),
  // Past its response or resolution deadline and still open.
  breached: queryFlag.default(false),
  escalated: queryFlag.optional(),
  // Matches the reference the customer quotes on the phone, and the subject
  // line that survives long after the description has been read once.
  search,
  sort: z.enum(['createdAt', 'responseDueAt', 'priority']).default('createdAt'),
  // Applied to createdAt: "what landed this week".
  from: optionalIsoDate,
  to: optionalIsoDate,
});

/**
 * The free retreat. A remedial visit is a real Job with its own reference, its
 * own technician and a zero charge; this schema only asks for the few decisions
 * the dispatcher makes here. The other rules (one remedial job per complaint, an
 * active activity) live in the service.
 */
export const createRemedialJobSchema = z.object({
  serviceActivityId: id,
  scheduledDate: isoDate,
  technicianId: id.optional(),
  instructions: text(2000),
});
