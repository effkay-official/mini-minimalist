import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { hashPassword, verifyPassword, hashToken } from '../utils/security.js';
import { signAccessToken, signRefreshToken, verifyToken } from '../utils/jwt.js';
import { durationToMs } from '../utils/duration.js';
import { logAudit } from './audit.service.js';

/**
 * Auth service - all credential logic lives here, controllers stay thin.
 *
 * The audit "action" strings follow a convention (VERB_NOUN) so Phase 14 can
 * build indexes/admin screens over them without restructuring.
 */

const PUBLIC_USER_FIELDS = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  isEmailVerified: true,
  defaultCurrency: true,
  createdAt: true,
};

export function toSafeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    defaultCurrency: user.defaultCurrency,
    createdAt: user.createdAt,
  };
}

export async function register(userData, ip, userAgent) {
  const existing = await prisma.user.findUnique({ where: { email: userData.email } });
  if (existing) {
    throw new AppError('An account with this email already exists.', {
      statusCode: 409,
      code: 'EMAIL_IN_USE',
    });
  }

  const passwordHash = await hashPassword(userData.password);

  const user = await prisma.user.create({
    data: {
      name: userData.name,
      email: userData.email,
      passwordHash,
      role: 'USER',
    },
    select: PUBLIC_USER_FIELDS,
  });

  await logAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: 'REGISTER',
    resourceType: 'User',
    resourceId: user.id,
    ipAddress: ip,
    userAgent,
  });

  return user;
}

export async function login(credentials, ip, userAgent) {
  // Same error for "unknown email" and "wrong password": revealing which one
  // failed is free account-enumeration help for attackers.
  const user = await prisma.user.findUnique({
    where: { email: credentials.email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      isEmailVerified: true,
      defaultCurrency: true,
      createdAt: true,
      passwordHash: true,
    },
  });

  const passwordOk = user ? await verifyPassword(credentials.password, user.passwordHash) : false;

  if (!user || !passwordOk) {
    await logAudit({
      actorId: user?.id,
      actorEmail: user?.email,
      action: 'LOGIN_FAILED',
      resourceType: 'User',
      resourceId: user?.id,
      ipAddress: ip,
      userAgent,
    });
    throw new AppError('Email or password is incorrect.', {
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
    });
  }

  if (user.status !== 'ACTIVE') {
    throw new AppError('This account has been disabled.', {
      statusCode: 403,
      code: 'ACCOUNT_DISABLED',
    });
  }

  const result = await issueTokenPair(user, ip, userAgent);

  await logAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: 'LOGIN',
    resourceType: 'User',
    resourceId: user.id,
    metadata: { familyId: result.familyId },
    ipAddress: ip,
    userAgent,
  });

  return result;
}

export async function refresh(refreshToken, ip, userAgent) {
  let payload;
  try {
    payload = verifyToken(refreshToken, env.jwt.refreshSecret);
  } catch {
    throw new AppError('Refresh token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  if (payload?.type !== 'refresh' || !payload.sub || !payload.familyId) {
    throw new AppError('Refresh token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashToken(refreshToken) },
  });

  // Reuse detection. A valid-signature token that is NOT in the database means
  // the client is presenting a token that was already rotated away - i.e. it
  // was stolen and used, OR an attacker replays an old token. Rotating tokens
  // live in families, so we kill the whole family: whoever holds any member
  // loses access.
  if (!stored || stored.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { familyId: payload.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await logAudit({
      actorId: payload.sub,
      action: 'REFRESH_TOKEN_REUSE',
      resourceType: 'RefreshToken',
      metadata: { familyId: payload.familyId },
      ipAddress: ip,
      userAgent,
    });
    throw new AppError('Refresh token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  if (stored.expiresAt < new Date()) {
    throw new AppError('Refresh token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_REFRESH_TOKEN',
    });
  }

  const user = await prisma.user.findUnique({
    where: { id: stored.userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      status: true,
      isEmailVerified: true,
      defaultCurrency: true,
      createdAt: true,
    },
  });
  if (!user) {
    throw new AppError('Refresh token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_REFRESH_TOKEN',
    });
  }
  if (user.status !== 'ACTIVE') {
    throw new AppError('This account has been disabled.', {
      statusCode: 403,
      code: 'ACCOUNT_DISABLED',
    });
  }

  // Rotation: revoke the old token and issue a fresh one in the same family.
  // Both writes happen atomically - a crash between them would strand the
  // family with zero valid tokens. (Deep dive on transactions is Phase 6.)
  const nextRefreshToken = signRefreshToken(user, stored.familyId);
  const nextExpiresAt = new Date(Date.now() + durationToMs(env.jwt.refreshExpiresIn));

  await prisma.$transaction([
    prisma.refreshToken.update({
      where: { id: stored.id },
      data: { revokedAt: new Date() },
    }),
    prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(nextRefreshToken),
        familyId: stored.familyId,
        expiresAt: nextExpiresAt,
        ipAddress: ip,
        userAgent,
      },
    }),
  ]);

  await logAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: 'REFRESH',
    resourceType: 'RefreshToken',
    metadata: { familyId: stored.familyId },
    ipAddress: ip,
    userAgent,
  });

  return {
    accessToken: signAccessToken(user),
    refreshToken: nextRefreshToken,
    expiresIn: env.jwt.accessExpiresIn,
    user: toSafeUser(user),
  };
}

export async function logout(refreshToken, ip, userAgent) {
  if (refreshToken) {
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
    });
    if (stored && !stored.revokedAt) {
      await prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: new Date() },
      });
      await logAudit({
        actorId: stored.userId,
        action: 'LOGOUT',
        resourceType: 'RefreshToken',
        resourceId: stored.id,
        ipAddress: ip,
        userAgent,
      });
    }
  }
}

export async function getCurrentUser(userId) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: PUBLIC_USER_FIELDS,
  });
  if (!user) {
    throw new AppError('Access token is invalid or expired.', {
      statusCode: 401,
      code: 'INVALID_ACCESS_TOKEN',
    });
  }
  return toSafeUser(user);
}

async function issueTokenPair(user, ip, userAgent) {
  // A familyId groups all rotated tokens from the same original login, so a
  // reuse detection can revoke the whole lineage in one update.
  const familyId = crypto.randomUUID();
  const refreshToken = signRefreshToken(user, familyId);
  const expiresAt = new Date(Date.now() + durationToMs(env.jwt.refreshExpiresIn));

  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      familyId,
      expiresAt,
      ipAddress: ip,
      userAgent,
    },
  });

  return {
    accessToken: signAccessToken(user),
    refreshToken,
    expiresIn: env.jwt.accessExpiresIn,
    familyId,
    user: toSafeUser(user),
  };
}
