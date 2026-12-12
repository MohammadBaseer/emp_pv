# 18 — What is done and what remains (checked 11 December 2026)

This list was made by reading every document in `docs/` and checking each item against the code. It is the working checklist: update it in the same pull request that finishes an item.

Marks: ✅ done · 🟡 partly done · ❌ not done · ⏸ the owner decided to build it later.
Priority follows the plan (`docs/13`, `15`, `16`, `17`): **P1** before the first customers (phases 9 and 10 and what is left of the MVP), **P2** version 1.0, **P3** version 1.1, **P4** version 1.2 and later.

## Version 1.0, in progress (started 11 December 2026)

Built one at a time, in this order. Each is updated here when it is done.

| # | Item | State |
|---|---|---|
| 1 | Team calendar and feedback inbox saved on the server | ✅ 11 December 2026 |
| 2 | Sprints, labels and attachments on tasks | ✅ 11 December 2026 |
| 3 | Daily and weekly reports | ✅ 12 December 2026 (counted from the data, no model; email and Slack delivery not built) |
| 4 | Shared team memory, and learning from corrections | ✅ 12 December 2026 (not tried with the real model) |
| 5 | Replying to email and comments, GitLab merge requests | ❌ |
| 6 | Undoing what an employee did | ❌ |
| 7 | Workflow builder | ❌ |

## 1. Security requirements (`docs/12`, SEC-1 to SEC-50)

| ID | Requirement | State | Priority | What is missing |
|---|---|---|---|---|
| SEC-1 | Passwords | 🟡 | P1 | Minimum 12 and a safe hash are in place. No breached-password check. |
| SEC-2 | Sessions | 🟡 | P2 | Cookie sessions work. No idle timeout per organization. |
| SEC-3 | CSRF | ✅ | | Origin check and same-site cookies. |
| SEC-4 | 2FA | 🟡 | P2 | Optional per person. An organization cannot require it. |
| SEC-5 | Brute-force limits | 🟡 | P2 | Rate limits exist. No lockout email. |
| SEC-6 | SSO / SCIM | ❌ | P4 | |
| SEC-7 | API keys | ❌ | P4 | |
| SEC-8 | One permission check | ✅ | | `requireRole` on every route, checked by a test. |
| SEC-9 | Project-level access (teams) | ❌ | P2 | |
| SEC-10 | Four-eyes approvals | ❌ | P4 | |
| SEC-11 to 13 | Tenant isolation | ✅ | | Row-level security, cross-organization tests. |
| SEC-14 | Object storage per organization | ❌ | P2 | No file storage yet (only text documents). |
| SEC-16 | Input validation | ✅ | | Zod everywhere, unknown fields refused. |
| SEC-17 | Security headers and CSP | ✅ | | 11 December 2026: framing, type guessing, base address, forms and plugins are blocked, HSTS is sent, and pages run only scripts with the request's nonce. Styles are not restricted. |
| SEC-18 | Webhook signatures | 🟡 | P2 | Only for the GitHub setup. No webhooks received. |
| SEC-19 | SSRF protection | ✅ | | Web pages and tool hosts are fixed or checked. |
| SEC-20 | Dependency and code scanning | ✅ | | Dependabot, `audit` in CI, and CodeQL (added 11 December 2026; first results appear after it runs on GitHub). |
| SEC-21 | TLS and HSTS | 🟡 | **P1** | The site uses https and sends HSTS. The Coolify panel is still on http. |
| SEC-22 | Encryption at rest | 🟡 | P1 | Depends on the database host: confirm and write it down. |
| SEC-23 | Secret storage | 🟡 | P2 | Encrypted with a server key. No per-organization keys or rotation. |
| SEC-24 | Secrets outside the repository | ✅ | | Coolify and GitHub secrets, checked in CI. |
| SEC-25 to 28 | Employee permissions | ✅ | | Grants, approvals, no self-granting. A fired employee's drafts cannot be approved. |
| SEC-29 | Prompt-injection controls | ✅ | | Outside text is labelled and never obeyed. An email approval warns about addresses the organization never wrote to (11 December 2026). |
| SEC-30 | Sandbox computers | ❌ | P3 | Needs virtual computers. |
| SEC-31 | Kill switch | ✅ | | |
| SEC-32 to 33 | Audit log, run steps | ✅ | | Organization events are logged. Each run records what was read, looked up, requested and checked (11 December 2026). |
| SEC-34 | Export, retention, SIEM | ❌ | P2 | |
| SEC-35 to 37 | Privacy: redaction, retention, data requests, GDPR papers | ❌ | **P1** | Needed before real customers in Europe. |
| SEC-39 | Rate limits | 🟡 | P2 | Per IP and per organization (daily runs). Not per minute per organization. |
| SEC-40 | Outbound rate limits per integration | ❌ | P2 | |
| SEC-41 | Upload scanning | ❌ | P2 | Only relevant once files can be uploaded. |
| SEC-42 | Usage records with cost | ✅ | | Prices are in code, not versioned in the database. |
| SEC-43 | Budgets | 🟡 | P2 | Per employee. Not per project or organization. |
| SEC-44 | Per-run limits | 🟡 | P2 | Lookup rounds and tokens are capped. No wall-clock or tool-call cap. |
| SEC-45 | Cost optimisation | 🟡 | P2 | Embedding cache only. No model routing. |
| SEC-46 | Usage dashboard and spend alerts | 🟡 | P2 | |
| SEC-47 | Error monitoring (Sentry) | 🟡 | P1 | Built 11 December 2026. Left: the owner enters the DSN on the admin page and sends a test error. No release tags or source maps. |
| SEC-48 | Tracing (OpenTelemetry) | ❌ | P2 | |
| SEC-49 | Dashboards and alerts | 🟡 | P1 | Sentry emails about new errors once set up. No dashboards for queue age or run failures. |
| SEC-50 | Runbooks | ✅ | | `docs/runbooks/` (11 December 2026). No restore runbook until backups exist. |

