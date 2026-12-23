import { prisma } from '../config/prisma.js';
import { AppError } from '../errors/AppError.js';
import { paginate } from '../utils/pagination.js';
import { logAudit } from './audit.service.js';

/**
 * Pest catalogue service.
 *
 * A PestType is shared reference data: jobs and complaints point at it, so it is
 * never hard-deleted. Retiring one out of the pickers is done with isActive, and
 * even that is refused while historical records still reference it - a job
 * report that reads "unidentified insect" because the row was deleted is
 * worthless to the office and to the customer reading it back.
 */

const USAGE_INCLUDE = { _count: { select: { jobPests: true, complaints: true } } };

export async function listPestTypes(query) {
  const where = {
    defaultSeverity: query.severity,
    isPublicHealth: query.vector,
    isActive: query.isActive,
    // Names are typed from memory ("cockroach", "rodent"); codes are read off a
    // paper docket, so a code has to match exactly rather than as a substring.
    ...(query.search
      ? {
          OR: [
            { name: { contains: query.search, mode: 'insensitive' } },
            { code: { equals: query.search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const { items, meta } = await paginate(prisma.pestType, {
    where,
    page: query.page,
    limit: query.limit,
    // Alphabetical: the catalogue is a picking list, not a report.
    orderBy: [{ name: 'asc' }],
    include: USAGE_INCLUDE,
  });

  return { items, meta };
}

export async function getPestType(id) {
  const pestType = await prisma.pestType.findUnique({ where: { id }, include: USAGE_INCLUDE });
  if (!pestType) {
    throw new AppError('Pest type not found.', { statusCode: 404, code: 'PEST_TYPE_NOT_FOUND' });
  }
  return pestType;
}

export async function createPestType(data, actor, ip, userAgent) {
  const clash = await prisma.pestType.findUnique({
    where: { code: data.code },
    select: { id: true },
  });
  if (clash) {
    throw new AppError('A pest with that code already exists.', {
      statusCode: 409,
      code: 'PEST_CODE_IN_USE',
    });
  }

  const pestType = await prisma.pestType.create({ data, include: USAGE_INCLUDE });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'CREATE_PEST_TYPE',
    resourceType: 'PestType',
    resourceId: pestType.id,
    metadata: { code: pestType.code, name: pestType.name },
    ipAddress: ip,
    userAgent,
  });

  return pestType;
}

export async function updatePestType(id, patch, actor, ip, userAgent) {
  const existing = await prisma.pestType.findUnique({ where: { id }, select: { id: true } });
  if (!existing) {
    throw new AppError('Pest type not found.', { statusCode: 404, code: 'PEST_TYPE_NOT_FOUND' });
  }

  const pestType = await prisma.pestType.update({
    where: { id },
    data: patch,
    include: USAGE_INCLUDE,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'UPDATE_PEST_TYPE',
    resourceType: 'PestType',
    resourceId: pestType.id,
    metadata: { changed: Object.keys(patch) },
    ipAddress: ip,
    userAgent,
  });

  return pestType;
}

/**
 * Take a pest out of the catalogue without destroying it.
 *
 * Refused outright once jobs or complaints reference it: those records have to
 * keep resolving to a pest that means something, and the only honest alternative
 * would be a hard delete. The counts come back in the error so the dispatcher can
 * see which records are holding it.
 */
export async function archivePestType(id, actor, ip, userAgent) {
  const existing = await prisma.pestType.findUnique({ where: { id }, include: USAGE_INCLUDE });
  if (!existing) {
    throw new AppError('Pest type not found.', { statusCode: 404, code: 'PEST_TYPE_NOT_FOUND' });
  }

  const { jobPests, complaints } = existing._count;
  if (jobPests > 0 || complaints > 0) {
    throw new AppError('This pest is used by historical records and cannot be archived.', {
      statusCode: 409,
      code: 'PEST_TYPE_IN_USE',
      details: { jobPests, complaints },
    });
  }

  // Already archived: return it untouched rather than writing a second audit row
  // that claims something changed.
  if (!existing.isActive) return existing;

  const pestType = await prisma.pestType.update({
    where: { id },
    data: { isActive: false },
    include: USAGE_INCLUDE,
  });

  await logAudit({
    actorId: actor.id,
    actorEmail: actor.email,
    action: 'ARCHIVE_PEST_TYPE',
    resourceType: 'PestType',
    resourceId: pestType.id,
    metadata: { code: pestType.code },
    ipAddress: ip,
    userAgent,
  });

  return pestType;
}
