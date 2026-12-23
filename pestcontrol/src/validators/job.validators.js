import { z } from 'zod';
import { id, isoDate, optionalIsoDate, requiredText, text } from './common.validators.js';

/**
 * Jobs - "one ServiceActivity performed at one Location for one Customer on one
 * date" - is the operational record everything else hangs off: invoices,
 * complaints and service reports all point at a job.
 *
 * The shape of these schemas follows three rules that are worth stating once:
 *
 *  - `reference` (JOB-2026-0148) is ABSENT from every schema below. It is minted
 *    server-side by createWithReference; a client that sends one has it stripped
 *    as an unknown key rather than honoured, so two offices can never mint the
 *    same "JOB-0100".
 *  - Query-string booleans use z.stringbool(), never z.coerce.boolean(). Query
 *    params arrive as strings and Boolean('false') is true, so ?assignedToMe=false
 *    would show the dispatcher somebody else's work instead of their own.
 *  - The PATCH schema marks every field `.optional()` by hand rather than
 *    calling `.partial()`. In zod 4 `.partial()` does not neutralise `.default()`,
 *    so a one-field PATCH would quietly reset the omitted fields back to their
 *    defaults - dropping a dispatcher's note and resetting the booking to NORMAL.
 */

const jobStatuses = [
  'SCHEDULED',
  'DISPATCHED',
  'EN_ROUTE',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
];
const jobPriorities = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const jobSources = ['CONTRACT', 'SCHEDULE', 'COMPLAINT', 'FOLLOW_UP'];
const severities = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

const WINDOW_MESSAGE = 'The arrival window must end after it starts.';

/**
 * A window is optional on both sides, but a pair has to be a real interval.
 * `windowEnd <= windowStart` is always a data-entry slip that would render as
 * "arrive between 12:00 and 08:00" on the technician's sheet.
 */
const windowOrdered = (data) =>
  !data.windowStart || !data.windowEnd || data.windowEnd > data.windowStart;

/**
 * Book a visit.
 *
 * `assignedTechnicianId` and `contractId` are conveniences, not requirements:
 * leaving them off books an unassigned visit (SCHEDULED) or an ad-hoc one, and
 * the service sets the status to DISPATCHED itself when a technician rides along
 * with the booking.
 *
 * `scheduledDate` is deliberately NOT rejected in the past. Back-dated entry is
 * how the office records a visit that was actually performed but only written
 * down later, and refusing it would push that data somewhere less reliable.
 */
export const createJobSchema = z
  .object({
    customerId: id,
    locationId: id,
    serviceActivityId: id,
    scheduledDate: isoDate,
    windowStart: optionalIsoDate,
    windowEnd: optionalIsoDate,
    priority: z.enum(jobPriorities).default('NORMAL'),
    // SCHEDULE because an ad-hoc booking is the default case; the service forces
    // CONTRACT when a contractId is present, since that is then the true origin.
    source: z.enum(jobSources).default('SCHEDULE'),
    assignedTechnicianId: id.optional(),
    contractId: id.optional(),
    followUpOfJobId: id.optional(),
    pestTypeIds: z.array(id).max(50, 'A job can cover at most 50 pests.').optional(),
    instructions: text(2000),
  })
  .refine(windowOrdered, { message: WINDOW_MESSAGE });

/**
 * Partial edit of a booking.
 *
 * Only the fields the office actually revises: the customer, site and activity
 * are NOT editable, because a visit that moved to a different account or a
 * different site is a different visit - re-book it. `status` is absent too; it
 * has its own endpoint so that every change of state passes through the
 * transition machine and lands in the audit trail with a from/to pair.
 */
export const updateJobSchema = z
  .object({
    instructions: text(2000),
    priority: z.enum(jobPriorities).optional(),
    scheduledDate: isoDate.optional(),
    windowStart: optionalIsoDate,
    windowEnd: optionalIsoDate,
  })
  // Key count rather than "some value is set": sending `instructions: ''` IS an
  // edit (it clears the note), and the optional text fields collapse '' to
  // undefined while parsing, so a value check would reject a deliberate clear.
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  })
  .refine(windowOrdered, { message: WINDOW_MESSAGE });

/** Hand a job to a technician. The reason is what makes a mid-day handover defensible. */
export const assignTechnicianSchema = z.object({
  technicianId: id,
  reason: text(500),
});

/** Take a technician off a job. Releasing without a reason is allowed but not advised. */
export const unassignSchema = z.object({
  reason: text(500),
});

/**
 * Move a job through its lifecycle.
 *
 * The validator cannot know what the job's current status is, so the legality of
 * the move is decided in the service against an explicit transition map; `note`
 * carries the reason for a cancellation and is written to cancellationReason.
 */
export const jobStatusSchema = z.object({
  status: z.enum(jobStatuses),
  note: text(1000),
});

/**
 * Cancel a booked visit.
 *
 * `chargeable` defaults to false and that is the honest default: a customer is
 * not billed for a call we failed to make.
 */
