# 13 — Development Roadmap (10 phases)

Assumes the core team in [14-estimates-and-team.md](14-estimates-and-team.md) (≈7 people). Phases **overlap**; weeks are calendar weeks from kickoff. MVP scope is defined in [15-mvp-scope.md](15-mvp-scope.md); voice calls and virtual computers land in **v1.1** after the MVP.

## Current status (5 December 2026)

| Item | State |
|---|---|
| Frontend on a local demo store (`apps/web`) | Merged to `main` ([PR #1](https://github.com/MohammadBaseer/emp_pv/pull/1)) |
| API scaffold (`apps/api`) and database package | Merged to `main` ([PR #2](https://github.com/MohammadBaseer/emp_pv/pull/2)) |
| Database, tenancy and row-level security (`packages/db`) | Merged to `main`; tables are listed in [09](09-database-schema.md). The API connects with the restricted `uswah_app` account, so row-level security applies. All migrations through 0047 are applied to the server |
| Email and password login (Better Auth) | Merged to `main`, including web sign-in and sign-out ([PR #3](https://github.com/MohammadBaseer/emp_pv/pull/3)) |
| Invite-only onboarding: sign-up switch, invitations, Members page, platform admin (create customers) | Merged to `main` ([PR #7](https://github.com/MohammadBaseer/emp_pv/pull/7), [docs/17](17-admin-controls-and-access.md) phase A) |
| Platform admins in the database, admin audit log, first platform dashboard | Merged to `main` ([PR #13](https://github.com/MohammadBaseer/emp_pv/pull/13)) |
| Invitations by email to start a new organization (resend, revoke, statuses) | Merged to `main` |
| Member roles and removal; project rename, archive and restore; organization audit records | Merged to `main` |
| MVP scope, part A (branch `feat/mvp-complete`, not merged): project brief saved on the server, chat archive, streaming chat replies, in-app notifications (the bell), API rate limits, recurring tasks, managers handing subtasks to direct reports with visible hand-over and report-back comments, firing in one step with task reassignment, budget-used-up notice | Built and tested, not merged |
| Still open from MVP part A: Google sign-up through an invitation, rich-text job description editor with AI refine, MCP, Sentry / OpenTelemetry / Langfuse hooks, backups (set up in Coolify), waveform check, chat proposing tasks | Not started |
| Disable accounts and suspend organizations | Merged to `main` |
| Platform dashboard: overview, organization details, projects, invitations, search and pages, settings | Merged to `main` |
| Customer dashboard: organization overview, rename, history | Merged to `main` |
| Production email service, plans, terms | Planned ([docs/17 §8](17-admin-controls-and-access.md)); invitations can already go through Gmail |
| Password reset and email verification | Merged to `main` ([PR #24](https://github.com/MohammadBaseer/emp_pv/pull/24)): needs email to be set up; confirming is offered, not required. Not yet tried with a real email account |
| Required email verification and Sign in with Google | Built, not yet merged (`feat/verify-and-google-sign-in`): an address must be confirmed before signing in when the server can send email (invitations count as confirmed; existing accounts were confirmed by migration 0061); Google sign-in for people who already have an account, using the Google app a super admin enters on the admin page. Not yet tried with real Google |
| Accepting an invitation with Google | Planned |
| Self-service sign-up (phase 2 of [docs/17 §2](17-admin-controls-and-access.md)): anyone creates their own organization and starts a trial | Planned, to be built later. Needs billing, plans and accepted terms first. Until then, joining and making an organization happens only by invitation from a platform admin |
| Request access form and waitlist for people who are not invited | Planned, to be built later |
| Customer lifecycle and billing: deleting an organization (grace period and export), plans, limits, billing (docs/17 phases D to F) | Planned, to be built later. Not built yet |
| 2FA (authenticator app and backup codes, optional per person) | Done (not yet tried with a real app) |
| Organizations, roles and projects API | Merged to `main` ([PR #4](https://github.com/MohammadBaseer/emp_pv/pull/4)) |
| Employees API (create, edit, lifecycle) | Merged to `main` ([PR #5](https://github.com/MohammadBaseer/emp_pv/pull/5)) |
| Job descriptions API (versions and approval) | Merged to `main` ([PR #8](https://github.com/MohammadBaseer/emp_pv/pull/8)); web pages connected on `main` |
| Tasks API (board, assignment, comments) | Merged to `main` ([PR #9](https://github.com/MohammadBaseer/emp_pv/pull/9)); Kanban page connected on `main`; runs, review and subtasks added later (below) |
| Replace the web demo store with the API | Started: organizations, projects (with project switcher, ORG-4), employees, job descriptions and tasks are connected ([PR #6](https://github.com/MohammadBaseer/emp_pv/pull/6)) |
| First real agent run, shown on the Kanban board | Merged to `main` with Google Gemini: one answer per run, human review, no tools |
| Run limits and employee budgets | Merged to `main`; costs are estimates |
| Live view (working indicator, board updates by polling) | Merged to `main`; streaming and Socket.IO not yet |
| Project activity feed (Activity page and dashboard) | Merged to `main` ([PR #26](https://github.com/MohammadBaseer/emp_pv/pull/26)): runs, approvals, tasks, comments and hires. No rollback or organization-wide view |
| Knowledge: project text documents given to runs | Merged to `main` ([PR #27](https://github.com/MohammadBaseer/emp_pv/pull/27)); migrations 0044 and 0045 applied to the server. PDF files load as text in the browser ([PR #37](https://github.com/MohammadBaseer/emp_pv/pull/37)). Web pages are read once into a document ([PR #38](https://github.com/MohammadBaseer/emp_pv/pull/38)). Runs and chat get the best-matching passages when documents are long ([PR #39](https://github.com/MohammadBaseer/emp_pv/pull/39)); search by meaning added in [PR #43](https://github.com/MohammadBaseer/emp_pv/pull/43). A search box on the Knowledge page (words only, [PR #44](https://github.com/MohammadBaseer/emp_pv/pull/44)), tried on the real workspace |
| Private text chat with an employee | Merged to `main` ([PR #28](https://github.com/MohammadBaseer/emp_pv/pull/28)); migrations 0046 and 0047 applied to the server. No tools, streaming, calls or group chat. A message can be turned into a task with a button ([PR #29](https://github.com/MohammadBaseer/emp_pv/pull/29)) |
| Evals for agent runs | `pnpm --filter @uswah/api run eval`: 8 cases through the real app with the real model. [PR #30](https://github.com/MohammadBaseer/emp_pv/pull/30). Run with the real model on 6 December 2026: 7 cases passed; `remember` was not judged because Gemini was busy (503). Cases took 1 to 4 minutes each then. No chat cases |
| Evals in the admin page | `/admin` > Evals with saved results; migrations 0048 and 0049 applied to the server. Tried with the real model: 5 passed, 3 not run (daily quota). [PR #31](https://github.com/MohammadBaseer/emp_pv/pull/31) |
| Kill switch per project | Cancels runs and refuses new runs and chat replies; migration 0050 applied to the server. No organization-wide switch. Merged (PR #33) |
| Autonomy levels | Above "Suggest only", subtasks and memory notes are saved without asking; outside actions always ask. Merged (PR #34) |
| Approval notice by email | To those who may decide, when a run leaves a request waiting; needs email to be set up; delivery with a real account is not confirmed. Merged (PR #35) |
| Approval reminder and expiry | A request nobody decides gets one reminder email after 2 days and expires after 7 (`APPROVAL_REMIND_DAYS`, `APPROVAL_EXPIRE_DAYS`, 0 = off); an expired request changes nothing, the task goes to review and the employee is told. An email also goes to the approvers when a request expires (merged, PR #42). Migration 0052 (applied to the server). Tried on the real workspace. Merged (PR #41) |
| Turn approval emails off | Per person and organization, on the Approvals page; migration 0051 applied to the server. Merged (PR #36) |
| Reliable runs (PostgreSQL queue, retries, cancel) | Merged to `main` ([PR #12](https://github.com/MohammadBaseer/emp_pv/pull/12)); replaces BullMQ for now |
| Approvals and subtasks | Merged to `main`: an employee can ask to add subtasks, and a person approves, edits or rejects. The run does not continue after the decision |
| First outside tool: GitHub issues | Merged to `main`: tool registry; GitHub App created from a button; one connection per project; read or write access per employee; admins and owners approve; direct API, not MCP yet. Tried against real GitHub on 5 December 2026: connection check and creating an approved issue worked. Reading an existing issue, rejecting, no access, another user connecting and a fresh setup are not yet tried |
| Employees read web pages | Merged to `main` ([PR #45](https://github.com/MohammadBaseer/emp_pv/pull/45)): a switch per employee; the employee may read the public pages whose addresses people wrote in the task, comments, notes or documents; nothing else is opened and nothing is changed, so nothing is approved. Migration 0054 applied to the server. Tried with the real model on the real workspace |
| Slack for employees | Merged to `main` ([PR #48](https://github.com/MohammadBaseer/emp_pv/pull/48)): an admin pastes a Slack bot token (stored encrypted), picks channels and gives each employee read or draft access; a drafted message is posted only after an admin or owner approves it. Migration 0055 (applied to the server on 6 December 2026). Tried on the real workspace on 6 December 2026: the card, and Slack's refusal of a fake token; not tried with a real token, so reading and posting are only tested with a pretend Slack |
| Linear for employees | Merged to `main` ([PR #50](https://github.com/MohammadBaseer/emp_pv/pull/50)): an admin pastes a Linear personal API key (stored encrypted), picks teams and gives each employee read or draft access; a drafted issue is created only after an admin or owner approves it. Migration 0056 (applied to the server). Not yet tried with real Linear |
| Notion for employees | Merged to `main` ([PR #51](https://github.com/MohammadBaseer/emp_pv/pull/51)): an admin pastes a Notion integration token (stored encrypted) or signs in with a window, picks pages and databases and gives each employee read or draft access; a drafted page is created only after an admin or owner approves it. Migration 0057 applied to the server on 6 December 2026. Not yet tried with real Notion |
| Gmail for employees | Merged to `main` ([PR #52](https://github.com/MohammadBaseer/emp_pv/pull/52), reworked in [PR #53](https://github.com/MohammadBaseer/emp_pv/pull/53)): one Gmail account per employee; an admin signs in with Google for each; the employee reads a limited set of emails and may draft an email that is sent only after an admin or owner approves it. Migrations 0058 and 0059 applied to the server. Not yet tried with real Google; Google keeps the read scope restricted (testing mode lists test users; a public product needs verification) |
| Sign-in apps and window sign-in | Merged to `main` ([PR #53](https://github.com/MohammadBaseer/emp_pv/pull/53)): Slack, Linear and Notion can be connected with a sign-in window (pasting a token still works); a super admin enters the server's apps with Google, Slack, Linear and Notion on the admin page (stored encrypted; nothing in environment variables). Not yet tried with real apps |
| Google Calendar and Drive for employees | Built, not yet merged (`feat/calendar-tool`): one Google account per employee and service. Calendar: the employee reads the next 14 days and, if allowed, drafts one event that is created only after an admin or owner approves it (nobody is invited). Drive: read only, one folder an admin chose. Migration 0060. Not yet tried with real Google; Drive reading is a restricted permission at Google |
| Deployment (Coolify) | The API and the web app run on the owner's Coolify server from `main` behind https addresses under the owner's domain; secrets are set in Coolify only. The API has a health check on `/api/v1/health`. After a merge to `main`, the CI workflow deploys both apps once its tests pass, and the API applies new migrations after each deploy (see CLAUDE.md, Deployment); Coolify has its own https address |
| User manual | Merged to `main` ([PR #46](https://github.com/MohammadBaseer/emp_pv/pull/46)): `uswah-docs` holds the manual in English and Dari (13 sections, 107 pictures from a made-up workspace, search, dark mode). `pnpm run docs:check` and a CI job keep both languages, the pictures and the built site in step with the app. The Dari text has not yet been read by a Dari speaker |
| Continue after approval | Merged to `main` ([PR #20](https://github.com/MohammadBaseer/emp_pv/pull/20)): opt-in when approving; later runs are told what was decided. Tried with the real model and GitHub on 5 December 2026 |
| Kanban progress view | Merged to `main` ([PR #21](https://github.com/MohammadBaseer/emp_pv/pull/21)): stage timeline, overall progress, highlighted active column, subtask and running bars, completion feedback |
| Employee memory | Merged to `main` ([PR #22](https://github.com/MohammadBaseer/emp_pv/pull/22)): people add, edit, pin and delete notes; every run of the employee gets them; when they are many (over 4,000 characters), pinned notes and those matching the task are given (by words, and by meaning too, [PR #43](https://github.com/MohammadBaseer/emp_pv/pull/43): migration 0053 applied, tried on the real workspace with documents, notes and chat; word search merged in PR #40). Migrations 0042 and 0043 are applied to the server |
| Suggested memories | Merged to `main` ([PR #23](https://github.com/MohammadBaseer/emp_pv/pull/23)): an employee asks to remember a note and a person approves or edits it. Tried with the real model on 5 December 2026 |
| GitHub code and pull requests | Merged to `main` ([PR #19](https://github.com/MohammadBaseer/emp_pv/pull/19)): code access level, reading files on the selected branch, pull requests after approval, with a line by line comparison and a list of the files read. On real GitHub (5 December 2026) a pull request was opened; reading real file content and the comparison are not yet tried there. Not built: reviewing pull requests, reading CI results, webhooks, approval expiry and notices |

Tooling decisions: TypeScript everywhere; pnpm workspaces + Turborepo; no Docker. API tests use Vitest and Supertest; the web unit tests still use `node:test` via tsx; end-to-end tests use Playwright.

The phase timeline below is the original estimate and has not been re-planned.

```mermaid
gantt
  title Roadmap (illustrative kickoff Mon 4 Jan 2027 = W0)
  dateFormat  YYYY-MM-DD
  axisFormat  %d %b
  section Product
  P1 Discovery & analysis            :p1, 2027-01-04, 14d
  P2 Requirements & sitemap          :p2, 2027-01-11, 14d
  P3 UI/UX & design system           :p3, 2027-01-18, 42d
  section Build (MVP)
  P4 DB & backend foundation         :p4, 2027-01-25, 49d
  P5 Frontend                        :p5, 2027-02-08, 84d
  P6 AI employee engine              :p6, 2027-02-15, 77d
  P7 Tasks & workflow automation     :p7, 2027-03-08, 63d
  P8 Integrations (MCP)              :p8, 2027-03-08, 70d
  section Ship
  P9 Testing, security, optimisation :p9, 2027-04-12, 56d
  P10 Production deployment & beta   :p10, 2027-05-17, 35d
  section v1.1
  Voice calls & virtual computers    :v11, 2027-06-07, 70d
```

---

## Phase 1 — Product discovery & screenshot analysis (W0–W2)
- **Tasks:** Review reference (this blueprint); watch the source masterclass end-to-end to capture behaviours not in screenshots; 8–10 interviews with target SMB owners/ops leads; competitor teardown (agent platforms, AI “employee” products); define ICP and 3 launch role templates; pricing hypotheses; legal check (brand/assets originality, GDPR/AVV for EU).
- **Features:** none (research).
- **Dependencies:** none.
- **Deliverables:** Discovery report, personas, ICP, top 10 jobs-to-be-done, success metrics (activation = first task Done within 24 h).
- **Timeline:** 2 weeks.
- **Challenges:** reference is a simulated demo — validate that users actually want voice-first management vs text; avoid over-scoping.

## Phase 2 — Product requirements & application sitemap (W1–W3)
- **Tasks:** Finalise PRD from [03](03-feature-list-and-functional-requirements.md) with Must/Should/Could; sitemap & routes ([04](04-application-sitemap.md)); acceptance criteria per requirement; analytics event plan; ADRs for stack choices; define approval matrix & autonomy defaults; role-template content (JDs for Manager, Fullstack Engineer, Support Agent, etc.).
- **Dependencies:** Phase 1.
- **Deliverables:** PRD v1, sitemap, ADRs, backlog in Linear/Jira with epics per module.
- **Timeline:** 2 weeks (overlapping).
- **Challenges:** precise semantics of pause/fire/archive/memory; deciding which actions are reversible.

## Phase 3 — UI/UX design & design system (W2–W8)
- **Tasks:** Tokens & components ([05 Part A](05-ui-ux-specification.md)); hi-fi screens for Your team, Employees, Profile (5 tabs), Hire wizard, Kanban + task drawer + run timeline, Approvals, Tools, Dashboard, Chat panel; empty/loading/error states; responsive rules; prototype & 5 usability tests; accessibility review (WCAG 2.2 AA).
- **Dependencies:** Phase 2 (sitemap); continues just-in-time for later screens (Workflows, Calendar, Voice, Computer).
- **Deliverables:** Figma library, page designs, interaction specs, Storybook components (with frontend).
- **Timeline:** 6 weeks (design system done by W4 so frontend can start W5).
- **Challenges:** making agent activity (run timelines, waveforms) understandable without overwhelming users; original visual identity (no reuse of reference assets).

## Phase 4 — Database & backend architecture (W3–W10)
- **Tasks:** Monorepo scaffold; dev environment without Docker; Drizzle schema & migrations ([09](09-database-schema.md)); RLS policies + tenant transaction wrapper; Better Auth (email, Google, sessions, orgs); RBAC module; Express app structure (routers, Zod validation, error handler, request IDs, pino); OpenAPI generation; Socket.IO gateway with Redis adapter; BullMQ setup + queue dashboard (Bull Board, admin-only); S3 presigned uploads; email service; seed data; CI pipeline (lint, typecheck, test, migrations check).
- **Features:** Orgs, members, invitations, projects, sprints, employees CRUD, JDs with versions/approval, memories CRUD, tasks CRUD, notifications, audit log writes.
- **Dependencies:** Phase 2 ADRs.
- **Deliverables:** Running API with auth, tenancy, core CRUD, realtime events, CI; API docs.
- **Timeline:** 7 weeks.
- **Challenges:** RLS + connection pooling (`SET LOCAL` inside transactions only); cross-tenant test harness; keeping Next.js and Express auth in sync.

## Phase 5 — Frontend development (W5–W17)
- **Tasks:** Next.js app shell (sidebar, project switcher, account menu); auth & onboarding; typed API client + TanStack Query; Socket.IO hooks; pages: Dashboard, Your team (org chart), AI employees, Profile tabs (memory, JD editor with Tiptap + AI refine, tools, chat history), Hire wizard, Kanban (dnd-kit) + task drawer + run timeline, Chat panel (text, streaming), Approvals inbox, Activity, Tools/integrations, Knowledge, Settings (members, usage, budgets, audit); Storybook; Playwright E2E for core flows.
- **Dependencies:** Phase 3 designs (per screen), Phase 4 endpoints (mock with MSW until ready).
- **Deliverables:** Production-quality MVP UI.
- **Timeline:** 12 weeks.
- **Challenges:** realtime consistency (optimistic updates vs socket events), org chart layout for large teams, streaming UX, accessible drag & drop.

## Phase 6 — AI employee engine (W6–W17)
- **Tasks:** `agent-runtime` package ([10](10-ai-employee-architecture.md)): LLM gateway (2 providers, retries, fallbacks, cost calc), prompt compiler (8 layers), platform tools, policy engine & approval matrix, durable loop with checkpoints, delegation (manager → reports/subagents), memory extraction & retrieval (pgvector), knowledge ingestion pipeline & hybrid search, chat interactive mode with streaming, run timeline events, self-verification step, eval harness + golden tasks per role, Langfuse tracing.
- **Dependencies:** Phase 4 (schema, queues); Phase 8 for MCP tools (develop against platform tools + a mock MCP server first).
- **Deliverables:** Employees that can plan, use tools, ask for approval, delegate, remember, and report; eval dashboard.
- **Timeline:** 11 weeks (most critical-path phase).
- **Challenges:** reliability of multi-step tool use, resumability after approvals, context-window management, cost per task, preventing delegation loops, prompt injection via tool data.

## Phase 7 — Task management & workflow automation (W9–W18)
- **Tasks:** Task → run orchestration (assignment triggers, retries, review flow, subtasks progress); approvals inbox and decisions resuming runs; activity feed; rollback framework (compensation registry, reverse execution, partial results) for supported tools; kill switch; recurring tasks (MVP) via BullMQ repeatable jobs; full workflow engine (triggers, steps, conditions, error policies, versions, run history) for v1.0; calendar aggregation; feedback inbox → tasks.
- **Dependencies:** Phase 6 runtime; Phase 4 queues.
- **Deliverables:** Kanban fully agent-aware; approvals; recurring tasks; workflows (v1.0).
- **Timeline:** 9 weeks.
- **Challenges:** exactly-once semantics for side effects (idempotency keys), workflow versioning with in-flight runs, timezone-correct schedules.

## Phase 8 — Third-party integrations (W9–W19)
- **Tasks:** MCP client manager (streamable HTTP; session pooling; tool discovery; schema normalisation); OAuth framework + encrypted token store + refresh; connection health checks; per-employee grants with scopes & resource filters; launch integrations: Slack, GitHub, Gmail, Google Calendar, Google Drive, Notion, Linear (MVP: Slack, GitHub, Gmail, Notion, Linear); then Sentry, Figma, Vercel; custom MCP server support; inbound webhooks → integration events; Slack approvals (interactive messages); compensations for common write tools (delete message, close PR, archive Notion page…).
- **Dependencies:** Phase 4 (credentials, webhooks), Phase 6 (tool registry/policy).
- **Deliverables:** 5 integrations at MVP, 10 at v1.0, custom MCP.
- **Timeline:** 10 weeks (parallel with 6/7).
- **Challenges:** OAuth app reviews (Google restricted scopes need verification — start early!), quality/variance of third-party MCP servers, rate limits, mapping tools to read/write/destructive effects.

## Phase 9 — Testing, security & optimisation (W14–W22, continuous from W4)
- **Tasks:** Unit (Vitest), integration (Supertest + a dedicated test database), E2E (Playwright), cross-tenant isolation suite, permission matrix tests, agent eval suites (success rate gates), load tests (k6: API, sockets, queue throughput), chaos tests (kill workers mid-run → resume), security review against [12](12-security-requirements.md) + external pentest, prompt-injection red-teaming, accessibility audit, performance budgets (LCP < 2.5 s), cost optimisation (caching, routing).
- **Dependencies:** features from 4–8.
- **Deliverables:** Test reports, pentest report & fixes, SLO dashboards, runbooks.
- **Timeline:** 8 weeks of focus (with continuous testing earlier).
- **Challenges:** non-deterministic LLM tests (use evals with thresholds, recorded tool fixtures), sandboxed test accounts for integrations.

## Phase 10 — Production deployment (W19–W24)
- **Tasks:** Terraform for prod (VPC, ECS/Fargate or k8s, RDS Postgres + pgvector, ElastiCache Redis, S3, KMS, Secrets Manager); Vercel/containers for web; CI/CD with staged rollouts and DB migration gates; backups & PITR, restore drill; monitoring/alerting; status page; billing (Stripe) & plan limits; legal (ToS, privacy, DPA, sub-processors); onboarding emails; private beta with 10–20 design partners → feedback loop → public launch decision.
- **Dependencies:** Phase 9 sign-off.
- **Deliverables:** Production environment, beta cohort live, launch checklist complete.
- **Timeline:** 5 weeks (private beta from ~W22).
- **Challenges:** cost visibility from day one, support load, incident response readiness.

## v1.1 — Voice & computers (W22–W32)
- LiveKit integration, voice agent workers, STT/TTS selection & latency tuning, multi-party calls with `add_participant`, call summaries, ticket button; sandbox provider integration (E2B or self-hosted), Computer tab with live view, Relay mode, take-over, recordings, egress controls; computer-use evals.
- **Challenges:** voice latency < 1 s, turn-taking among multiple agents, sandbox cost & start time, computer-use reliability.
