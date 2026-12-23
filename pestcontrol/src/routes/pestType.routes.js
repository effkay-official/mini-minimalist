import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createPestTypeSchema,
  updatePestTypeSchema,
  listPestTypesSchema,
} from '../validators/pestType.validators.js';
import * as pestTypeController from '../controllers/pestType.controller.js';

/**
 * Mounted at /api/v1/pests
 *
 * Reads are open to EVERY authenticated user, not just staff: a portal customer
 * picks which pest they are complaining about from this list, so gating it to
 * the office would break the complaint form. Writes are office-only.
 */
const router = Router();

router.get(
  '/',
  requireAuth,
  validate(listPestTypesSchema, 'query'),
  pestTypeController.listPestTypes,
);
router.post(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(createPestTypeSchema),
  pestTypeController.createPestType,
);
router.get('/:id', requireAuth, pestTypeController.getPestType);
router.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(updatePestTypeSchema),
  pestTypeController.updatePestType,
);
router.post(
  '/:id/archive',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  pestTypeController.archivePestType,
);

export default router;
