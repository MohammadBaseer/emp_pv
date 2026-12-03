# Crew — AI Employee Platform

A SaaS platform where you create, configure, manage, talk to and delegate real work to a team of AI employees.

| Path | What it is |
|---|---|
| [`docs/`](docs/00-README.md) | Product & engineering blueprint: screenshot analysis, features, sitemap, UI/UX spec, architecture, database schema, AI employee architecture, API plan, security, roadmap, MVP scope |
| [`apps/web`](apps/web/README.md) | Frontend — Next.js (App Router) + React + TypeScript |
| `apps/api` | *Planned* — Node.js + Express + TypeScript REST/Socket.IO API on PostgreSQL ([docs/08](docs/08-system-architecture.md), [docs/11](docs/11-api-endpoints.md)) |

## Quick start

```bash
cd apps/web
npm install
npm run dev          # http://localhost:3000 → redirects to /p/northstar/team
```

Tests:

```bash
npm run typecheck
npm run test:unit    # store, agent simulation, markdown, formatting (node:test via tsx)
npx playwright install chromium
npm run test:e2e     # builds, starts Next.js, runs the Playwright suite
```

The frontend currently runs on a **local demo store** (seeded data, simulated agent runs, saved in `localStorage`). Every mutation goes through one actions module (`apps/web/src/lib/store/actions.ts`) whose operations mirror the planned API endpoints, so it can be swapped for the Express API without changing the UI.
