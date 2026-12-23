import 'dotenv/config';
import prisma from '../src/config/prisma.js';

async function main() {
  const categories = await prisma.category.findMany({
    orderBy: [{ kind: 'asc' }, { name: 'asc' }],
  });
  console.log(`Categories in DB: ${categories.length}`);
  for (const c of categories) {
    console.log(`  [${c.kind}] ${c.name} ${c.isSystem ? '(system)' : '(user)'}`);
  }

  const tables = await prisma.$queryRaw`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
    ORDER BY table_name;
  `;
  console.log('\nTables:');
  for (const t of tables) {
    console.log(`  ${t.table_name}`);
  }

  await prisma.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
