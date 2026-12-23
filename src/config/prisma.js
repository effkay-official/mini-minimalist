import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

// Reuse a single PrismaClient across the app. In dev, `node --watch` reloads
// modules on every change; without this guard a fresh client (and its
// connection pool) would be created per restart and leak connections.
// Prisma v7 connects to PostgreSQL through a driver adapter; the SQL to run
// is compiled client-side, so the database connection string lives here.
const globalForPrisma = globalThis;

function createPrismaClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.prisma = prisma;
}

export default prisma;
