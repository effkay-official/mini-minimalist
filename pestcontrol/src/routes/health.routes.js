import { Router } from 'express';
import prisma from '../config/prisma.js';

const router = Router();

/**
 * Liveness/readiness probe.
 *
 * Deliberately unauthenticated and unversioned: load balancers and the docker
 * healthcheck hit it, and they must work before any token exists. The database
 * ping is what makes it a *readiness* probe - an API that cannot reach Postgres
 * cannot serve a single business endpoint, so reporting 200 here would be a lie.
 */
router.get('/', async (req, res) => {
  let database = 'up';
  try {
    await prisma.$runCommandRaw({ ping: 1 });
  } catch {
    database = 'down';
  }

  const healthy = database === 'up';
  return res.status(healthy ? 200 : 503).json({
    success: healthy,
    data: {
      service: 'pestcontrol-api',
      status: healthy ? 'ok' : 'degraded',
      database,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
    },
  });
});

export default router;
