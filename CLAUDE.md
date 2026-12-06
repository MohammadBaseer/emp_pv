# Uswah: project notes for Claude Code

Status as of 5 December 2026. Update this file when work lands.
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

- The app is named Uswah (PR #25). Packages are `@uswah/*`. The API's database account is `uswah_app`. Browser storage keys and encryption labels keep `crew`: do not rename the labels, or saved GitHub keys cannot be read. A GitHub App created earlier keeps its old name.
- Frontend with a local demo project (`/p/northstar`, simulated agents)
- Email and password login, invite-only onboarding, invitations, Members page, platform admin
- API: organizations, projects, employees, job descriptions (versions and approval), tasks (board, assignment, comments)
- Web connected to the API: organizations, projects, employees, job descriptions, Kanban
- Kanban progress view (`features/kanban/BoardProgress.tsx`): stage timeline, overall progress, completion feedback. Bars show only real numbers (finished subtasks) or that a run is working.
- Employee memory: notes per employee (`apps/api/src/memories.ts`, table `memories`, migrations 0042 and 0043, applied to the server). A run or chat reply gets all of them while they total at most 4,000 characters (pinned first); beyond that the pinned ones and those that best match the task or message, ranked with BM25 (`apps/api/src/memory-search.ts`, no migration), and a line says how many are kept but not shown. At most 50 notes of 1,000 characters. Tried with the real model on 6 December 2026 on the real workspace: with 21 long notes a run was given 15 (the run screen says "Given 15 of 21 notes"), its answer used the matching note, a chat reply did too, and the employee page text is right; the temporary employee and task were removed. Merged to `main` (PR #40). An employee may ask to remember up to 3 notes (`tools/memory.ts`, `propose_memory`); a member or above approves or edits them, and only then are they saved (autonomy levels can skip this, see Approvals). No migration. A run that only asks is called once more for its answer, and notes already remembered are not asked for. Tried with the real model on 5 December 2026: the first try found those two problems, the second gave a full answer and asked for the new note only. Tried with the real model on 5 December 2026: a run followed a saved note.
- Kill switch per project (`POST .../projects/:projectId/kill-switch`, `projects.stopped_at`, migration 0050, applied to the server): owners and admins stop every employee from the account menu; queued and working runs are cancelled, and new runs and chat replies are refused until it is turned off. Pending approvals can still be decided. Other people see the banner after a reload. Tried on the real workspace on 6 December 2026: the banner, a refused chat and run, turning it off and the history worked; cancelling a working run was not tried there. Merged to `main` (PR #33).
- Chat (`apps/api/src/chat.ts`, table `chat_messages`, migrations 0046 and 0047, applied to the server): a private text chat per person and employee. It uses the job description, memory, project documents and the last 20 messages; it has no tools. Each reply counts towards the daily run limit and the employee's budget. No streaming, calls or group chats. Tried with the real model on 5 December 2026: it used a project document, remembered the previous message, said it cannot create tasks, and the chat survived a reload. Merged to `main` (PR #28). Any chat message can be turned into a task with its "Create task" button (a form, then the usual task API; nothing starts by itself). Tried on the real workspace on 6 December 2026: tasks with an assignee and unassigned were created and opened from the chat. Merged to `main` (PR #29).
- Evals in the admin page (`/admin?tab=evals`, `apps/api/src/eval-routes.ts`, table `eval_runs`, migrations 0048 and 0049, applied to the server): platform admins read results; only a super admin starts a run, one at a time; saved case by case. A run the model never answered (for example, quota used up) shows as not run, not failed. Tried with the real model on 6 December 2026: 5 cases passed and 3 were not run because of the daily quota. Merged to `main` (PR #31). The free Gemini tier allows 20 requests a day for the default model, and a full run uses at least 8.
- Evals (`apps/api/src/evals/`, `pnpm --filter @uswah/api run eval [case…]`): 8 tasks run through the real API and worker on an in-memory database with the real model, judged by fixed checks. They use the API quota, so they are not in `check` or CI; `tests/evals.test.ts` runs the harness with a fake model. Run with the real model on 6 December 2026: 7 cases passed; `remember` was not judged because Gemini was busy (503). Cases took 1 to 4 minutes each then. Merged to `main` (PR #30).
- Knowledge (`apps/api/src/knowledge.ts`, table `knowledge_documents`, migrations 0044 and 0045, applied to the server): text documents per project, pasted or loaded from `.txt` or `.md`; at most 50, 20,000 characters each and 200,000 together (raised from 20 and 50,000 once search existed). A run or chat reply gets at most 12,000 characters of them (`apps/api/src/knowledge-search.ts`): all of them, whole, while they fit; beyond that the passages (about 900 characters) that best match the task, its comments or the chat message, ranked with BM25 in the server (no embeddings, no migration), marked `excerpt` with […] where text is left out; if nothing matches, the start of each document. A run lists the titles it was given, `(parts)` after a document given only in part. Tests: `tests/knowledge-search.test.ts` and `tests/knowledge.test.ts`. Search by meaning (synonyms) is not done, and memories are searched by words only. Tried with the real model on 6 December 2026: with three long documents (about 50,000 characters), a run on a refund question was given only parts of the one that matched, and its answer gave the fact that was in the middle of it; a chat question about another document used that document; both were also tried through the screens on the real workspace. Merged to `main` (PR #39). Tried with the real model on 5 December 2026: a run used a fact that was only in a document and listed it. Merged to `main` (PR #27). PDF files can be loaded too (`apps/web/src/lib/pdf.ts`, library `pdfjs-dist`): the browser takes the text out, at most 10 MB and 100 pages, and shows it in the usual form to check; the file is never uploaded, and no API or migration change. Scans (no text), password-protected and broken files give a message. Browser test with generated PDFs passes; tried by hand on the real workspace on 6 December 2026 with PDFs made for the test (two pages, a scan, a broken file; saving and deleting), not yet with a large real-world PDF. Merged to `main` (PR #37). A public web page can be added too (`apps/api/src/web-page.ts`, `POST .../projects/:projectId/documents/from-url`, member or above): the server fetches it once and returns its title and text to the usual form; nothing is saved until the person saves, and the page is not updated later. Only http and https on the usual ports, at most 2 MB, 10 seconds and 3 redirects, text or HTML only; every address a name resolves to is checked as the connection is made (and every redirect), so loopback, private, link-local and similar addresses are refused. Pages built by scripts give no text. Tests: `tests/web-page.test.ts` (guard, text extraction, local server, route with cross-organization checks) and the browser test with a pretend web. Tried on the real workspace on 6 December 2026: local and metadata addresses were refused, `https://example.com/` was read, a missing page gave a clear message; not tried on a large real article. Merged to `main` (PR #38).
- Activity feed per project (`apps/api/src/activity.ts`, Activity page and dashboard): runs, approvals, tasks, comments and hires, filtered by employee, in pages. It is read from existing tables, so there is no migration; deleted tasks leave it, and card moves other than to Done are not recorded. Merged to `main` (PR #26). Tried on the real workspace on 5 December 2026: entries, older pages, the employee filter, task links and the dashboard worked; comments, failed or cancelled runs and a let-go employee were not in that data.
- First agent run is on `main` (`apps/api/src/runs.ts`, provider in `llm.ts`, Google Gemini via `GEMINI_API_KEY`). Tests use a fake model.
- Daily run limit per organization (`DAILY_RUN_LIMIT`) and monthly employee budgets: `apps/api/src/usage.ts`.
- Runs are queued in PostgreSQL (`run_jobs`, `apps/api/src/worker.ts`): retries, cancel, resume after restart.
- Tool registry (`apps/api/src/tools/`): each tool is one module implementing `AgentTool` (`types.ts`) and is listed once in `app.ts`; runs, the worker and approvals know only that interface.
- Approvals (`apps/api/src/approvals.ts`): tools `propose_subtasks`, `propose_memory`, `propose_github_issue` and `propose_pull_request` become requests; outside actions always wait for a person, an admin or owner. Autonomy levels (`unasked` on a tool): "Suggest only" asks for everything; the other two save subtasks and memory notes without asking, recorded as approved with `payload.automatic` and shown as "saved without asking". A note still waits when the run read an issue or a file, or the memory is full. "Act and report" does the same as the default for now. No migration. Not yet tried with the real model. Merged to `main` (PR #34). While approving, a person may tick that the employee continues: it starts one run (`POST .../runs` with `continue: true`), with the usual limits. Every later run is told what was approved or rejected. Tried with the real model and real GitHub on 5 December 2026: after an approved issue, the second run linked it and did not ask again.
- GitHub: a platform admin creates the server's GitHub App with a button (`github-setup.ts`, manifest flow, keys encrypted in the database, no env variables). An admin connects each project once (`github-app.ts`) and gives each employee read (open issues are added to the prompt) or write (may also draft issues) access (`github.ts`). Tried against real GitHub on 5 December 2026: the connection check passed, and a drafted issue was created after approval. Not yet tried there: reading an existing issue, rejecting a draft, an employee with no access, another user connecting, and app setup and connecting from a fresh start.
- A fourth GitHub access level, code (`tools/github-code.ts`). The employee lists and reads files on the selected branch during a run (a tool's `lookups`, at most 6 rounds) and may draft a pull request of up to 10 whole files; `.github/` is never written and secret-like files are never read. A file that exists can be replaced only after it was read; the Approvals page shows the changes line by line, approval is refused if a file changed since the draft, and each run lists the files it read. Tried against real GitHub on 5 December 2026: listing files and opening an approved pull request worked, on a repository whose only file was empty, so reading real content is not yet confirmed there. An app created before this needs Contents and Pull requests set to read and write on GitHub.
- Approval notice by email (`apps/api/src/approval-email.ts`): when a run leaves a request waiting, everyone in the organization who may decide it gets one email per run (task, request summary, link to Approvals; not the proposed content). Disabled accounts and viewers get none. Needs `EMAIL_USER` and `EMAIL_PASS`. No reminder, not retried if sending fails. Tested with a pretend mailer. On the real workspace on 6 December 2026 a run left a request waiting with email set up, but arrival of the email is not confirmed. Merged to `main` (PR #35). Each person turns it off per organization with a box on the Approvals page (`apps/api/src/notifications.ts`, `memberships.approval_emails`, migration 0051, applied to the server). Tried on the real workspace on 6 December 2026: turning it off and on survived a reload; that no email arrives while it is off was checked only with the pretend mailer. Merged to `main` (PR #36).
- Approval reminder and expiry (`apps/api/src/approval-sweep.ts`, `approval-timing.ts`; the worker checks about once a minute): a request nobody decides gets one reminder email after `APPROVAL_REMIND_DAYS` (default 2; needs email set up) and becomes `expired` after `APPROVAL_EXPIRE_DAYS` (default 7); 0 turns a step off. An expired request changes nothing: the task goes to review, the employee's next run is told, the Approvals page and Activity feed show it, and pending cards say when they expire. The settings may be fractions of a day. Migration 0052 adds the `expired` status, `approvals.reminded_at` and a read policy for the worker (applied to the server on 6 December 2026). Tried on the real workspace on 6 December 2026 with the real model and timings of about 1 and 3 minutes: the card said when it expires, a reminder was recorded (it was sent by the mailer set up there, arrival not confirmed), a person's approval in time stood, and the next request expired, showed as "expired, nobody decided", and its task went to review; the employee being told on the next run and the Activity entry were tested only with a fake model. In progress on `feat/approval-expiry`.
- Invitation email is sent through Gmail when `EMAIL_USER` and `EMAIL_PASS` are set (`apps/api/src/mailer.ts`); the link is still shown. Not yet tried with a real account.
- Password reset by email (`/forgot-password`, link works once for one hour, signs out everywhere) and email confirmation with a reminder banner, not required for sign-in. Both need `EMAIL_USER` and `EMAIL_PASS` (`apps/api/src/auth.ts`). Links use `WEB_ORIGIN`. Not yet tried with a real email account.
- Platform admins: `platform_admins` table plus `PLATFORM_ADMIN_EMAILS` (always super admins), and an append-only `admin_audit_log` (`apps/api/src/platform.ts`; `/admin` has tabs for customers, platform admins and the log). Disabling accounts and suspending organizations (`apps/api/src/suspension.ts`; a suspended organization is read-only and runs nothing).
- Invitations to start a new organization (`platform_invitations`, `/admin` > Invitations).
- Organization page (`/p/<id>/organization`, `apps/api/src/org-dashboard.ts`): overview, rename, history.
- Platform dashboard (`/admin?tab=`, `apps/api/src/platform-dashboard.ts`); platform admins read project names only (migration 0041).
- Member roles and removal (`apps/api/src/members.ts`, at least one owner always), project rename/archive/restore, and an append-only organization `audit_log`.

## Not done yet

- Next for runs: more outside tools, more eval cases (chat, GitHub).
- An organization-wide activity feed, rollback, tools and integrations, calls and group chat, search by meaning, text from scanned PDFs, web pages that need scripts, pages refreshed on a schedule, search over knowledge and memories
- Production email service, required email verification, Google sign-in, 2FA
- Admin phases B to G (`docs/17-admin-controls-and-access.md`)
- Production deployment and billing

Roadmap position: phases 4 (backend) and 5 (frontend) in progress; 6 to 8 and 10 not started.

## Known gaps

- Approvals expire after a fixed number of days for the whole server, not per organization or tool.
- A repository's selected branch is read only by code access; issues have no branch. A pull request replaces whole files and cannot delete or rename them.
- GitHub webhooks are not received, so removed access is noticed at the next check or approval.
- Tasks created from feedback in a real project are not saved.
- No drag reordering within a Kanban column (the API supports it).
- The API allows hiring without an approved job description.
- A hire that fails partway can leave a draft job description or employee behind.
- "Refine selection" in the editor is a demo.

## Working on it

- `pnpm install`, then `pnpm dev:api` and `pnpm dev` in two terminals.
- Checks: `pnpm run check`, then `pnpm run test:e2e`.
- Browser tests need `pnpm --filter @uswah/web exec playwright install chromium` once. If port 3000 is busy, set `PORT=3200`.
- After schema changes: `pnpm --filter @uswah/db run db:generate`, add a row-level security migration for new tenant tables, then `db:migrate`. `.env` may point at a shared database, so ask before migrating.
- The API must connect as the restricted account (`DATABASE_APP_USER`, see `packages/db/sql/app-role.sql`), never as a superuser. `db:app-password` gives that account a new random password and saves it in `apps/api/.env`; only a person runs it.
- Branch from `main` (`feat/...`). Commit, push and merge only when asked. Merge through pull requests after CI passes. GitHub CLI was not installed on the first PC.

## Setting up another PC

1. Install Node.js 22 and pnpm, clone the repository, run `pnpm install`.
2. These are not in Git, so copy them privately: `apps/api/.env` (template: `apps/api/.env.example`) and the database CA certificate named in `DATABASE_SSL_CA`. Update that path.
3. The database stays on its server, so accounts and data do not need copying.
