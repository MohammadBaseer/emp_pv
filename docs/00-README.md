# AI Employee Platform — Product & Engineering Blueprint

**Stack (fixed):** Next.js + React (TypeScript) · Node.js + Express (TypeScript) · PostgreSQL
**Supporting choices:** pgvector · Redis + BullMQ · Socket.IO · Drizzle ORM · Better Auth · MCP · LiveKit (voice, v1.1) · E2B or self-hosted sandboxes (computers, v1.1) · S3 · Sentry/OpenTelemetry/Langfuse

## Documents

| # | File | Deliverable |
|---|---|---|
| 1 | [01-screenshot-analysis.md](01-screenshot-analysis.md) | Complete screenshot analysis report + extracted design language |
| 2 | [02-product-overview.md](02-product-overview.md) | Product overview & business functionality |
| 3 | [03-feature-list-and-functional-requirements.md](03-feature-list-and-functional-requirements.md) | Feature list (observed / implied / recommended) + functional requirements |
| 4 | [04-application-sitemap.md](04-application-sitemap.md) | Sitemap & route table |
| 5 | [05-ui-ux-specification.md](05-ui-ux-specification.md) | Design system + page-by-page UI/UX spec with states |
| 6 | [06-user-journeys-and-workflows.md](06-user-journeys-and-workflows.md) | User journeys & workflow diagrams |
| 7 | [07-technology-stack.md](07-technology-stack.md) | Recommended technology stack & repo layout |
| 8 | [08-system-architecture.md](08-system-architecture.md) | System architecture diagram & flows |
| 9 | [09-database-schema.md](09-database-schema.md) | ER diagram, PostgreSQL DDL, RLS |
| 10 | [10-ai-employee-architecture.md](10-ai-employee-architecture.md) | Agent runtime, tools, memory, RAG, multi-agent, approvals |
| 11 | [11-api-endpoints.md](11-api-endpoints.md) | REST endpoints + realtime events |
| 12 | [12-security-requirements.md](12-security-requirements.md) | Security, scalability, cost controls |
| 13 | [13-development-roadmap.md](13-development-roadmap.md) | 10-phase roadmap |
| 14 | [14-estimates-and-team.md](14-estimates-and-team.md) | Time & team estimates |
| 15 | [15-mvp-scope.md](15-mvp-scope.md) | MVP scope & acceptance scenarios |
| 16 | [16-future-enhancements.md](16-future-enhancements.md) | Future roadmap |
| 17 | [17-admin-controls-and-access.md](17-admin-controls-and-access.md) | Admin controls, user management, onboarding and access rules |

Diagrams are Mermaid; they render on GitHub/GitLab and in VS Code with a Mermaid preview extension.

## Plan and current state

Documents 01–16 are the original blueprint: they describe the intended product, much of which is not built yet. For what exists today, see the status table in [13](13-development-roadmap.md), the "Built so far" notes in [09](09-database-schema.md), [10](10-ai-employee-architecture.md), [11](11-api-endpoints.md) and [12](12-security-requirements.md), and the statuses in [17](17-admin-controls-and-access.md).

## Key findings from the screenshots

1. **The reference is a presentation demo**, not a production system: its own footer says activity is simulated and edits are stored in the browser. It shows the *intended experience*; the back end in this blueprint is designed from scratch.
2. **Product shape:** a project-based **AI team workspace** — manager → engineers/designers → specialist subagents — managed with HR metaphors (job descriptions, hire/fire/rehire, “last worked”), voice calls, per-employee MCP tool access, curated long-term memory, chat history with “fresh start” archive, and a personal Ubuntu computer per employee.
3. **“Atlas” is the project name** in the demo, not the product brand. Use your own brand, avatars and copy.
4. Six nav pages are **never shown** (Dashboard, Kanban, Feedback, Team calendar, Job descriptions, Tools); they are specified here as recommendations, clearly marked.
5. Screenshot 1 is a **different product** by the same author (DATEV agent) and contributes the **activity log + rollback** pattern.

## Legend used in every document
🟢 Observed in screenshots · 🟡 Strongly implied · 🔵 Recommended (not in reference)

## Recommended implementation steps (first 30 days)

1. **Validate** (Phase 1): 8–10 owner interviews; choose 3 launch roles; confirm text-first MVP with voice in v1.1.
2. **Decide**: approve ADRs in [07](07-technology-stack.md) (Drizzle, Better Auth, BullMQ, pgvector, MCP, LiveKit later).
3. **Apply for Google OAuth verification** now if Gmail/Drive are launch integrations (long lead time).
4. **Scaffold** the monorepo (`apps/web`, `apps/api`, `apps/worker`, `packages/db|shared|agent-runtime|integrations|ui`) and CI. No Docker (see [08](08-system-architecture.md) for local services).
5. **Build the spine first**: auth → org/project tenancy with RLS → employees + JD versions → tasks → `task_runs`/`run_steps` → one end-to-end agent run with platform tools only, visible live on the Kanban card. Everything else hangs off this spine.
6. **Design in parallel**: tokens + core components by week 4, then screens just-in-time.
7. **Add MCP** (Slack, Linear, GitHub) and the policy engine/approvals before any write action is enabled.
8. **Stand up evals** (golden tasks per role) before tuning prompts.
