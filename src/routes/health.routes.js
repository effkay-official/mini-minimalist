import { Router } from 'express';

const router = Router();

/**
 * GET /health
 *
 * Infrastructure endpoint used by load balancers / orchestrators / uptime
 * monitors. Kept intentionally minimal and out of the versioned API, because
 * it is not a business resource.
 */
router.get('/', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

export default router;
