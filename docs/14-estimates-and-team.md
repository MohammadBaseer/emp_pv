# 14 — Estimated Development Time & Team Requirements

Estimates are planning-grade (±25 %) for a team experienced with TypeScript, Postgres and LLM tool calling. They assume reuse of shadcn/ui, Better Auth, BullMQ, MCP SDK and a managed sandbox/voice provider.

## 1. Recommended core team

| Role | FTE | Responsibilities |
|---|---|---|
| Product manager / product owner | 1 | PRD, priorities, design-partner program, acceptance |
| Product designer (UI/UX) | 1 | Design system, screens, prototypes, usability tests |
| Senior full-stack engineer (tech lead) | 1 | Architecture, API, tenancy, code quality |
| Full-stack engineers | 2 | Frontend pages, API modules, integrations |
| AI engineer | 1 (→2 for v1.1) | Agent runtime, memory/RAG, evals, voice agent |
| DevOps / platform engineer | 0.5 → 1 | Infra, CI/CD, observability, sandboxes, security hardening |
| QA engineer | 0.5 → 1 (from W10) | Test plans, E2E, evals operations |
| Security (external) | pentest engagement | Pentest before beta |

**Team size:** ~7–8 FTE. A smaller team (3 engineers + designer) can deliver the same MVP in roughly 1.7× the time.

## 2. Effort by module (person-weeks)

| Module | MVP | v1.0 | v1.1 |
|---|---|---|---|
| Foundation (monorepo, CI, auth, tenancy/RLS, RBAC, audit) | 8 | 2 | — |
| Org/projects/members/settings/billing | 4 | 3 | — |
| AI employees (CRUD, hire wizard, lifecycle, org chart) | 6 | 2 | — |
| Job descriptions (editor, versions, approvals, AI refine) | 3 | 1 | — |
| Agent runtime (loop, policy, LLM gateway, delegation) | 10 | 4 | — |
| Memory & knowledge (extraction, pgvector, ingestion, RAG) | 5 | 3 | — |
| Chat (streaming, history, archive, tickets) | 4 | 1 | — |
| Tasks/Kanban/runs/approvals/activity | 8 | 2 | — |
| Rollback/compensation framework | — | 3 | — |
| Workflows & schedules | 2 (recurring tasks) | 6 | — |
| Integrations (MCP manager, OAuth, 5 → 10 apps, custom MCP) | 8 | 6 | — |
| Dashboard, calendar, feedback, notifications | 4 | 4 | — |
| Usage, budgets, cost tracking | 3 | 1 | — |
| Voice calls (LiveKit, STT/TTS, multi-agent calls) | — | — | 10 |
| Virtual computers (sandbox, live view, Relay, take-over) | — | — | 9 |
| Design (system + screens) | 8 | 4 | 3 |
| QA, evals, security hardening, pentest fixes | 8 | 5 | 3 |
| Infra & deployment | 5 | 2 | 2 |
| **Total** | **≈ 86 pw** | **≈ 49 pw** | **≈ 27 pw** |

## 3. Calendar estimate (team of ~7–8)

| Milestone | Week | What exists |
|---|---|---|
| Design system + foundation ready | W5 | Auth, tenancy, CRUD skeleton, tokens/components |
| Internal alpha | W14 | Hire → chat → task → run with platform tools; Kanban; approvals |
| **MVP feature-complete** | **W17** | Scope of [15](15-mvp-scope.md) |
| Private beta (design partners) | W22–W24 | Hardened, monitored, billing in test mode |
| v1.0 (workflows, rollback, 10 integrations, calendar, feedback) | ~W28 | |
| v1.1 (voice calls, virtual computers) | ~W32 | |
| Public launch | ~W32–W36 | Depends on beta metrics |

**≈ 4 months to MVP, ~6 months to v1.0, ~8 months to v1.1 / public launch.**

## 4. Running-cost assumptions to validate early (🔵)

| Item | Driver |
|---|---|
| LLM tokens | Runs per day × steps per run × context size — biggest variable; budget per employee |
| Embeddings | Knowledge volume (one-time + re-sync) |
| Voice | STT + TTS + LLM per call minute; LiveKit minutes |
| Sandboxes | Computer hours (auto-stop matters) |
| Infra | Postgres, Redis, containers, observability (Sentry/Datadog/Langfuse) |

Build the usage-record pipeline in the MVP so pricing can be set from real data before public launch.

## 5. Key risks to schedule

| Risk | Impact | Mitigation |
|---|---|---|
| Google OAuth verification for Gmail/Drive restricted scopes | Weeks–months | Apply in Phase 2; start with Slack/GitHub/Notion/Linear |
| Agent reliability below user expectations | Churn | Narrow launch roles, strong evals, approvals by default |
| Third-party MCP server quality | Integration bugs | Pin versions, contract tests, own thin MCP servers for key apps |
| Scope creep from the reference’s breadth | Delay | Hold the MVP line; voice/computer in v1.1 |
