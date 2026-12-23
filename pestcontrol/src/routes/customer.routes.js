import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createCustomerSchema,
  updateCustomerSchema,
  listCustomersSchema,
} from '../validators/customer.validators.js';
import * as customerController from '../controllers/customer.controller.js';

/**
 * Mounted at /api/v1/customers.
 *
 * Authenticated: GET / | /:id | /:id/summary
 * Office only:   POST / | PATCH /:id   (requireAuth + requireRoles)
 *
 * Reads are open to any authenticated user on purpose. Row-level access is not
 * a role question: a CUSTOMER portal login hitting these routes is narrowed to
 * its own record by assertCustomerScope in the service, so the portal reuses the
 * same endpoints and gets one row back instead of a second set of routes that
 * would drift from these.
 */
const router = Router();

router.get(
  '/',
  requireAuth,
  validate(listCustomersSchema, 'query'),
  customerController.listCustomers,
);
router.post(
  '/',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(createCustomerSchema),
  customerController.createCustomer,
);
router.get('/:id', requireAuth, customerController.getCustomer);
router.patch(
  '/:id',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  validate(updateCustomerSchema),
  customerController.updateCustomer,
);
router.get('/:id/summary', requireAuth, customerController.customerSummary);

export default router;
