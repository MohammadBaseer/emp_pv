# Architecture overview

Uswah is a platform where a company hires AI employees that work on tasks, and people approve every action that leaves the platform.

- `apps/web`: Next.js. Talks to the API only; polls for changes.
- `apps/api`: Express and Better Auth. Split by layer in `apps/api/src/`: `routes/` (addresses and role checks), `controllers/` (input and responses), `services/` (business logic), `models/` (database queries), plus `middleware/`, `integrations/`, `tools/`, `jobs/`, `config/` and `utils/`. Everything is mounted in `apps/api/src/app.ts` under `/api/v1`. A background worker (`jobs/worker.ts`) runs the employees' tasks.
- `packages/db`: Drizzle schema, migrations, row-level security (RLS) and the restricted `uswah_app` role.
- PostgreSQL holds everything, including the job queue. There is no Redis, BullMQ or Socket.IO (see `docs/decisions/`..

## Tenancy
Every tenant table has `organization_id` and forced RLS. The API sets `app.org_id` per transaction with `withOrg` and connects as the restricted role. `packages/db/tests/tenant-guard.test.ts` fails when a table lacks a policy.

## Requests
`checkOrigin`, then `requireUser` (session), then `requireRole` per route, then Zod validation. `apps/api/tests/route-inventory.test.ts` checks that every route is in `apps/api/tests/routes.manifest.json` and refuses a request with no session.

See `agent-runtime.md`, `integrations.md` and `deployment.md`.
