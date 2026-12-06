# @uswah/web — frontend

Sign-in, organizations, projects and employees use the API (`apps/api`, see `src/lib/workspace.ts`). The sidebar header opens a dialog to search, switch and create projects (owners and admins). The demo project `/p/northstar` and everything else use the local demo store.

Not saved yet for real projects: the hire wizard's responsibilities and tools, job descriptions, tasks, chats, tools, approvals and knowledge.

Next.js (App Router) + React 19 + TypeScript. Implements the MVP screens from [`docs/05-ui-ux-specification.md`](../../docs/05-ui-ux-specification.md) on top of a local demo store.

## What's implemented

| Area | Screens & behaviour |
|---|---|
| Shell | Sidebar (8 product pages + Oversight: Approvals with badge, Activity, Knowledge), collapse, account menu (kill switch, reset demo, sign out), toasts, kill-switch banner |
| Your team | Org chart (manager → reports → specialist subagents), status + activity waveform, Call / Chat, add-teammate node, project brief (view/edit) |
| Conversations | Side panel for calls and chats: participants, add participant, “put Theo on the call” orchestration, ticket button and ticket-by-request, mute, screen-share toggle, hang up with summary |
| AI employees | Table with search, status filters, subagents toggle, tools, spend, open tasks, archive all chats |
| Employee profile | Long-term memory (add / edit / pin / delete, search), Job description (Markdown editor, toolbar, refine selection, versions, draft → submit → approve), Tools (per-app grant + approval rule), Chat history (expand, continue, archive), Computer (start/stop, Relay, simulated desktop), Tasks, Settings (autonomy, manager, budget, callable); Pause / Resume / Fire (with task reassignment) / Rehire |
| Hire wizard | Role template → identity → job description → team & tools → autonomy & budget → review → approve & hire, with validation |
| Kanban | Columns incl. Needs approval / Needs review, drag & drop (moving to In progress starts the run), new task, task drawer with run timeline, retry / cancel, review (accept / request changes), comments, delete, deep links `?task=` |
| Oversight | Approvals (edit payload, approve / reject → run resumes or fails), Activity (rollback with confirmation), Dashboard (KPIs, needs attention, team now, activity) |
| Other | Tools (connect / disconnect with impact), Job descriptions library, Team calendar (month view of due dates), Feedback (convert to task), Knowledge (uploads, URLs, indexing status), Login |

## Architecture

```
src/
  app/                     Next.js routes — thin server components that pass params to features
  features/<area>/         Client page components (one folder per area)
  components/ui            Design-system components (Avatar, Waveform, Tabs, Modal, Switch, Markdown…)
  components/shell         AppShell (sidebar, conversation panel host, toasts)
  lib/types.ts             Domain types (mirror docs/09-database-schema.md)
  lib/seed.ts              Demo data and role templates
  lib/store/core.ts        Tiny external store (no React)
  lib/store/actions.ts     All mutations + simulated agent runtime (approval-aware runs)
  lib/store/index.ts       App singleton, localStorage persistence, useAppState()
  lib/agent-sim.ts         Demo intent parsing for chat/calls
  lib/markdown.ts          Safe Markdown subset (no HTML injection)
```

Design tokens live in `src/app/globals.css` (plain CSS variables from the spec). Integration tiles are lettered tiles rather than third-party logos.

### Connecting the real API

`lib/store/actions.ts` is the single seam. Replace each action body with a call to the matching endpoint in [`docs/11-api-endpoints.md`](../../docs/11-api-endpoints.md), and replace the simulated run scheduler with Socket.IO events (`run.step`, `task.updated`, `approval.created`, …). Components only use `useAppState()` and `actions`, so they don't change.

## Testing

- `pnpm run test:unit` — 29 unit tests (node:test + tsx): employee lifecycle, approval-gated runs, budget and kill-switch guards, conversations, job-description versioning, memory, rollback, markdown, intent parsing.
- `pnpm run test:e2e` — 30 Playwright tests across navigation, team & conversations, employees and work flows. By default Playwright builds and starts Next.js; set `E2E_BASE_URL` to run against an already running server.
