import env from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { durationToMs } from '../utils/duration.js';
import { sendSuccess } from '../utils/response.js';
import * as authService from '../services/auth.service.js';

/**
 * Auth controller - only HTTP concerns live here (reading request data,
 * setting cookies), every rule lives in the service.
 *
 * Note the absence of try/catch: Express 5 automatically forwards rejected
 * promises from handlers to the central error handler. Express 4 required a
 * wrapper for this; v5 does it natively.
 */

const COOKIE_NAME = 'refreshToken';

function refreshCookieOptions() {
  return {
    httpOnly: true,
    secure: env.cookie.secure,
    sameSite: env.cookie.sameSite,
    // Only send this cookie to /api/v1/auth/* - it is useless (and dangerous)
    // on every other endpoint.
    path: '/api/v1/auth',
    maxAge: durationToMs(env.jwt.refreshExpiresIn),
  };
}

function extractRefreshToken(req) {
  return req.cookies?.[COOKIE_NAME] ?? req.body?.refreshToken;
}

function authPayload(result) {
  return {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresIn: result.expiresIn,
    user: result.user,
  };
}

export async function register(req, res) {
  const user = await authService.register(req.body, req.ip, req.get('user-agent'));
  return sendSuccess(res, { user }, { statusCode: 201 });
}

export async function createStaff(req, res) {
  const user = await authService.createStaff(req.body, req.user, req.ip, req.get('user-agent'));
  return sendSuccess(res, { user }, { statusCode: 201 });
}

export async function login(req, res) {
  const result = await authService.login(req.body, req.ip, req.get('user-agent'));
  res.cookie(COOKIE_NAME, result.refreshToken, refreshCookieOptions());
  return sendSuccess(res, authPayload(result));
}

export async function refreshToken(req, res) {
  const token = extractRefreshToken(req);
  if (!token) {
    throw new AppError('Authentication required. Provide a refresh token.', {
      statusCode: 401,
      code: 'UNAUTHORIZED',
    });
  }
  const result = await authService.refresh(token, req.ip, req.get('user-agent'));
  res.cookie(COOKIE_NAME, result.refreshToken, refreshCookieOptions());
  return sendSuccess(res, authPayload(result));
}

export async function logout(req, res) {
  await authService.logout(extractRefreshToken(req), req.ip, req.get('user-agent'));
  res.clearCookie(COOKIE_NAME, refreshCookieOptions());
  return sendSuccess(res, null, { statusCode: 200 });
}

export async function me(req, res) {
  const user = await authService.getCurrentUser(req.user.id);
  return sendSuccess(res, { user });
}

export async function listUsers(req, res) {
  const { items, meta } = await authService.listUsers(req.query);
  return sendSuccess(res, { users: items }, { meta });
}

export async function updateUser(req, res) {
  const user = await authService.updateUser(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { user });
}
