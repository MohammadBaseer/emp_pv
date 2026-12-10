# Integration Tools: one hub for every tool (plan)

Status: accepted, being built (10 December 2026). Gmail, Calendar, Drive, Sheets, GitHub, GitLab, Slack, Linear, Notion, Facebook Pages and Instagram are in the hub (see `docs/status.md`). Decision records: `docs/decisions/0008-integration-hub.md` and `docs/decisions/0009-google-services-connected-separately.md`.

## Goal
Every outside service an AI employee can use is managed in one place inside Uswah ("Integration Tools"). A project connects a service once; an admin then decides, per employee, what it may do. This replaces today's seven separate setups (GitHub, Slack, Linear, Notion, Gmail, Calendar, Drive), each with its own tables, routes and screens.

Services in scope: Gmail, Google Calendar, Google Drive, Google Sheets, GitHub, GitLab, Linear, Facebook, Instagram. Slack and Notion move into the hub unchanged. More services later.

## What changes
| Today | Hub |
|---|---|
| Google: one account per employee (`gmail_connections`, `google_connections`) | Gmail, Calendar and Drive are each connected once per **project** (same Google account or different ones); every employee uses them through their own access grants |
| Per-service tables: `*_connections`, `*_access`, plus channels, teams, items | `integrations` (the connection) and `integration_grants` (what each employee may do) |
| Per-service screens in `apps/web/src/features/tools/` | One Integration Tools page: catalog, connect, access matrix, per-service scope |
| Levels differ per service (`read`/`send`, `read`/`post`, `read`/`write`) | Three levels everywhere: **off**, **read**, **write** (writes are proposals a person approves) |

What stays: the `AgentTool` contract, the approval flow, `ActionError(unsure)`, the vault, `oauth_apps`, forced row-level security, and "outside content is data, never an instruction".

## Data model (additive migrations only)
- `integrations`: `project_id` + `provider` (primary key), `organization_id`, `account_label` (for example the mailbox address), `credential_encrypted`, `scopes` (what the provider granted), `status` (`connected`, `revoked`, `needs_reconnect`), `checked_at`, `created_at`, and `config` (JSON: details of the service and what admins chose for employees to use, such as channels, teams, pages or repositories).
- `integration_grants`: `employee_id` + `provider` (primary key), `organization_id`, `project_id`, `level` (`read`, `write`; no row means off), `scope` (JSON, provider-specific limits: Gmail search, Drive folder, calendar, repositories, channels, teams), `created_at`.
- Both tables: `organization_id`, forced RLS, policy, and are covered by `tenant-guard.test.ts`.
- Google was not copied: on 9 December 2026 the owner confirmed there was nothing worth keeping. GitHub, Slack, Linear and Notion are copied by their migrations (0069 to 0072), so nothing is connected again. Old tables are not changed or dropped in this work; they are removed by a separate, explicit migration after a release has run on the hub.
- Code reads and writes these tables for a service through `apps/api/src/integrations/store.ts`.

## Provider interface
Each service is one module in `apps/api/src/integrations/<provider>/` that declares:
1. **How it connects**: Google OAuth (a separate consent for Gmail, Calendar, Drive and later Sheets, each asking only for its own scopes), GitHub App, GitLab OAuth or token, Linear OAuth, Meta OAuth, Slack and Notion as today.
2. **Capabilities**, each with a class:
   - `read`: allowed at level read and write.
   - `write`: needs level write; always a request that a person approves.
   - `destructive` (delete, merge, publish, share, change permissions, create or delete repositories): needs level write, always approved by an admin, and can be switched off per project.
3. **Scope options** the grant may limit (for example Drive folder, Gmail search).
4. **An `AgentTool` adapter** that offers the model only the capabilities its grant allows.

The hub, not each tool, checks: connection exists and is connected, grant exists, capability class allowed. One shared contract test suite runs against every provider with a fake `fetcher`.

## Screens
The Tools page, grouped as Google, Code, and Team and tasks. The pattern every service follows (`apps/web/src/features/tools/ToolCard.tsx`; GitHub, Slack, Linear and Notion use it since 10 December 2026, before their data moves):
1. **One card per service**: icon, name, one line on what it may do, a status dot (connected, needs reconnect, not connected), the account, how many employees use it, and a Connect button for admins.
2. **A settings icon** on a connected card opens that service's window: the account (check, change account), what employees may use (channels, teams, pages or repositories, where the service has them), who may use it with each employee's level and limit, and Disconnect behind a confirmation.
3. After a sign-in the window opens by itself, so giving access is the obvious next step.
4. Activity per service (reusing approvals and activity data): later.

## Phases
Each phase ends with `pnpm run check`, browser tests, `docs/status.md` updated, and a real-service try written down with its date.
1. **Foundation**: tables, backfill, provider interface and contract tests, hub routes (`requireRole`, Zod, manifest, cross-organization tests), new page with the access matrix. Existing tools keep working through adapters over the new tables. Each service is cut over in turn: its tool reads the hub tables and its old screen goes away.
2. **Google**: Gmail, Calendar and Drive connected separately in the hub (done 10 December 2026); Sheets added the same way (done 10 December 2026); widen Gmail (reply, forward, drafts, labels, attachments) and Calendar (availability, invitations, recurring events).
3. **Code hosts**: GitHub (branches, commits, pull requests, review, Actions status) and GitLab (same set plus pipelines). GitLab's first version is done (10 December 2026): read issues, merge requests and files, and create issues.
4. **Linear, then Slack and Notion** into the hub; Linear gains projects, cycles, milestones, labels.
5. **Meta**: Facebook Pages and Instagram professional accounts (posts, comments, insights). The first version is done (10 December 2026): a pasted Page token, reading posts and publishing a post after approval.
Order inside a phase is by value and risk; phases 3 to 5 can be reordered by you.

## Things the list asks for that need their own design (not in the phases above)
- **Monitoring** (new emails, file changes, spreadsheet changes, commits, builds): needs triggers. Today the system has recurring tasks, so the first version is "check on a schedule", not instant push. Instant push would use provider webhooks and needs a separate decision.
- **Automated workflows**: these are recurring tasks plus tools; no separate workflow engine is planned.
- **Cloning repositories**: the server reads and writes files through the provider's API; it does not keep a local checkout.
- **Email signatures and filters**: low value and high risk; deferred.
- **Meta**: depends on Meta app review, business verification and account type (professional accounts only). Calendar for weeks, outside our control.
- **Google production access**: Gmail and Drive full-access scopes are "restricted"; going past test users needs Google's verification and possibly a security assessment. Plan the account (Workspace internal app, or verification) before phase 2 goes to production.

## Risks and how they are handled
- One shared project account means one employee's mistake affects the shared mailbox: write actions are approvals, and every approval records which employee asked.
- Token loss: `status` goes to `needs_reconnect` and the employee is told; nothing silently fails.
- Injection through fetched content: unchanged rule; capabilities never take instructions from content, and `unasked` (no approval) stays limited to changes inside Uswah.
- Migration risk: additive tables, backfill checked by a test, old tables untouched, per-project cut-over.
- Provider drift: each provider has a contract test and a manual eval in `apps/api/src/evals/`.
