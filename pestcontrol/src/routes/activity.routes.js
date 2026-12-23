import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createActivitySchema,
  updateActivitySchema,
  listActivitiesSchema,
  addQualificationSchema,
  listTechniciansSchema,
} from '../validators/activity.validators.js';
import * as activityController from '../controllers/activity.controller.js';

/**
 * Mounted at /api/v1/activities
 * Reads:  any authenticated user (the catalogue is reference data).
 * Writes:  office only.
 */
const router = Router();

// ROUTE ORDER: this must be declared BEFORE "/:id". Express matches in
// declaration order, so otherwise ":id" would swallow the literal string
// "technicians" and this endpoint would never be reached.
router.get(
  '/technicians/list',
  requireAuth,
  validate(listTechniciansSchema, 'query'),
  activityController.listTechnicians,
);

router.get(
  '/',
  requireAuth,
  validate(listActivitiesSchema, 'query'),
  activityController.listActivities,
);
router.post(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(createActivitySchema),
  activityController.createActivity,
);
router.get('/:id', requireAuth, activityController.getActivity);
router.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(updateActivitySchema),
  activityController.updateActivity,
);
router.post(
  '/:id/archive',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  activityController.archiveActivity,
);

// Qualifications. Listing is a read; recording and withdrawing one changes who
// the dispatcher may assign, so it is office-only.
router.get(
  '/:id/technicians',
  requireAuth,
  validate(listTechniciansSchema, 'query'),
  activityController.listActivityTechnicians,
);
router.post(
  '/:id/technicians',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(addQualificationSchema),
  activityController.addQualification,
);
router.delete(
  '/:id/technicians/:userId',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  activityController.removeQualification,
);

export default router;
