// Prisma 7 configuration (P1012 fix, 6 Dec 2026).
// In Prisma 7 the datasource `url` is no longer allowed in schema.prisma.
// The connection URL for Migrate / generate / db push lives here instead.
// Local: DATABASE_URL="file:./data/taicon.db" (see .env.example).
// Postgres switch later: set DATABASE_URL to a postgres:// URL, change the
// provider in prisma/schema.prisma to "postgresql", and swap the adapter in
// lib/prisma.ts to @prisma/adapter-pg. No model changes are needed.
import "dotenv/config";
import { defineConfig, env } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: env("DATABASE_URL"),
  },
});
