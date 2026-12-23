import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

// System categories shared by every user. Seeding is idempotent: re-running
// the seed never creates duplicates.
export const systemCategories = [
  { name: 'Salary', kind: 'INCOME' },
  { name: 'Freelance', kind: 'INCOME' },
  { name: 'Business', kind: 'INCOME' },
  { name: 'Investments', kind: 'INCOME' },
  { name: 'Gifts', kind: 'INCOME' },
  { name: 'Other Income', kind: 'INCOME' },

  { name: 'Food', kind: 'EXPENSE' },
  { name: 'Transport', kind: 'EXPENSE' },
  { name: 'Bills', kind: 'EXPENSE' },
  { name: 'Entertainment', kind: 'EXPENSE' },
  { name: 'Shopping', kind: 'EXPENSE' },
  { name: 'Health', kind: 'EXPENSE' },
  { name: 'Education', kind: 'EXPENSE' },
  { name: 'Housing', kind: 'EXPENSE' },
  { name: 'Subscriptions', kind: 'EXPENSE' },
  { name: 'Other', kind: 'EXPENSE' },
];

async function main() {
  try {
    console.log('Seeding system categories...');

    let created = 0;
    let skipped = 0;

    for (const { name, kind } of systemCategories) {
      const existing = await prisma.category.findFirst({
        where: { name, kind, isSystem: true },
      });

      if (existing) {
        skipped += 1;
      } else {
        await prisma.category.create({
          data: { name, kind, isSystem: true, userId: null },
        });
        created += 1;
        console.log(`  created ${kind} ${name}`);
      }
    }

    console.log(`Done. created=${created} alreadyPresent=${skipped}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
