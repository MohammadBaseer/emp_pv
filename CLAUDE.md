# Crew: project notes for Claude Code

Status as of 3 December 2026. Update this file when work lands.
This repository is public: never add passwords, keys, server addresses or personal data here.

Read first: `README.md`, `docs/13-development-roadmap.md` (status table), `docs/15-mvp-scope.md`.

## Stack

TypeScript, pnpm workspaces and Turborepo, no Docker.
`apps/web` (Next.js), `apps/api` (Express, Better Auth), `packages/db` (Drizzle, PostgreSQL with row-level security).

## Rules

- Every tenant table has `organization_id`, forced row-level security and a policy. Queries also filter by organization.
- New API routes use `requireRole`, validate input with Zod, and have a cross-organization test.
- Never read, print or commit `.env` files, keys or certificates.
- Never edit a migration that has been applied; add a new one.
- Done means: `pnpm run check` passes, browser tests pass for web or API changes, and docs match.

## Harness

- `pnpm run check`: lint, typecheck, unit and API tests. CI runs lint and the tests on pull requests.
- `.claude/settings.json`: blocks reading secrets and force pushes, asks before push and migrate, and lints each edited file. The rules match command prefixes, so they are a safety net, not a security boundary.
- `packages/db/tests/tenant-guard.test.ts`: fails if a tenant table lacks row-level security.

## Done and merged to `main`

- Frontend with a local demo project (`/p/northstar`, simulated agents)
- Email and password login, invite-only onboarding, invitations, Members page, platform admin
- API: organizations, projects, employees, job descriptions (versions and approval), tasks (board, assignment, comments)
- Web connected to the API: organizations, projects, employees, job descriptions, Kanban

## Not done yet

- **Next: first real agent run.** Start work on a task, the employee follows its approved job description, the answer is saved, the task moves to Needs review, a person accepts or asks for changes. No tools in this version. Keep the model provider replaceable and test with a fake model.
- Provider not decided. Ollama (local or cloud) and Claude were discussed. The first PC (8 GB RAM, integrated graphics) can only run small local models.
- Runs, subtasks and review in the API; approvals, activity, tools and integrations, chat, memory, knowledge
- Email service, email verification, password reset, Google sign-in, 2FA
- Admin phases B to G (`docs/17-admin-controls-and-access.md`)
- Production deployment and billing

Roadmap position: phases 4 (backend) and 5 (frontend) in progress; 6 to 8 and 10 not started.

## Known gaps

- Tasks created from chat or feedback in a real project are not saved.
- No drag reordering within a Kanban column (the API supports it).
- The API allows hiring without an approved job description.
- A hire that fails partway can leave a draft job description or employee behind.
- "Refine selection" in the editor is a demo.

## Working on it

- `pnpm install`, then `pnpm dev:api` and `pnpm dev` in two terminals.
- Checks: `pnpm run check`, then `pnpm run test:e2e`.
- Browser tests need `pnpm --filter @crew/web exec playwright install chromium` once. If port 3000 is busy, set `PORT=3200`.
- After schema changes: `pnpm --filter @crew/db run db:generate`, add a row-level security migration for new tenant tables, then `db:migrate`. `.env` may point at a shared database, so ask before migrating.
- The API must connect as the restricted account (`DATABASE_APP_USER`, see `packages/db/sql/app-role.sql`), never as a superuser.
- Branch from `main` (`feat/...`). Commit, push and merge only when asked. Merge through pull requests after CI passes. GitHub CLI was not installed on the first PC.

## Setting up another PC

1. Install Node.js 22 and pnpm, clone the repository, run `pnpm install`.
2. These are not in Git, so copy them privately: `apps/api/.env` (template: `apps/api/.env.example`) and the database CA certificate named in `DATABASE_SSL_CA`. Update that path.
3. The database stays on its server, so accounts and data do not need copying.
