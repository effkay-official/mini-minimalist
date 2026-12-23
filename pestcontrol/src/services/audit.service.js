import { prisma } from '../config/prisma.js';

/**
 * Audit trail.
 *
 * Every service action that changes what the company owes, promised, or is
 * blamed for lands here. A disputed complaint has to be reconstructable months
 * later: who booked the job, who answered the phone, who applied the chemical.
 *
 * Failures are swallowed on purpose. Bookkeeping must never be the reason a
 * technician's service report fails to save - losing an audit row is bad,
 * returning a 500 to the field app is worse, and the missing row shows up in
 * the log line below for someone to reconcile.
 */
export async function logAudit({
  actorId,
  actorEmail,
  action,
  resourceType,
  resourceId,
  metadata,
  ipAddress,
  userAgent,
}) {
  try {
    await prisma.auditLog.create({
      data: {
        actorId,
        actorEmail,
        action,
        resourceType,
        resourceId,
        metadata: metadata ?? undefined,
        ipAddress,
        userAgent,
      },
    });
  } catch (err) {
    console.error(`[audit] Failed to record ${action}:`, err.message);
  }
}