## 2. What is left of the MVP and phases 9 and 10 (`docs/13`, `15`)

| Item | State | Priority |
|---|---|---|
| Security headers (SEC-17) | ✅ | |
| Error monitoring and alerts (SEC-47, 49) | 🟡 | P1: the owner enters the Sentry DSN |
| Database backups and a restore test | ⏸ | after the project is complete (owner, 11 December 2026) |
| HTTPS for the Coolify panel | ❌ | **P1** (the owner sets it up) |
| Real-account tests of Slack, Linear, Notion, GitHub, Calendar, GitLab, Facebook, Instagram | ❌ | **P1** (Sheets ✅, Gmail and Drive partly) |
| Evals run on every change, with a pass rate | 🟡 | P1 (8 cases, run by hand) |
| Load test and "kill the worker mid-run" test | ✅ | `tests/worker-crash.test.ts`; `scripts/load-test.mjs`, run on a local server only (11 December 2026: 1,350 requests a second, none failed) |
| Outside security test | 🟡 | P1: the brief is ready (`docs/security-test-brief.md`); a person or company still has to do it |
| Google verification for Gmail and Drive | ❌ | P1 (weeks; the owner applies) |
| Meta app review for Facebook and Instagram | ❌ | P1 (weeks; the owner applies) |
| Terms, privacy policy, data processing agreement | 🟡 | P1: drafts in `docs/legal/`; a lawyer has to review them and the blanks need filling |
| Rich-text job description editor with "AI refine" | ✅ | 11 December 2026; not yet tried with the real model |
| Accepting an invitation with Google | ❌ | P2 |
| Platform admin turning off someone's 2FA | ❌ | P2 |
| Onboarding page (`/onboarding`) | ❌ | P2 |
| Private beta with 10 to 20 customers | ❌ | P1 (last) |
| Billing, plans, limits, trials (docs/17 phases D to F) | ⏸ | the owner builds these last |
| Open sign-up and request-access form | ⏸ | the owner builds these last |
| Deleting an organization with a grace period and export | ⏸ | the owner builds this last |
| Support access, global AI policy (docs/17 phase G) | ❌ | P2 |

## 3. Product features (`docs/03`)

| Area | Done | Not done |
|---|---|---|
| Accounts | ORG-1 to 6 ✅ (sprints: name and dates; no sprint goal or burndown) | ORG-7 SSO ❌ P4 |
| Employees | EMP-1 to 6, 8, 9, 10, 11 ✅ · EMP-7 rehire ✅ | EMP-12 duplicate or export a role ❌ P2 |
| Tools | TOOL-1, 3, 5, 6 ✅ · TOOL-4 🟡 (off, read or write; no per-action choice) | TOOL-2 custom MCP ❌ P2 |
| Tasks | TASK-1 (labels, sprint, files) and TASK-2 to 8 ✅ (no "Blocked" state) | "retry with instructions" ❌ P2 |
| Chat | COM-1 (no attachments), COM-5 to 8 ✅ | COM-2 voice ❌ P3 · COM-3 add a person to a call ❌ P3 · COM-4 screen share ❌ P3 |
| Memory | MEM-1, 2, 4 (uploads and web pages) ✅ | MEM-3 shared team memory ✅ · MEM-4 Notion and Drive sync ❌ P2 · MEM-5 citations 🟡 P2 |
| Approvals | APR-1 (no risk level), APR-2, APR-3 (in app and email) ✅ · ACT-1 ✅ · ACT-3 ✅ | ACT-2 rollback ❌ P2 · approvals from Slack ❌ P2 |
| Computers | | CPU-1 to 5 ❌ P3 |
| Automation | WF-2 recurring tasks ✅ | WF-1 workflow builder, WF-3 run history, WF-4 error policies, WF-5 versions ❌ P2 |
| Calendar, feedback | CAL-1 team calendar ✅ (events, due dates, coming recurring tasks) · FB-1 feedback inbox ✅ (added by hand) | Coming recurring tasks sent to Google Calendar (the rest of the calendar, including Google sync and the events AI employees add, is ✅ 12 December 2026), feedback arriving by itself from a form or email, triage by an employee ❌ P2 |
| Dashboard, notifications | DASH-1 ✅ · NOT-1 in app and approval email ✅ | notifications by Slack, per-channel settings ❌ P2 |

