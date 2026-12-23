import { Prisma } from '@prisma/client';

/**
 * Human-facing reference numbers.
 *
 * The field team and the customers read these out over the phone ("your job is
 * JOB-2026-0148"), so they are:
 *   - generated ONLY on the server, never accepted from a client
 *   - sequential per year, zero-padded so they sort lexically
 *   - UNIQUE in the database, so a collision is a hard error, never a duplicate
 *
 * "Highest existing + 1" is not atomic: two dispatchers booking at the same
 * millisecond would compute the same number. Rather than reach for a sequence
 * table or a serializable transaction, we let the unique constraint arbitrate -
 * the loser's INSERT fails with P2002 and simply retries against the new
 * maximum. Correct, lock-free, and the retry almost never fires.
 */
const MAX_ATTEMPTS = 5;
const SEQUENCE_WIDTH = 4;

const TRAILING_NUMBER = /(\d+)$/;

/** 'JOB-2026-0148' + 'JOB-2026-' => 149 */
function nextSequenceFrom(lastReference, prefix) {
  if (!lastReference || !lastReference.startsWith(prefix)) return 1;
  const match = TRAILING_NUMBER.exec(lastReference);
  return match ? Number(match[1]) + 1 : 1;
}

function formatReference(prefix, sequence) {
  return `${prefix}${String(sequence).padStart(SEQUENCE_WIDTH, '0')}`;
}

/**
 * Create a record whose unique human reference is generated here.
 *
 * @param {object}   options
 * @param {string}   options.prefix        e.g. 'JOB-2026-'
 * @param {string}   options.referenceKey  column holding the reference ('reference' | 'code' | 'number')
 * @param {object}   options.data          the rest of the row (no reference column)
 * @param {string[]} options.orderScope    columns the sequence is scoped to, so a
 *                                        per-year or per-customer counter does not
 *                                        collide with another scope's numbers.
 * @param {object}   options.select        Prisma select for the created row
 * @param {object}   options.create        Prisma create args, if not derivable
 */
export async function createWithReference(model, options) {
  const {
    prefix,
    referenceKey = 'reference',
    data,
    orderScope = [],
    select,
    create = {},
  } = options;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    // The scope filter keeps sequences independent (e.g. only the highest
    // reference of THIS year matters when the prefix already carries the year).
    const where = {};
    for (const field of orderScope) where[field] = data[field];

    const last = await model.findFirst({
      where,
      orderBy: { [referenceKey]: 'desc' },
      select: { [referenceKey]: true },
    });

    const reference = formatReference(prefix, nextSequenceFrom(last?.[referenceKey], prefix));

    try {
      return await model.create({
        data: { ...data, [referenceKey]: reference },
        select,
        ...create,
      });
    } catch (err) {
      const isCollision =
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
      if (!isCollision || attempt === MAX_ATTEMPTS) throw err;
      // Someone else took this number between our SELECT and our INSERT. Loop,
      // re-read the (now higher) maximum, and try again.
    }
  }

  // Unreachable: the loop either returns or rethrows.
  throw new Error('createWithReference exhausted its retries.');
}

/** 'JOB-2026-' for a date, so references are grouped by year. */
export function yearPrefix(base, date = new Date()) {
  return `${base}${date.getFullYear()}-`;
}

/**
 * Next reference WITHOUT inserting, for endpoints that need to show the customer
 * what their new job will be called before they confirm the booking.
 */
export async function peekReference(model, { prefix, referenceKey = 'reference', where = {} }) {
  const last = await model.findFirst({
    where,
    orderBy: { [referenceKey]: 'desc' },
    select: { [referenceKey]: true },
  });
  return formatReference(prefix, nextSequenceFrom(last?.[referenceKey], prefix));
}

export const references = {
  customer: () => 'PC-',
  job: (date) => yearPrefix('JOB-', date),
  complaint: (date) => yearPrefix('CMP-', date),
  invoice: (date) => yearPrefix('INV-', date),
  contract: (date) => yearPrefix('CTR-', date),
};
