// Prisma client smoke test (Chunk 0, P1012 fix).
// Usage:  npx tsx scripts/prisma-smoke.ts
// Reads the SAME database file the node:sqlite runtime uses
// (DATABASE_URL, default file:./data/taicon.db) through the Prisma
// client, and prints row counts. Exit 0 = client works.
import { prisma } from "../lib/prisma";

async function main() {
  const [users, companies, masterData, auditEvents] = await Promise.all([
    prisma.user.count(),
    prisma.company.count(),
    prisma.masterListValue.count(),
    prisma.auditEvent.count(),
  ]);
  console.log(
    JSON.stringify({ users, companies, masterData, auditEvents }, null, 2),
  );
  console.log("Prisma client OK — expected: 4 users, 1 company (TAICON), 104 master-data values.");
}

main()
  .catch((e) => {
    console.error("Prisma smoke test FAILED:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
