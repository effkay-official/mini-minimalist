// Prisma CLI configuration (Prisma ORM 6).
// The CLI does not load .env by itself, so we load it here with dotenv.
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  // MongoDB has no Prisma Migrate; schema changes use `prisma db push`.
  migrations: { seed: 'node prisma/seed.js' },
  datasource: { url: env('DATABASE_URL') },
});
