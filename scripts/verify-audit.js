import prisma from '../src/config/prisma.js';

const rows = await prisma.$queryRaw`
  SELECT action, COUNT(*)::int AS count
  FROM "AuditLog"
  GROUP BY action
  ORDER BY COUNT(*) DESC;
`;

console.log('AuditLog action counts:');
for (const row of rows) {
  console.log(`  ${row.action} = ${row.count}`);
}

await prisma.$disconnect();
