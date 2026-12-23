import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authLimiter, refreshLimiter } from '../middleware/rateLimit.js';
import { requireAuth } from '../middleware/auth.js';
import { registerSchema, loginSchema } from '../validators/auth.validators.js';
import * as authController from '../controllers/auth.controller.js';

/**
 * Public: /api/v1/auth/register | login | refresh | logout
 * Private: /api/v1/auth/me           (requireAuth)
 */
const router = Router();

router.post('/register', authLimiter, validate(registerSchema), authController.register);
router.post('/login', authLimiter, validate(loginSchema), authController.login);
// The refresh token is taken from the cookie (or the body, for cookie-less
// clients) and validated inside the service, so this route has no zod gate.
router.post('/refresh', refreshLimiter, authController.refreshToken);
router.post('/logout', authController.logout);

router.get('/me', requireAuth, authController.me);

export default router;