export const cancelJobSchema = z.object({
  reason: requiredText(500, 'Cancellation reason must be at most 500 characters.'),
  chargeable: z.boolean().default(false),
});

/** Move a visit. The window is re-stated in full because the old one no longer applies. */
export const rescheduleJobSchema = z
  .object({
    scheduledDate: isoDate,
    windowStart: optionalIsoDate,
    windowEnd: optionalIsoDate,
    reason: requiredText(500, 'Reschedule reason must be at most 500 characters.'),
  })
  .refine(windowOrdered, { message: WINDOW_MESSAGE });

/**
 * What was found on site.
 *
 * Sent as the whole list rather than as a diff: the technician's sheet is a
 * checklist they tick, and a delete-and-append edit is a foot-gun on the one
 * record that has to read as an honest account of the infestation.
 */
export const setPestsSchema = z.object({
  pests: z
    .array(
      z.object({
        pestTypeId: id,
        // Severity SEEN on site, which routinely differs from the catalogue
        // default - that difference is the efficacy data.
        severity: z.enum(severities).default('MEDIUM'),
        // "Came back, found no sign" is worth recording, not worth billing for.
        isClear: z.boolean().default(false),
        notes: text(500),
      }),
    )
    .min(1, 'Report at least one pest.')
    .max(50, 'A job can cover at most 50 pests.'),
});

/**
 * The service report - the signed-off account of one visit.
 *
 * chemicalsUsed and photos are Json columns. They are written as the arrays the
 * validator produced: the field app sets the shape of a chemical line, and
 * stringifying them here would store a JSON string inside a JSON column and make
 * the invoice line report unreadable.
 */
export const serviceReportSchema = z
  .object({
    summary: requiredText(2000, 'Summary must be at most 2000 characters.'),
    workPerformed: text(4000),
    chemicalsUsed: z
      .array(
        z.object({
          name: requiredText(120, 'Chemical name must be at most 120 characters.'),
          activeIngredient: text(200),
          quantity: z.number().optional(),
          unit: text(20),
        }),
      )
      .max(30, 'A service report can list at most 30 chemicals.')
      .optional(),
    equipmentUsed: text(1000),
    // Not length-capped per entry: the field app sends these as data URLs, which
    // are megabytes of base64. The 1 MB request-body limit in app.js is the real
    // ceiling, and the count is what the report screen can actually render.
    photos: z
      .array(z.string().trim().min(1, 'A photo reference cannot be empty.'))
      .max(10)
      .optional(),
    safetyNotes: text(2000),
    followUpRequired: z.boolean().default(false),
    // Refined below: a delay without a flag means the office is never told.
    followUpInDays: z.number().int().min(1).max(365).optional(),
    clientSignedBy: text(120),
  })
  .refine((data) => data.followUpInDays === undefined || data.followUpRequired === true, {
    message: 'A follow-up delay only makes sense when a follow-up is required.',
    path: ['followUpInDays'],
  });

/**
 * The job list: the office's worklist, a technician's day, and the portal's
 * "my visits" list, all off one schema and one endpoint.
 */
export const listJobsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(jobStatuses).optional(),
  priority: z.enum(jobPriorities).optional(),
  source: z.enum(jobSources).optional(),
  customerId: id.optional(),
  locationId: id.optional(),
  serviceActivityId: id.optional(),
  technicianId: id.optional(),
  // "My work" without having to know your own user id.
  assignedToMe: z.stringbool().default(false),
  // Bounded to scheduledDate, not createdAt: "who am I seeing between the 1st and
  // the 7th" is a question about the visit, not about when the row was typed.
  from: optionalIsoDate,
  to: optionalIsoDate,
  hasOpenComplaint: z.stringbool().optional(),
  // Matches the reference, because the reference is what the office has in front
  // of it - printed on a work order, read over the phone.
  search: z.string().trim().min(2, 'Search term must be at least 2 characters.').max(60).optional(),
  sort: z.enum(['scheduledDate', 'createdAt', 'priority']).default('scheduledDate'),
  // Newest visits first by default, on every sortable column: a worklist is read
  // top-down and the most recent booking is nearly always the one being chased.
  direction: z.enum(['asc', 'desc']).default('desc'),
});

/**
 * Turn a signed agreement into a run of booked visits.
 *
 * The period is a plain date range, not a "period N" token: the dispatcher is
 * looking at a calendar, and "the 1st to the 31st" is what they can see.
 */
export const generateFromContractSchema = z
  .object({
    periodStart: isoDate,
    periodEnd: isoDate,
    locationIds: z.array(id).max(50, 'Generate at most 50 locations at a time.').optional(),
  })
  .refine((data) => data.periodEnd > data.periodStart, {
    message: 'The period must end after it starts.',
  });

/**
 * The dispatcher's day view. One date, optionally one technician - the two
 * questions the morning screen asks before anybody has made a phone call.
 */
export const boardQuerySchema = z.object({
  date: isoDate,
  technicianId: id.optional(),
});

export { jobStatuses, jobPriorities, jobSources, severities };
