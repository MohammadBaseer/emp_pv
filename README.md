# Uswah — AI Employee Platform

A SaaS platform where you create, configure, manage, talk to and delegate real work to a team of AI employees.

| Path | What it is |
|---|---|
| [`docs/`](docs/00-README.md) | Product & engineering blueprint: screenshot analysis, features, sitemap, UI/UX spec, architecture, database schema, AI employee architecture, API plan, security, roadmap, MVP scope |
| [`apps/web`](apps/web/README.md) | Frontend — Next.js (App Router) + React + TypeScript |
| `apps/api` | Express + TypeScript API. Login, invitations, platform admin, organizations, projects, employees, job descriptions, tasks, agent runs, approvals and GitHub issues; planned: the rest of the REST/Socket.IO API on PostgreSQL ([docs/08](docs/08-system-architecture.md), [docs/11](docs/11-api-endpoints.md)) |

API: `pnpm run dev:api` (http://localhost:4000/api/v1/health).

## Quick start

```bash
# from the repository root
pnpm install
pnpm run dev          # http://localhost:3000 → opens your workspace; the demo is at /p/northstar/team
```

Tests:

```bash
pnpm run typecheck
pnpm run test:unit    # store, agent simulation, markdown, formatting (node:test via tsx)
pnpm --filter @uswah/web exec playwright install chromium
pnpm run test:e2e     # builds, starts Next.js, runs the Playwright suite
```

The frontend has two modes. `/p/northstar` is a **local demo** (seeded data, simulated agent runs, saved in `localStorage`). Your own projects (`/p/<project id>`) load the organization, project, employees, job descriptions and tasks from the API and save changes to them to the database; other features there are not connected yet and are lost on reload.

## Evals

`pnpm --filter @uswah/api run eval` asks the real model (needs `GEMINI_API_KEY`) to do 8 small tasks and reports which went wrong. Name cases to run only those. It uses an in-memory database, so your data is not touched, but it does use your API quota. Cases are in `apps/api/src/evals/cases.ts`.

A super admin can also run them at `/admin` > Evals, where past results are kept.

## Database

PostgreSQL, accessed with Drizzle ([`packages/db`](packages/db)). Tables so far are listed in [docs/09](docs/09-database-schema.md); tenant tables have row-level security.

1. Fill in `apps/api/.env` (see `apps/api/.env.example`).
2. Apply migrations: `pnpm --filter @uswah/db run db:migrate`

Run migrations with an owner account. The application must connect with a separate account that has neither `SUPERUSER` nor `BYPASSRLS`, otherwise row-level security does not apply. Create it with [`app-role.sql`](packages/db/sql/app-role.sql) (`uswah_app`), then run `pnpm --filter @uswah/db run db:app-password`: it sets a random password and saves it in `apps/api/.env`.

Tests (`pnpm test:unit`) use an in-process Postgres and need no server.

## Login

The API uses Better Auth with email and password (`/api/auth/*`, and `/api/v1/me`). Set `BETTER_AUTH_SECRET` in `apps/api/.env` to a long random value, apply migrations, then run `pnpm dev:api`. Email verification, password reset, Google sign-in and 2FA are not set up yet.

To create a first account, set `SEED_USER_*` in `apps/api/.env` and run `pnpm --filter @uswah/api run seed:user`.

**Access is invite-only by default** (`SIGNUP_MODE=invite_only`). Add your email to `PLATFORM_ADMIN_EMAILS` to use `/admin`. There you invite a person by email to start their own organization (they name it and become its owner), or create a customer's organization yourself and invite its owner. You can also add other platform admins and read the admin audit log. Owners then invite their team from **Members**, where roles are changed and people removed; **Projects** renames, archives and restores projects, and **Organization** shows an overview, the history of changes and the organization's name. Invitations are emailed through Gmail when `EMAIL_USER` and `EMAIL_PASS` are set; the link is always shown too. Set `SIGNUP_MODE=open` to allow public sign-up at `/signup` (planned once billing and limits exist). See [docs/17](docs/17-admin-controls-and-access.md).

The web app signs in through the API, so run `pnpm dev:api` alongside `pnpm dev`. Set `API_URL` if the API is not on port 4000. After sign-in (or accepting an invitation), a new user names an organization and a first project.

## API so far

This section lists the main routes; admin, invitation, approval and GitHub routes are in [docs/17](docs/17-admin-controls-and-access.md) and [docs/11](docs/11-api-endpoints.md).

`GET /api/v1/me`, `POST /api/v1/orgs`, `GET /api/v1/orgs/:orgId`, and `GET`/`POST /api/v1/orgs/:orgId/projects`.

Before real use, create the restricted database account with [`packages/db/sql/app-role.sql`](packages/db/sql/app-role.sql) and set `DATABASE_APP_USER` and `DATABASE_APP_PASSWORD`.

Employees: `GET`/`POST /api/v1/orgs/:orgId/projects/:projectId/employees`, `GET`/`PATCH /api/v1/orgs/:orgId/employees/:id`, and `POST .../:id/{submit-for-approval,hire,pause,resume,fire,rehire}`. These are nested under the organization, unlike the shorter paths in docs/11.

Agent runs use Google Gemini (`GEMINI_API_KEY`). `GEMINI_MODEL` sets the server default, and each project can choose its own model on the **AI model** page (`GET`/`PUT projects/:projectId/model`). Prices and free tiers are listed in `apps/api/src/config/models.ts` and need updating when Google changes them.

Job descriptions, also under `/api/v1/orgs/:orgId`: `GET`/`POST projects/:projectId/job-descriptions`, `GET job-descriptions/:id`, `GET`/`POST job-descriptions/:id/versions`, and `POST job-description-versions/:versionId/{submit,approve,reject}`. Approving and rejecting need an admin.

Tasks, also under `/api/v1/orgs/:orgId`: `GET`/`POST projects/:projectId/tasks`, `GET`/`PATCH`/`DELETE tasks/:taskId`, `POST tasks/:taskId/move` (`{status, beforeId?}`), and `GET`/`POST tasks/:taskId/comments`.
