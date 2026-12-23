import 'dotenv/config';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * MongoDB persistence adapter for exact money.
 *
 * MongoDB's Prisma connector has no `Decimal` scalar type, and IEEE-754 floats
 * must never hold money. Every monetary column is therefore stored as an `Int`
 * count of minor units (1/100 of the major unit; `taxRate` in basis points), and
 * this Prisma Client extension translates at the boundary:
 *
 *   writes: Prisma.Decimal (or numeric string/number) in major units -> Int kobo
 *   reads:  Int kobo -> Prisma.Decimal in major units
 *
 * Service code keeps doing exact `Prisma.Decimal` arithmetic and the API keeps
 * returning decimal strings; MongoDB only ever stores exact integers.
 */
const MONEY_FIELDS = new Set([
  'standardPrice', // activity list price
  'pricePerVisit', // contract rate
  'chargeAmount', // job charge
  'compensationAmount', // complaint goodwill
  'subtotal',
  'discount',
  'taxRate', // percent in basis points (7.50% -> 750)
  'taxAmount',
  'total',
  'amountPaid',
  'balance',
  'amount', // payment
]);

const SCALE = new Prisma.Decimal(100);
const NUMERIC_STRING = /^-?\d+(?:\.\d+)?$/;

function isDecimal(value) {
  return value instanceof Prisma.Decimal || Prisma.Decimal.isDecimal?.(value) === true;
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object') return false;
  if (isDecimal(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNumeric(value) {
  if (isDecimal(value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && NUMERIC_STRING.test(value.trim());
}

function toMinorUnits(value) {
  return new Prisma.Decimal(value ?? 0)
    .times(SCALE)
    .toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP)
    .toNumber();
}

function toMajorDecimal(value) {
  return new Prisma.Decimal(value).div(SCALE);
}

function walk(value, key, direction) {
  if (Array.isArray(value)) {
    return value.map((item) => walk(item, key, direction));
  }
  if (!isPlainObject(value)) return value;

  const converted = {};
  for (const [childKey, childValue] of Object.entries(value)) {
    const isMoney = MONEY_FIELDS.has(childKey);
    if (isMoney && isNumeric(childValue)) {
      converted[childKey] =
        direction === 'write' ? toMinorUnits(childValue) : toMajorDecimal(childValue);
    } else {
      converted[childKey] = walk(childValue, childKey, direction);
    }
  }
  return converted;
}

// Relation fields (and the model each points at), from the generated schema.
const RELATIONS = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [
    model.name,
    new Map(
      model.fields
        .filter((field) => field.kind === 'object' && field.relationName)
        .map((field) => [field.name, field.type]),
    ),
  ]),
);

/**
 * MongoDB null-filter compatibility.
 *
 * On PostgreSQL, `where: { field: null }` means "field IS NULL" and
 * `where: { field: { not: null } }` means "field IS NOT NULL". Prisma writes
 * null optional fields as *missing* keys on MongoDB, and there `field: null`
 * matches only an explicit BSON null (so it matches nothing we ever wrote).
 *
 * Translate scalar null filters using MongoDB's `isSet` filter:
 *   field: null            -> field: { isSet: false }
 *   field: { equals: null }-> field: { isSet: false }
 *   field: { not: null }   -> field: { isSet: true }
 *
 * Relation filters (`{ customerAccount: null }`, `{ invoice: { isNot: null } }`,
 * `{ jobs: { some: { ... } } }`) are handled natively by Prisma and must pass
 * through untouched.
 */
function normalizeWhere(where, model) {
  if (Array.isArray(where)) return where.map((item) => normalizeWhere(item, model));
  if (!isPlainObject(where)) return where;

  const relations = RELATIONS.get(model);
  const result = {};
  for (const [key, value] of Object.entries(where)) {
    if (key === 'AND' || key === 'OR' || key === 'NOT') {
      result[key] = normalizeWhere(value, model);
      continue;
    }
    const relatedModel = relations?.get(key);
    if (relatedModel) {
      // Relation filter: `null`, `is`, `isNot`, `some`, `every`, `none`.
      if (isPlainObject(value)) {
        const normalized = {};
        for (const [op, opValue] of Object.entries(value)) {
          normalized[op] =
            (op === 'is' || op === 'isNot' || op === 'some' || op === 'every' || op === 'none') &&
            isPlainObject(opValue)
              ? normalizeWhere(opValue, relatedModel)
              : opValue;
        }
        result[key] = normalized;
      } else {
        result[key] = value;
      }
      continue;
    }
    if (value === null) {
      result[key] = { isSet: false };
      continue;
    }
    if (!isPlainObject(value)) {
      result[key] = value;
      continue;
    }
    const normalized = {};
    for (const [op, opValue] of Object.entries(value)) {
      if (op === 'equals' && opValue === null) {
        normalized.isSet = false;
      } else if (op === 'not' && opValue === null) {
        normalized.isSet = true;
      } else if (op === 'not' && isPlainObject(opValue)) {
        normalized[op] = normalizeWhere(opValue, model);
      } else {
        normalized[op] = opValue;
      }
    }
    result[key] = normalized;
  }
  return result;
}

function normalizeWhereArgs(args, model) {
  if (Array.isArray(args)) return args.map((item) => normalizeWhereArgs(item, model));
  if (!isPlainObject(args)) return args;
  const result = {};
  for (const [key, value] of Object.entries(args)) {
    if (key === 'where') {
      result[key] = normalizeWhere(value, model);
    } else if (key === 'data') {
      result[key] = value; // writes keep their literal nulls
    } else {
      result[key] = normalizeWhereArgs(value, model);
    }
  }
  return result;
}

function createPrismaClient() {
  const base = new PrismaClient({ log: process.env.PRISMA_LOG ? ['warn', 'error'] : ['error'] });
  return base.$extends({
    name: 'mongodb-money-and-null-compat',
    query: {
      $allModels: {
        async $allOperations({ model, args, query }) {
          const result = await query(normalizeWhereArgs(walk(args, '', 'write'), model));
          return walk(result, '', 'read');
        },
      },
    },
  });
}

// Reuse a single PrismaClient across the app. In dev, `node --watch` reloads
// modules on every change; without this guard a fresh client (and its
// connection pool) would be created per restart and leak connections.
const globalForPrisma = globalThis;

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export default prisma;
