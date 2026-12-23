import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { complaintLimiter } from '../middleware/rateLimit.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createComplaintSchema,
  triageComplaintSchema,
  addResponseSchema,
  changeStatusSchema,
  escalateComplaintSchema,
  listComplaintsSchema,
  createRemedialJobSchema,
} from '../validators/complaint.validators.js';
import * as complaintController from '../controllers/complaint.controller.js';

/**
 * Mounted at /api/v1/complaints - the complaint book.
 *
 *   GET    /                       the queue, filtered and paged
 *   POST   /                       intake (rate limited: public-facing)
 *   GET    /metrics                the office's own scorecard  (ADMIN/DISPATCHER)
 *   GET    /:id                    one complaint, with its answer chain
 *   GET    /:id/sla                deadlines and breach for that complaint
 *   PATCH  /:id                    triage
 *   POST   /:id/responses          add to the answer chain
 *   POST   /:id/status             move it along
 *   POST   /:id/escalate           raise it
 *   POST   /:id/remedial-job       book the free retreat
 *
 * Every route starts with requireAuth, and almost none of them carry a role
 * gate. A CUSTOMER portal login legitimately reads its own complaints, files new
 * ones and sees the answers we gave it, so the generic routes are left open and
 * the service narrows them through assertCustomerScope - a guessed id gets a 404
 * rather than a filtered list. Only /metrics is gated, because that is the
 * company's view of itself.
 */
const router = Router();

router.get(
  '/',
  requireAuth,
  validate(listComplaintsSchema, 'query'),
  complaintController.listComplaints,
);
// complaintLimiter: the intake endpoint is the one here the public internet (and
// a bot dialling the office line) can reach directly, so it gets its own budget
// rather than spending the general allowance on a burst of real complaints.
router.post(
  '/',
  requireAuth,
  complaintLimiter,
  validate(createComplaintSchema),
  complaintController.createComplaint,
);

// Declared before '/:id' on purpose. '/metrics' is a literal path, and a router
// that matched '/:id' first would swallow it and try to load a complaint with
// the id "metrics".
router.get(
  '/metrics',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  complaintController.complaintMetrics,
);

router.get('/:id', requireAuth, complaintController.getComplaint);
router.get('/:id/sla', requireAuth, complaintController.complaintSla);
router.patch(
  '/:id',
  requireAuth,
  validate(triageComplaintSchema),
  complaintController.triageComplaint,
);
router.post(
  '/:id/responses',
  requireAuth,
  validate(addResponseSchema),
  complaintController.addResponse,
);
router.post(
  '/:id/status',
  requireAuth,
  validate(changeStatusSchema),
  complaintController.changeStatus,
);
router.post(
  '/:id/escalate',
  requireAuth,
  validate(escalateComplaintSchema),
  complaintController.escalateComplaint,
);
router.post(
  '/:id/remedial-job',
  requireAuth,
  validate(createRemedialJobSchema),
  complaintController.createRemedialJob,
);

export default router;
