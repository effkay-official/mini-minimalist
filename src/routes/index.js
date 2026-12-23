import { Router } from 'express';
import healthRouter from './health.routes.js';
import authRouter from './auth.routes.js';

const router = Router();

// Infra endpoints (not versioned).
router.use('/health', healthRouter);

// Versioned business API. Each router exposes its own resource paths
// (e.g. /register), mounted here under the /api/v1/auth prefix.
router.use('/api/v1/auth', authRouter);

export default router;
