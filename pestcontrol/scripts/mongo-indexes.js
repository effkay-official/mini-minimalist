import 'dotenv/config';
import { MongoClient } from 'mongodb';

/**
 * MongoDB-specific partial unique indexes.
 *
 * Prisma models optional 1:1 relations with `@unique` on a nullable field, and
 * `prisma db push` creates a non-sparse unique index for it. In MongoDB a
 * non-sparse unique index treats every `null`/missing value as the same key, so
 * only one customer without a portal login (or one invoice without a job) could
 * ever exist. This script swaps those indexes for partial unique indexes that
 * only apply when the field is present.
 *
 * Run after `prisma db push` (wired into the db:push script).
 */
const PARTIAL_UNIQUE_INDEXES = [
  {
    collection: 'Customer',
    field: 'userId',
    prismaName: 'Customer_userId_key',
    name: 'Customer_userId_partial_unique',
  },
  {
    collection: 'Complaint',
    field: 'remedialJobId',
    prismaName: 'Complaint_remedialJobId_key',
    name: 'Complaint_remedialJobId_partial_unique',
  },
  {
    collection: 'Invoice',
    field: 'jobId',
    prismaName: 'Invoice_jobId_key',
    name: 'Invoice_jobId_partial_unique',
  },
];

export async function ensureMongoIndexes(url = process.env.DATABASE_URL) {
  const client = new MongoClient(url);
  try {
    await client.connect();
    const db = client.db();
    for (const { collection, field, prismaName, name } of PARTIAL_UNIQUE_INDEXES) {
      const col = db.collection(collection);
      const existing = await col.listIndexes().toArray();

      if (existing.some((idx) => idx.name === prismaName && !idx.partialFilterExpression)) {
        await col.dropIndex(prismaName);
      }
      const hasPartial = existing.some(
        (idx) => idx.name === name && idx.unique === true && idx.partialFilterExpression,
      );
      if (!hasPartial) {
        await col.createIndex(
          { [field]: 1 },
          {
            name,
            unique: true,
            partialFilterExpression: { [field]: { $type: 'string' } },
          },
        );
      }
    }
    return PARTIAL_UNIQUE_INDEXES;
  } finally {
    await client.close();
  }
}

// Run directly: node scripts/mongo-indexes.js
if (process.argv[1]?.endsWith('mongo-indexes.js')) {
  const ensured = await ensureMongoIndexes();
  for (const index of ensured) {
    console.log(`Ensured unique partial index ${index.collection}.${index.field}`);
  }
}
