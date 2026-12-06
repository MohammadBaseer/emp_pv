---
title: For developers
---

## Stack

TypeScript, pnpm workspaces and Turborepo, no Docker: `apps/web` (Next.js), `apps/api` (Express, Better Auth), `packages/db` (Drizzle, PostgreSQL with forced row-level security).

## Rules

- Every tenant table has `organization_id`, forced row-level security and a policy; queries also filter by organization.
- New API routes use `requireRole`, validate with Zod and have a cross-organization test.
- Never edit an applied migration; add a new one.
- The API connects as the restricted account, never a superuser.

## Commands

```
pnpm install
pnpm dev:api      # API
pnpm dev          # web
pnpm run check    # lint, typecheck, unit and API tests
pnpm run test:e2e # browser tests
```

## Tools

Each tool is one module implementing `AgentTool`, registered once in `app.ts`. Runs, the worker and approvals know only that interface. A tool may have lookups (read-only, up to 6 rounds) and may have no `edit` (read-only tools).

## Configuration names

The server reads `GEMINI_API_KEY`, `DAILY_RUN_LIMIT`, `EMAIL_USER`, `EMAIL_PASS`, `WEB_ORIGIN`, `APPROVAL_REMIND_DAYS`, `APPROVAL_EXPIRE_DAYS`, `EMBEDDINGS`, `GEMINI_EMBEDDING_MODEL`, `PLATFORM_ADMIN_EMAILS`. Values are never written in documents.

## Updating this manual

See the README of this documentation project.
