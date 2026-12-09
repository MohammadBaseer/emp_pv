---
paths:
  - "packages/db/**"
---
# Database rules

- Every tenant table has `organization_id`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, and a policy on `app.org_id`. `packages/db/tests/tenant-guard.test.ts` fails if one is missing.
- Run tenant queries inside `withOrg`, and still filter by organization.
- Migrations in `packages/db/migrations/` that are on `main` are never edited. Add a new one. Migrations are additive: no drops, no renames, no type changes of used columns.
- Schema change: edit `packages/db/src/schema.ts`, run `pnpm --filter @uswah/db run db:generate`, add an RLS migration for new tenant tables, then ask before `db:migrate` (the settings may point at a shared database).
- The API connects as the restricted account, never as a superuser.
- JSON columns (such as proposals) change shape without a migration: keep old rows readable.
