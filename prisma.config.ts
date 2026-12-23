// Prisma CLI configuration (Prisma ORM 7+).
// The CLI no longer loads .env by itself, so we load it here with dotenv.
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',

  // Where migrations live and what `prisma db seed`/`migrate reset` runs.
  migrations: {
    path: 'prisma/migrations',
    seed: 'node prisma/seed.js',
  },

  datasource: {
    url: env('DATABASE_URL'),
  },
});
