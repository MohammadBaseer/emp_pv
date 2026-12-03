# Crew — AI Employee Platform

A SaaS platform where you create, configure, manage, talk to and delegate real work to a team of AI employees.

| Path | What it is |
|---|---|
| [`docs/`](docs/00-README.md) | Product & engineering blueprint: screenshot analysis, features, sitemap, UI/UX spec, architecture, database schema, AI employee architecture, API plan, security, roadmap, MVP scope |
| [`apps/web`](apps/web/README.md) | Frontend — Next.js (App Router) + React + TypeScript |
| `apps/api` | Express + TypeScript API. So far only a health check; planned: REST/Socket.IO API on PostgreSQL ([docs/08](docs/08-system-architecture.md), [docs/11](docs/11-api-endpoints.md)) |

API: `pnpm run dev:api` (http://localhost:4000/api/v1/health).

## Quick start

```bash
# from the repository root
pnpm install
pnpm run dev          # http://localhost:3000 → redirects to /p/northstar/team
```

Tests:

```bash
pnpm run typecheck
pnpm run test:unit    # store, agent simulation, markdown, formatting (node:test via tsx)
pnpm --filter @crew/web exec playwright install chromium
pnpm run test:e2e     # builds, starts Next.js, runs the Playwright suite
```

The frontend currently runs on a **local demo store** (seeded data, simulated agent runs, saved in `localStorage`). Every mutation goes through one actions module (`apps/web/src/lib/store/actions.ts`) whose operations mirror the planned API endpoints, so it can be swapped for the Express API without changing the UI.

## Database

PostgreSQL, accessed with Drizzle ([`packages/db`](packages/db)). So far: users, organizations, memberships and projects, with row-level security.

1. Fill in `apps/api/.env` (see `apps/api/.env.example`).
2. Apply migrations: `pnpm --filter @crew/db run db:migrate`

Run migrations with an owner account. The application must connect with a separate account that has neither `SUPERUSER` nor `BYPASSRLS`, otherwise row-level security does not apply.

Tests (`pnpm test:unit`) use an in-process Postgres and need no server.
