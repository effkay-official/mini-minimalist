import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createJobSchema,
  updateJobSchema,
  assignTechnicianSchema,
  unassignSchema,
  jobStatusSchema,
  cancelJobSchema,
  rescheduleJobSchema,
  setPestsSchema,
  serviceReportSchema,
  listJobsSchema,
  generateFromContractSchema,
  boardQuerySchema,
} from '../validators/job.validators.js';
import * as jobController from '../controllers/job.controller.js';

/**
 * Mounted at /api/v1/jobs.
 *
 * Authenticated: GET / | /:id | PATCH /:id | POST /:id/status | /cancel |
 *                /reschedule | PUT /:id/pests | POST /:id/report
 * Office only:   POST / | /:id/assign | /:id/unassign | GET /board |
 *                POST /generate-from-contract/:contractId
 *
 * Almost nothing here carries requireRoles, on purpose. A TECHNICIAN has to be
 * able to read their own work and move it through the field states (EN_ROUTE,
 * IN_PROGRESS, COMPLETED, NO_SHOW) from a phone with a flaky connection, and a
 * role gate on the router would either block that or force a second set of routes
 * that drift from these. The per-role rules - "only jobs assigned to me",
 * "technicians never book or dispatch", "portal customers only read" - are
 * row-level facts about the record being touched, so they live in the service,
 * where one implementation covers every path into it.
 *
 * Only the dispatch screens are gated at the router: the day board shows every
 * technician's day and every customer's address, and generating a schedule writes
 * to a contract. Neither is ever opened by a technician or a customer.
 *
 * There is deliberately NO delete route. A job appears on invoices, service
 * reports and complaint timelines; a visit that did not happen is CANCELLED, and
 * stays on the record.
 *
 * /board and /generate-from-contract/:contractId are declared BEFORE /:id, so the
 * literal paths win over the parameterised one and the reader sees the intent.
 */
const router = Router();

router.get('/', requireAuth, validate(listJobsSchema, 'query'), jobController.listJobs);
router.post('/', requireAuth, validate(createJobSchema), jobController.createJob);
router.get(
  '/board',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(boardQuerySchema, 'query'),
  jobController.dayBoard,
);
router.post(
  '/generate-from-contract/:contractId',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(generateFromContractSchema),
  jobController.generateFromContract,
);
router.get('/:id', requireAuth, jobController.getJob);
router.patch('/:id', requireAuth, validate(updateJobSchema), jobController.updateJob);
router.post(
  '/:id/assign',
  requireAuth,
  validate(assignTechnicianSchema),
  jobController.assignTechnician,
);
router.post(
  '/:id/unassign',
  requireAuth,
  validate(unassignSchema),
  jobController.unassignTechnician,
);
router.post('/:id/status', requireAuth, validate(jobStatusSchema), jobController.setJobStatus);
router.post('/:id/cancel', requireAuth, validate(cancelJobSchema), jobController.cancelJob);
router.post(
  '/:id/reschedule',
  requireAuth,
  validate(rescheduleJobSchema),
  jobController.rescheduleJob,
);
router.put('/:id/pests', requireAuth, validate(setPestsSchema), jobController.setJobPests);
router.post(
  '/:id/report',
  requireAuth,
  validate(serviceReportSchema),
  jobController.submitServiceReport,
);

export default router;
