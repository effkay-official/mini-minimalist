import { Router } from 'express';
import healthRouter from './health.routes.js';
import authRouter from './auth.routes.js';
import customerRouter from './customer.routes.js';
import locationRouter from './location.routes.js';
import pestTypeRouter from './pestType.routes.js';
import activityRouter from './activity.routes.js';
import contractRouter from './contract.routes.js';
import jobRouter from './job.routes.js';
import complaintRouter from './complaint.routes.js';
import invoiceRouter from './invoice.routes.js';

/**
 * Route aggregator.
 *
 * Every router exposes only its own resource paths (e.g. `/`, `/:id/assign`) and
 * is mounted here under its full prefix. Nothing downstream knows the URL layout,
 * so moving a resource is a one-line change in this file.
 *
 * The domain reads the way the work actually happens: you serve a CUSTOMER, at
 * their LOCATIONS, by performing an ACTIVITY - the pest catalogue and the
 * recurring CONTRACT shape that, and a JOB is one of those activities scheduled.
 * COMPLAINTS hang off a job, and INVOICES bill for it.
 */
const router = Router();

// Infra endpoint (not versioned): load balancers hit it before any token exists.
router.use('/health', healthRouter);

// Versioned business API.
router.use('/api/v1/auth', authRouter);
router.use('/api/v1/customers', customerRouter);
router.use('/api/v1/locations', locationRouter);
router.use('/api/v1/pests', pestTypeRouter);
router.use('/api/v1/activities', activityRouter);
router.use('/api/v1/contracts', contractRouter);
router.use('/api/v1/jobs', jobRouter);
router.use('/api/v1/complaints', complaintRouter);
router.use('/api/v1/invoices', invoiceRouter);

export default router;
