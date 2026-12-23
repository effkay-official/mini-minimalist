import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createLocationSchema,
  updateLocationSchema,
  listLocationsSchema,
  setPrimarySchema,
  locationJobsSchema,
  locationComplaintsSchema,
} from '../validators/location.validators.js';
import * as locationController from '../controllers/location.controller.js';

/**
 * Mounted at /api/v1/locations.
 *
 * Authenticated: GET / | /:id | /:id/history | /:id/jobs | /:id/complaints
 * Office only:   POST / | PATCH /:id | POST /:id/primary  (requireAuth + requireRoles)
 *
 * Reads are open to any authenticated user; a portal login is narrowed to its
 * own customer's sites inside the service, so the portal reads through these
 * same routes.
 *
 * There is deliberately no DELETE. A site that appears on a job or an invoice is
 * deactivated, never removed.
 */
const router = Router();

router.get(
  '/',
  requireAuth,
  validate(listLocationsSchema, 'query'),
  locationController.listLocations,
);
router.post(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(createLocationSchema),
  locationController.createLocation,
);
router.get('/:id', requireAuth, locationController.getLocation);
router.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(updateLocationSchema),
  locationController.updateLocation,
);
router.post(
  '/:id/primary',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(setPrimarySchema),
  locationController.setPrimaryLocation,
);
// /:id/history and the two sub-lists are declared after /:id so that the more
// specific paths are read as such; Express matches on the full path, but keeping
// the site-level routes together keeps the file readable.
router.get('/:id/history', requireAuth, locationController.locationHistory);
router.get(
  '/:id/jobs',
  requireAuth,
  validate(locationJobsSchema, 'query'),
  locationController.listLocationJobs,
);
router.get(
  '/:id/complaints',
  requireAuth,
  validate(locationComplaintsSchema, 'query'),
  locationController.listLocationComplaints,
);

export default router;
