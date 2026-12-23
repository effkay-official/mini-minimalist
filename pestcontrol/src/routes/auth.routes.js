import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authLimiter, refreshLimiter } from '../middleware/rateLimit.js';
import { requireAuth, requireRoles } from '../middleware/auth.js';
import {
  registerSchema,
  loginSchema,
  createStaffSchema,
  updateUserSchema,
  listUsersSchema,
} from '../validators/auth.validators.js';
import * as authController from '../controllers/auth.controller.js';

/**
 * Public:  /api/v1/auth/register | login | refresh | logout
 * Staff:    /api/v1/auth/users...      (requireAuth + role gate)
 * Private:  /api/v1/auth/me            (requireAuth)
 */
const router = Router();

router.post('/register', authLimiter, validate(registerSchema), authController.register);
router.post('/login', authLimiter, validate(loginSchema), authController.login);
// The refresh token is taken from the cookie (or the body, for cookie-less
// clients) and validated inside the service, so this route has no zod gate.
router.post('/refresh', refreshLimiter, authController.refreshToken);
router.post('/logout', authController.logout);

router.get('/me', requireAuth, authController.me);

// Staff administration. requireRoles is layered ON TOP of requireAuth, so
// req.user is guaranteed to exist when it runs.
router.get(
  '/users',
  requireAuth,
  requireRoles('ADMIN'),
  validate(listUsersSchema, 'query'),
  authController.listUsers,
);
router.post(
  '/users',
  requireAuth,
  requireRoles('ADMIN'),
  validate(createStaffSchema),
  authController.createStaff,
);
router.patch(
  '/users/:id',
  requireAuth,
  requireRoles('ADMIN'),
  validate(updateUserSchema),
  authController.updateUser,
);

export default router;
