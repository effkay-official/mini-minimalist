import { prisma } from '../config/prisma.js';

/**
 * Audit trail for security-relevant events (Phase 14 expands this into a full
 * admin-visible audit log). Failures to write the log are swallowed on purpose:
 * the primary request must never fail because bookkeeping failed - the event
 * is logged loudly to the server console for investigation instead.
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