## 4. Pages that the sitemap lists (`docs/04`) and do not exist

- `/onboarding` (P2), `/workflows` with editor and run detail (P2), `/settings/*` for billing, security and API keys, notifications and AI policies (P2, billing ⏸).
- Employee profile tabs: Performance, Settings, Tasks, Computer (P2, Computer P3).

## 5. Tables planned in `docs/09` that were never built

Teams and project access, API keys, knowledge sources and document chunks (documents are kept as plain text), a step-by-step log of runs, workflows (four tables), computers and sessions, collaboration edges, per-organization budgets, notification preferences. Each is needed only for the feature next to it.

## 6. The AI employee itself (14 systems)

The design in `docs/10` describes a loop of plan, act, check and report that the code does not have. Today one run reads its context, may read in up to six rounds, and answers once or drafts one action for approval.

| System | State | Missing, in priority order |
|---|---|---|
| 1 Intelligence | 🟡 | A backup model, model choice by difficulty, shortening long conversations (P2) |
| 2 Memory | 🟡 | Automatic note writing and merging of duplicates, ranking by recency (P2); shared team memory and lessons from corrections ✅ |
| 3 Planning | 🟡 | A stored plan for each run (P1, with the loop below) |
| 4 Skills | 🟡 | A library of reusable playbooks (P2; v2 in `docs/16`) |
| 5 Tools | ✅ | Depth: email replies, GitLab merge requests, replying to comments, custom MCP (P2) |
| 6 Communication | 🟡 | Questions to a person during a task ✅ (11 December 2026). Messages to a colleague through the task, escalation (P2) |
| 7 Workflows | 🟡 | Triggers, dependencies, picking tasks from the backlog (P2) |
| 8 Learning | ❌ | Learning from edits and "request changes", suggested job description changes (P2; v2 in `docs/16`) |
| 9 Self-review | ✅ | Each answer is checked against the job description and may be rewritten once (11 December 2026); not yet tried with the real model |
| 10 Autonomy | 🟡 | Starting work by itself, working hours (P2) |
| 11 Reporting | 🟡 | Daily and weekly reports with a row for each employee ✅ (12 December 2026). Left: cost per task, sending them by email or Slack, an AI-written summary (P2) |
| 12 Governance | ✅ | A risk level on requests, outbound data checks, rollback (P1 and P2) |
| 13 Perception | 🟡 | Attachments and images, incoming events, awareness of teammates' work (P2) |
| 14 Proactive lifecycle | 🟡 | Scheduled follow-ups, reflection after a task, monitoring (P2) |

## 7. Integrations (`docs/13` phase 8 and `docs/architecture/integration-hub.md`)

- ✅ Gmail, Calendar, Drive, Sheets, GitHub, GitLab, Slack, Linear, Notion, Facebook Pages, Instagram.
- ❌ Sentry, Figma, Vercel, custom MCP servers (P2).
- ❌ Monitoring: new email, new commit, failed build (needs a separate decision, P2).
- ❌ Gmail replies, forwarding, labels, attachments; calendar invitations and free-time search; GitLab merge requests and pipelines; replying to Facebook and Instagram comments; scheduling posts (P2).
- ✅ The old tables from before the hub, with their copies of tokens, are removed by migration 0075 (11 December 2026).

## 8. Later versions (`docs/16`)

- **v1.0 (P2):** workflow builder, rollback, team calendar with Google sync, feedback inbox, more integrations, rehire and duplicate, performance tab, sprints, Slack approvals, model routing.
- **v1.1 (P3):** voice calls, virtual computers, a light browser mode.
- **v1.2 (P4):** SSO, audit export, EU data residency, bring-your-own model keys, approval policies, four-eyes, analytics.
- **v2 (P4):** self-improving roles, playbooks, human and AI mixed teams, Slack, Teams, email and WhatsApp channels, phone numbers, mobile app, desktop agent.
- **v3 (P4):** public API and SDK, partner marketplace, vertical packs, private deployments, outcome-based pricing.

## 9. Documentation that is out of date

- `docs/status.md` says phases 6 to 8 are not started; they are done in practice (without MCP, BullMQ or Socket.IO, see `docs/decisions/`).
- `docs/10` "Built so far" describes an early version.
- `docs/07` lists tools that were replaced by decisions 0001 to 0005.
- The user manual (`uswah-docs`) is paused until the owner says the project is complete.
