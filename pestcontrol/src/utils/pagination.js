/**
 * Pagination helpers.
 *
 * Every list endpoint returns the same `meta` block, so a client can render a
 * pager without special-casing each resource. `page` is 1-based because that is
 * what a UI shows a human; it is converted to Prisma's 0-based `skip` here.
 */
export const MAX_PAGE_SIZE = 100;

export function pageMeta(page, limit, total) {
  return {
    page,
    limit,
    total,
    totalPages: limit > 0 ? Math.ceil(total / limit) : 0,
  };
}

/**
 * Turn validated { page, limit } into Prisma skip/take.
 */
export function toSkipTake(page, limit) {
  return { skip: (page - 1) * limit, take: limit };
}

/**
 * Run a count + a findMany concurrently.
 *
 * Two independent queries; issuing them in parallel halves the latency of a list
 * endpoint compared with awaiting them in sequence.
 */
export async function paginate(model, { where, page, limit, orderBy, select, include }) {
  const { skip, take } = toSkipTake(page, limit);
  const [total, items] = await Promise.all([
    model.count({ where }),
    model.findMany({ where, skip, take, orderBy, select, include }),
  ]);
  return { items, meta: pageMeta(page, limit, total) };
}
