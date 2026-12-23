/**
 * The job lifecycle, mirrored on the client.
 *
 * This is a DISPLAY convenience, not a rule. The service owns JOB_STATUS_TRANSITIONS
 * and rejects an illegal move with a 409 no matter what this file says; it exists
 * so the UI does not offer a button that is guaranteed to fail.
 *
 * Keep it in step with job.service.js. If the two drift, the worst outcome is a
 * button that appears and errors on click - the server is still the authority.
 */
export const JOB_STATUS_TRANSITIONS = {
  SCHEDULED: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['EN_ROUTE', 'IN_PROGRESS', 'CANCELLED'],
  EN_ROUTE: ['IN_PROGRESS', 'NO_SHOW', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

/** What a technician may set from the field. DISPATCHED is the office's call. */
export const TECHNICIAN_SETTABLE_STATUSES = ['EN_ROUTE', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW'];

/** Closed: the visit happened or will not, and cannot be rebooked in place. */
export const CLOSED_STATUSES = ['COMPLETED', 'CANCELLED', 'NO_SHOW'];

/** Started: the booking is a fact, so rescheduling it is a different conversation. */
export const STARTED_STATUSES = ['EN_ROUTE', 'IN_PROGRESS'];

/** Still being worked, so a technician may still correct the pest list. */
export const PEST_EDITABLE_STATUSES = ['DISPATCHED', 'EN_ROUTE', 'IN_PROGRESS', 'COMPLETED'];

/** The label a field technician should see on the button, rather than the enum. */
export const STATUS_ACTION_LABEL = {
  EN_ROUTE: 'Start travelling',
  IN_PROGRESS: 'Arrived on site',
  COMPLETED: 'Mark complete',
  NO_SHOW: 'Nobody at site',
  DISPATCHED: 'Dispatch',
  CANCELLED: 'Cancel',
};

/** The next status a technician most likely wants, for the primary button. */
export function primaryFieldAction(status) {
  switch (status) {
    case 'DISPATCHED':
      return 'EN_ROUTE';
    case 'EN_ROUTE':
      return 'IN_PROGRESS';
    case 'IN_PROGRESS':
      return 'COMPLETED';
    default:
      return null;
  }
}

export function nextStatuses(status) {
  return JOB_STATUS_TRANSITIONS[status] ?? [];
}
