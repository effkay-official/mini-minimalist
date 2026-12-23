import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createContractSchema,
  updateContractSchema,
  listContractsSchema,
  listContractJobsSchema,
  cancelContractSchema,
} from '../validators/contract.validators.js';
import * as contractController from '../controllers/contract.controller.js';

/**
 * Mounted at /api/v1/contracts
 *
 * Reads are open to every authenticated user - a portal customer reads their own
 * agreements and their visit history - and the services scope every query to the
 * caller's customer, so the same routes serve both the office and the portal.
 * Writes are office-only.
 */
const router = Router();

router.get(
  '/',
  requireAuth,
  validate(listContractsSchema, 'query'),
  contractController.listContracts,
);
router.post(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(createContractSchema),
  contractController.createContract,
);
router.get('/:id', requireAuth, contractController.getContract);
router.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(updateContractSchema),
  contractController.updateContract,
);
router.post(
  '/:id/activate',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  contractController.activateContract,
);
router.post(
  '/:id/cancel',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(cancelContractSchema),
  contractController.cancelContract,
);
router.get(
  '/:id/jobs',
  requireAuth,
  validate(listContractJobsSchema, 'query'),
  contractController.contractJobs,
);

export default router;
