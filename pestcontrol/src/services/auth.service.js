import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';
import env from '../config/env.js';
import { AppError } from '../errors/AppError.js';
import { hashPassword, verifyPassword, hashToken } from '../utils/security.js';
import { signAccessToken, signRefreshToken, verifyToken } from '../utils/jwt.js';
import { durationToMs } from '../utils/duration.js';
import { paginate } from '../utils/pagination.js';
import { createWithReference, references } from '../utils/reference.js';
import { logAudit } from './audit.service.js';

/**
 * Auth service - all credential logic lives here, controllers stay thin.
 *
 * The audit "action" strings follow a convention (VERB_NOUN) so dashboards can
 * be built over them without restructuring the log.
 */

const PUBLIC_USER_FIELDS = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  status: true,
  licenseNumber: true,
  customerAccount: { select: { id: true, code: true, name: true } },
  createdAt: true,
};

export function toSafeUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    licenseNumber: user.licenseNumber,
    // Flattened because clients ask "which company am I?" more often than they
    // need the nested object.
    customer: user.customerAccount ?? null,
    createdAt: user.createdAt,
  };
}

/**
 * Self-registration for a customer portal login.
 *
 * A customer is created alongside the login so that the new account can
 * immediately see (and raise complaints about) their own sites. Two paths:
 *   - customerCode supplied: attach the login to that existing account.
 *   - no code: create a PROSPECT record. PROSPECT is not a client of ours yet,
 *     so it cannot have jobs or invoices - the office upgrades it once a
 *     service agreement is signed.
 */
export async function register(userData, ip, userAgent) {
  const existing = await prisma.user.findUnique({ where: { email: userData.email } });
  if (existing) {
    throw new AppError('An account with this email already exists.', {
      statusCode: 409,
      code: 'EMAIL_IN_USE',
    });
  }

  const linkedCustomer = userData.customerCode
    ? await prisma.customer.findUnique({ where: { code: userData.customerCode } })
    : null;

  if (userData.customerCode && !linkedCustomer) {
    throw new AppError('We could not find an account with that code.', {
      statusCode: 400,
      code: 'CUSTOMER_CODE_NOT_FOUND',
    });
  }
  if (linkedCustomer?.userId) {
    throw new AppError('That account already has portal access.', {
      statusCode: 409,
      code: 'CUSTOMER_ALREADY_LINKED',
    });
  }

  const passwordHash = await hashPassword(userData.password);

  // The customer row and the login must appear together: a login with no
  // customer behind it can see nothing and would be a silent dead end.
  const user = await prisma.$transaction(async (tx) => {
    const customer = linkedCustomer
      ? await tx.customer.update({
          where: { id: linkedCustomer.id },
          data: {
            // Fill in gaps the office already knew, never overwrite them with
            // whatever the customer typed into the sign-up form.
            email: linkedCustomer.email ?? userData.email,
            phone: linkedCustomer.phone ?? userData.phone,
          },
        })
      : await createWithReference(tx.customer, {
          prefix: references.customer(),
          referenceKey: 'code',
          data: {
            name: userData.name,
            type: 'INDIVIDUAL',
            status: 'PROSPECT',
            contactName: userData.name,
            email: userData.email,
            phone: userData.phone,
          },
        });

    // The FK lives on Customer.userId, not on User, so the link is written as
    // a nested relation rather than a scalar id.
    return tx.user.create({
      data: {
        name: userData.name,
        email: userData.email,
        phone: userData.phone,
        passwordHash,
        role: 'CUSTOMER',
        customerAccount: { connect: { id: customer.id } },
      },
      select: PUBLIC_USER_FIELDS,
    });
  });

  await logAudit({
    actorId: user.id,
    actorEmail: user.email,
    action: 'REGISTER',
    resourceType: 'User',
    resourceId: user.id,
    metadata: { customerId: user.customerAccount?.id },
    ipAddress: ip,
    userAgent,
  });

  return user;
}

/**
 * Staff account creation (ADMIN only).
 *
 * Lives here rather than in register() so the role can never come from the
 * public sign-up path.
 */
export async function createStaff(staffData, actor, ip, userAgent) {
  const existing = await prisma.user.findUnique({ where: { email: staffData.email } });
  if (existing) {
    throw new AppError('An account with this email already exists.', {
      statusCode: 409,
      code: 'EMAIL_IN_USE',
    });
  }

  const user = await prisma.user.create({
    data: {
      name: staffData.name,
      email: staffData.email,
      phone: staffData.phone,
      role: staffData.role,
      licenseNumber: staffData.licenseNumber,
      passwordHash: await hashPassword(staffData.password),
    },
    select: PUBLIC_USER_FIELDS,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_STAFF',
    resourceType: 'User',
    resourceId: user.id,
    metadata: { role: user.role },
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
    select: { ...PUBLIC_USER_FIELDS, passwordHash: true },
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
    metadata: { familyId: result.familyId, role: user.role },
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
    select: PUBLIC_USER_FIELDS,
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
  // family with zero valid tokens.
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

export async function listUsers(query) {
  const where = {
    role: query.role,
    status: query.status,
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { email: { contains: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const { items, meta } = await paginate(prisma.user, {
    where,
    page: query.page,
    limit: query.limit,
    orderBy: [{ name: 'asc' }],
    select: { ...PUBLIC_USER_FIELDS, updatedAt: true },
  });

  return { items: items.map(toSafeUser), meta };
}

/**
 * Update a user's profile, role or status.
 *
 * Guards on the ACTOR's own id, not just on the role: an admin who disables the
 * last remaining admin locks everyone out of user management permanently, and
 * an admin accidentally demoting themselves is the same bug with extra steps.
 */
export async function updateUser(targetId, patch, actor, ip, userAgent) {
  const target = await prisma.user.findUnique({
    where: { id: targetId },
    select: PUBLIC_USER_FIELDS,
  });
  if (!target) {
    throw new AppError('User not found.', { statusCode: 404, code: 'USER_NOT_FOUND' });
  }

  const losingAdmin =
    target.role === 'ADMIN' &&
    ((patch.role && patch.role !== 'ADMIN') || patch.status === 'DISABLED');
  if (losingAdmin) {
    if (target.id === actor.id) {
      throw new AppError('You cannot remove your own admin access.', {
        statusCode: 400,
        code: 'CANNOT_DEMOTE_SELF',
      });
    }
    const remaining = await prisma.user.count({ where: { role: 'ADMIN', status: 'ACTIVE' } });
    if (remaining <= 1) {
      throw new AppError('At least one active admin must remain.', {
        statusCode: 400,
        code: 'LAST_ADMIN',
      });
    }
  }

  const user = await prisma.user.update({
    where: { id: targetId },
    data: patch,
    select: PUBLIC_USER_FIELDS,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_USER',
    resourceType: 'User',
    resourceId: user.id,
    metadata: { changed: Object.keys(patch) },
    ipAddress: ip,
    userAgent,
  });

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
