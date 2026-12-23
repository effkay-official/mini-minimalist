import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { paginate } from '../utils/pagination.js';
import { logAudit } from './audit.service.js';

/**
 * Service activity service - the "what we do" catalogue, plus the technician
 * qualifications that decide who may perform each entry.
 *
 * MONEY: standardPrice is a NUMERIC column. Input arrives as a JS number (the
 * validator already bounded it) and is converted with Prisma.Decimal here; no
 * arithmetic is ever done on it, because a float is the wrong tool for money.
 */

// The dispatcher needs "who can do what" on the same screen as the activity, so
// the technician is inlined rather than left as an id to fetch per row.
const QUALIFICATION_INCLUDE = {
  include: {
    user: {
      select: { id: true, name: true, email: true, phone: true, licenseNumber: true, status: true },
    },
  },
  orderBy: { user: { name: 'asc' } },
};

export async function listActivities(query) {
  const where = {
    isActive: query.isActive,
    requiresCertification: query.requiresCertification,
    // Same rule as the pest catalogue: names are typed, codes are read aloud.
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { code: { equals: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const { items, meta } = await paginate(prisma.serviceActivity, {
    where,
    page: query.page,
    limit: query.limit,
    // The office maintains the intended order of the catalogue (inspection
    // first, fogging last); the name breaks ties so paging stays stable.
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: query.includeQualifications
      ? { qualifications: QUALIFICATION_INCLUDE }
      : { _count: { select: { qualifications: true } } },
  });

  return { items, meta };
}

export async function getActivity(id) {
  const activity = await prisma.serviceActivity.findUnique({
    where: { id },
    include: {
      qualifications: QUALIFICATION_INCLUDE,
      _count: { select: { jobs: true } },
    },
  });
  if (!activity) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }
  return activity;
}

export async function createActivity(data, actor, ip, userAgent) {
  const clash = await prisma.serviceActivity.findUnique({
    where: { code: data.code },
    select: { id: true },
  });
  if (clash) {
    throw new AppError('A service activity with that code already exists.', {
      statusCode: 409,
      code: 'ACTIVITY_CODE_IN_USE',
    });
  }

  const activity = await prisma.serviceActivity.create({
    data: { ...data, standardPrice: new Prisma.Decimal(data.standardPrice) },
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_ACTIVITY',
    resourceType: 'ServiceActivity',
    resourceId: activity.id,
    metadata: { code: activity.code, name: activity.name },
    ipAddress: ip,
    userAgent,
  });

  return activity;
}

export async function updateActivity(id, patch, actor, ip, userAgent) {
  const existing = await prisma.serviceActivity.findUnique({
    where: { id },
    select: { id: true },
  });
  if (!existing) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }

  const data = { ...patch };
  // `set` (not a bare value) is what tells Prisma this column is a Decimal being
  // written explicitly rather than a plain scalar.
  if (patch.standardPrice !== undefined) {
    data.standardPrice = { set: new Prisma.Decimal(patch.standardPrice) };
  }

  const activity = await prisma.serviceActivity.update({ where: { id }, data });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_ACTIVITY',
    resourceType: 'ServiceActivity',
    resourceId: activity.id,
    metadata: { changed: Object.keys(patch) },
    ipAddress: ip,
    userAgent,
  });

  return activity;
}

/**
 * Retire an activity from the catalogue.
 *
 * Refused once any job references it, for the same reason as a pest: historical
 * jobs must keep resolving to a meaningful activity, and the job count is the
 * evidence for that refusal.
 */
export async function archiveActivity(id, actor, ip, userAgent) {
  const existing = await prisma.serviceActivity.findUnique({
    where: { id },
    include: { _count: { select: { jobs: true } } },
  });
  if (!existing) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }

  if (existing._count.jobs > 0) {
    throw new AppError('This activity is used by historical jobs and cannot be archived.', {
      statusCode: 409,
      code: 'ACTIVITY_IN_USE',
      details: { jobs: existing._count.jobs },
    });
  }

  if (!existing.isActive) return existing;

  const activity = await prisma.serviceActivity.update({
    where: { id },
    data: { isActive: false },
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ARCHIVE_ACTIVITY',
    resourceType: 'ServiceActivity',
    resourceId: activity.id,
    metadata: { code: activity.code },
    ipAddress: ip,
    userAgent,
  });

  return activity;
}

/**
 * Record that a technician is certified for an activity.
 *
 * The target must be a TECHNICIAN: handing a qualification to a dispatcher is a
 * data-entry mistake, not a permission question, so it is a 400 rather than a
 * 403. The write is an upsert on the (userId, serviceActivityId) unique key,
 * because re-certifying somebody is a normal yearly event and must update the
 * existing certificate rather than fail on the compound key.
 */
export async function addQualification(data, actor, ip, userAgent) {
  const { userId, serviceActivityId, certificateNumber, certifiedAt, expiresAt } = data;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!user) {
    throw new AppError('User not found.', { statusCode: 404, code: 'USER_NOT_FOUND' });
  }
  if (user.role !== 'TECHNICIAN') {
    throw new AppError('Qualifications can only be recorded for a technician.', {
      statusCode: 400,
      code: 'NOT_A_TECHNICIAN',
    });
  }

  const activity = await prisma.serviceActivity.findUnique({
    where: { id: serviceActivityId },
    select: { id: true, code: true },
  });
  if (!activity) {
    throw new AppError('Service activity not found.', {
      statusCode: 404,
      code: 'ACTIVITY_NOT_FOUND',
    });
  }

  const qualification = await prisma.technicianQualification.upsert({
    where: { userId_serviceActivityId: { userId, serviceActivityId } },
    create: { userId, serviceActivityId, certificateNumber, certifiedAt, expiresAt },
    // Omitted fields are left as they are: re-certifying with just a new
    // certificate number should not wipe the dates on the row.
    update: { certificateNumber, certifiedAt, expiresAt },
    include: QUALIFICATION_INCLUDE,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ADD_QUALIFICATION',
    resourceType: 'ServiceActivity',
    resourceId: serviceActivityId,
    metadata: { userId, certificateNumber, activityCode: activity.code },
    ipAddress: ip,
    userAgent,
  });

  return qualification;
}

export async function removeQualification(activityId, userId, actor, ip, userAgent) {
  const { count } = await prisma.technicianQualification.deleteMany({
    where: { serviceActivityId: activityId, userId },
  });
  if (count === 0) {
    throw new AppError('That technician does not hold this qualification.', {
      statusCode: 404,
      code: 'QUALIFICATION_NOT_FOUND',
    });
  }

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'REMOVE_QUALIFICATION',
    resourceType: 'ServiceActivity',
    resourceId: activityId,
    metadata: { userId },
    ipAddress: ip,
    userAgent,
  });
}

/**
 * The dispatcher's "who is free to do fogging" screen.
 *
 * An activity id narrows the list to its qualified technicians; without one the
 * filter would be meaningless, so it is omitted and the whole bench is listed.
 */
export async function listTechnicians(query) {
  const where = {
    role: 'TECHNICIAN',
    ...(query.serviceActivityId && query.qualifiedOnly
      ? { qualifications: { some: { serviceActivityId: query.serviceActivityId } } }
      : {}),
  };

  const { items, meta } = await paginate(prisma.user, {
    where,
    page: query.page,
    limit: query.limit,
    orderBy: [{ name: 'asc' }],
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      licenseNumber: true,
      status: true,
      qualifications: {
        include: { serviceActivity: { select: { id: true, code: true, name: true } } },
      },
    },
  });

  return { items, meta };
}
