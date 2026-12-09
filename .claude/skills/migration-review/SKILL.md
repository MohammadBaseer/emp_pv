---
name: migration-review
description: Check a database migration before it is applied. Use when a schema change or SQL migration is added.
---
1. `git diff origin/main --stat -- packages/db/migrations` must show only added files. An edited migration on `main` is a failure: add a new one.
2. The migration is additive: no `DROP`, no rename, no narrowing of a column that is still used.
3. A new tenant table has `organization_id`, `ENABLE` and `FORCE ROW LEVEL SECURITY`, and a policy on `app.org_id`. Run `pnpm --filter @uswah/db run test:unit`.
4. Check that the old API version still works with the new schema (deploys overlap).
5. Never run `db:migrate` yourself against a shared database: ask first.
