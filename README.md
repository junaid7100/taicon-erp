# TAICON ERP — Local Rebuild (Chunk 0: Foundation)

Next.js 15 + React 19 + TypeScript + Tailwind v4. Local only — nothing here
touches the live developer system or deploys anywhere.

## Run it

```bash
npm install --legacy-peer-deps   # npm 10.9.4 needs this flag (Prisma peer-dep bug)
npm run db:seed                  # TAICON + 4 users + master data (idempotent)
npm run build && npm start       # http://localhost:3000
# or: npm run dev
```

Seed logins (temporary passwords — change on first use):
`chief.admin` / `hr.manager` / `finance.manager` / `site.admin` — all `Taicon2026!`.

## Layout

- `prisma/schema.prisma` — canonical data model (PostgreSQL-compatible).
- `lib/db.ts` + `lib/db/migrations/001.sql` — local SQLite layer (Node `node:sqlite`).
- `lib/auth.ts` — JWT + bcrypt, server-side role checks.
- `lib/nav.ts` — the 48-link navigation map.
- `lib/audit.ts` — audit-trail writer (real actor names, old/new values).
- `lib/storage.ts` — StorageProvider (local disk now, S3-compatible later).
- `lib/exports.ts` — CSV / Excel / PDF helpers.
- `lib/expiry.ts` — 30-day document-expiry states (spec §5.3).
- `lib/seed.ts` + `scripts/seed.ts` — seed data.
- `app/api/` — REST routes (auth, companies, projects, master-data, audit, approvals, users, files, exports, dashboard, notifications).
- `app/(shell)/` — protected pages; 8 built, 40 placeholder shells for Chunks 1–9.
- `components/` — Shell, Sidebar, TopBar (⌘K palette), ModulePlaceholder.

## Docs

- Build plan: `../00-BUILD-PLAN.md`
- Edit prompt template: `../EDIT-PROMPT.md`
- This chunk: `../chunks/00-foundation.md`
- Live review + spec comparison: `../../taicon-erp/`
