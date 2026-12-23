import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  createInvoiceSchema,
  updateInvoiceSchema,
  issueInvoiceSchema,
  voidInvoiceSchema,
  recordPaymentSchema,
  generateFromJobsSchema,
  listInvoicesSchema,
} from '../validators/invoice.validators.js';
import * as invoiceController from '../controllers/invoice.controller.js';

/**
 * Mounted at /api/v1/invoices.
 *
 * Deliberately NOT blanket-wrapped in requireRoles. A CUSTOMER portal login has
 * to be able to read its own invoices and pay one from the portal, and the same
 * two routes serve the office and the portal because the service narrows every
 * query to the caller's customer (assertCustomerScope) and refuses anything that
 * is not the customer's own document. A role gate here would mean a second set of
 * routes for the portal that drift from these within a week. Only the arrears
 * report - which spans every customer's debt - is gated here, on top of the
 * office check the service makes anyway.
 *
 * Route order matters: /overdue and /from-jobs are declared before /:id, or
 * Express would read "overdue" as an invoice id.
 */
const router = Router();

/** Billing list. Paged, and narrowed to the caller's own invoices for a portal login. */
router.get('/', requireAuth, validate(listInvoicesSchema, 'query'), invoiceController.listInvoices);

/** Raise a draft invoice for one ad-hoc job, or by hand. Office only (service-enforced). */
router.post('/', requireAuth, validate(createInvoiceSchema), invoiceController.createInvoice);

/** Arrears: everything past its due date, plus the total still owed. */
router.get(
  '/overdue',
  requireAuth,
  requireRoles('ADMIN', 'DISPATCHER'),
  invoiceController.overdueInvoices,
);

/** Bill a customer for every completed, unbilled visit in a period. One invoice. */
router.post(
  '/from-jobs',
  requireAuth,
  validate(generateFromJobsSchema),
  invoiceController.generateFromJobs,
);

/** One invoice with its payment history. */
router.get('/:id', requireAuth, invoiceController.getInvoice);

/** Edit a draft. Blocked by the service once the invoice has been issued. */
router.patch('/:id', requireAuth, validate(updateInvoiceSchema), invoiceController.updateInvoice);

/** Issue a draft: DRAFT -> ISSUED, stamping issuedAt and a 30-day due date by default. */
router.post(
  '/:id/issue',
  requireAuth,
  validate(issueInvoiceSchema),
  invoiceController.issueInvoice,
);

/** Void an invoice. Requires a reason, and refuses if money has been taken. */
router.post('/:id/void', requireAuth, validate(voidInvoiceSchema), invoiceController.voidInvoice);

/**
 * Record a payment. Open to a CUSTOMER portal login for its own invoice, which
 * is the whole point of the portal; the service re-reads the invoice inside the
 * transaction before it writes anything.
 */
router.post(
  '/:id/payments',
  requireAuth,
  validate(recordPaymentSchema),
  invoiceController.recordPayment,
);

/**
 * Delete a payment that was keyed in wrongly. No body schema on purpose: the
 * body is optional, and the service requires a reason only when the payment
 * being removed is a COMPLETED one.
 */
router.delete('/:id/payments/:paymentId', requireAuth, invoiceController.deletePayment);

export default router;
