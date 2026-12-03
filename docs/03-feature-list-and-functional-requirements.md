# 03 — Complete Feature List & Functional Requirements

Legend: 🟢 Observed · 🟡 Implied · 🔵 Recommended. Screenshot numbers refer to [01-screenshot-analysis.md](01-screenshot-analysis.md).

---

## Part A — Feature inventory

### A1. Features visible in screenshots 🟢

| Area | Feature | Source |
|---|---|---|
| Shell | Sidebar nav (Dashboard, Your team, Kanban, Feedback, Team calendar, Job descriptions, AI employees, Tools), collapse button, project header | 2–9 |
| Team | Org chart with manager → reports → subagents | 2 |
| Team | Per-employee status (“Coordinating”, “Working”) with activity waveform | 2, 5 |
| Team | Counts: voice-enabled teammates, specialist subagents | 2 |
| Team | Project brief link | 2 |
| Calls | Voice call per employee (“Call” buttons) | 2, 6–9 |
| Calls | Multi-party team call; manager adds a teammate on request | 3 |
| Calls | Live transcript, call timer, “Listening” state | 3 |
| Calls | Mute, screen share, ticket, hang up, close controls | 3 |
| Calls | Text composer with screenshot paste/attach and dictation | 3 |
| Employees | Directory table: name, title, last worked, activity signal, tools, details | 5 |
| Employees | Counts “4 teammates · 1 fired”; “Archive all chats (19)” | 5 |
| Employees | Employment states: active, fired; Rehire | 4, 5 |
| Profile | Header card with avatar, name, title, current focus, Call | 6–9 |
| Profile | Long-term memory timeline: add, edit, delete, edited timestamp | 4 |
| Profile | Job description rich-text editor, Markdown toggle, “select text to refine with AI” | 8 |
| Profile | Tools tab: per-app toggles (Allowed / No access), “Connect more tools”, MCP | 6 |
| Profile | Chat history: list with date, message count, ticket count, participants, preview; archive | 7 |
| Profile | Computer: Ubuntu desktop with browser + terminal, start computer, status, “Relay” | 9 |
| Integrations visible | GitHub, Slack, Gmail, Google Calendar, Notion, Linear, Figma, Sentry, Google Drive, Vercel | 5, 6 |
| (Other product) | Agent chat with file uploads, recent activities, **rollback with confirmation** | 1 |

### A2. Features strongly implied 🟡

| Feature | Evidence |
|---|---|
| Multiple projects per account, each with its own AI team | “Atlas · PROJECT · AI TEAM”, breadcrumbs |
| Sprints | “ATLAS / SPRINT 03” |
| Kanban task board, tickets created from calls | Nav item; “1 tickets” in chat history; ticket icon in call |
| Team calendar (deadlines, meetings, scheduled work) | Nav item; Samantha has Google Calendar |
| Feedback inbox (user feedback or feedback to employees) | Nav item |
| Job description library, templates, **versioning & approval** before hiring | Nav item; memory “approved job description version 2” |
| Org-level Tools page to connect apps | “Only apps you connected appear here”, “Connect more tools” |
| Pause / resume employees | “Just resumed” |
| Fire removes from org chart and disables calls; history kept | Fired state text |
| Automatic memory creation from events | Auto-generated hiring memory |
| Short-term context vs long-term memory separation | Archive “fresh start” wording |
| Manager agent orchestrates/delegates to ICs and subagents | Call transcript, org chart |
| Subagents are not directly callable (only 4 “voice-enabled”) | “4 voice-enabled teammates · 8 specialist subagents” |
| Speech-to-text and text-to-speech | Call + verbatim transcript |
| Autonomous computer use mode (“Relay”) | Computer tab copy |
| Dashboard overview | Nav item |

### A3. Recommended additional features 🔵

**Platform & org**: auth (email, Google, SSO), organizations, members & roles, invitations, projects, billing, usage & budgets, settings, API keys, audit log, notifications center.
**Employee lifecycle**: hire wizard from template, onboarding checklist, autonomy level (Suggest → Ask before acting → Act & report), working hours, model selection, voice selection, cost per employee, performance view.
**Work**: task detail with run timeline, approvals inbox, deliverables/artifacts, task dependencies, recurring tasks, SLAs, human assignees alongside AI.
**Automation**: workflows (trigger → steps → actions), schedules, webhooks, event triggers from integrations, run history, retries, dead-letter queue.
**Knowledge**: project knowledge base (docs, URLs, Drive/Notion sync), per-employee knowledge scoping, citations in answers.
**Safety**: per-tool scopes and approval rules, kill switch, rollback/compensation, PII redaction, injection guardrails, rate limits.
**Collaboration**: text chat (DM + group threads), @mentions of AI employees in task comments, Slack bridge, daily stand-up summaries, weekly report.
**Analytics**: tasks completed, cycle time, success/failure rate, approval rate, cost per task, tool error rates.

---

## Part B — Functional requirements (user perspective)

Requirement IDs are used in the roadmap and MVP scope. “Must” = MVP.

### B1. Account, organization & project

| ID | Requirement | Priority |
|---|---|---|
| ORG-1 | User signs up with email+password or Google; verifies email. | Must |
| ORG-2 | First login creates an organization; user becomes **Owner**. | Must |
| ORG-3 | Owner invites members by email with role Owner/Admin/Member/Viewer. | Must |
| ORG-4 | User creates projects (name, brief, icon); the sidebar header shows the current project and acts as a switcher. | Must |
| ORG-5 | Project brief is a rich-text document visible to all employees in the project as shared context. | Must |
| ORG-6 | Sprints: project can define sprints (name, dates, goal); breadcrumb shows active sprint. | Should |
| ORG-7 | SSO (SAML/OIDC), SCIM. | Later |

### B2. AI employee management

| ID | Requirement | Priority |
|---|---|---|
| EMP-1 | **Hire**: user clicks “Hire employee”, picks a role template (e.g. Engineering Manager, Fullstack Engineer, DevOps, UX Designer, QA, Support, Bookkeeper) or “Custom”. | Must |
| EMP-2 | Wizard steps: Role → Name, avatar, voice → Job description (pre-filled from template, editable, AI-refine) → Reports to (manager) → Tools (grants from connected apps) → Knowledge sources → Autonomy & budget → Review & **Approve**. | Must |
| EMP-3 | Approving creates job description **version N**, sets status `active`, places the employee on the org chart, and writes a system memory (“Joined … after X approved job description version N”). | Must |
| EMP-4 | Edit job description any time; saving creates a **draft**; publishing requires approval by an Owner/Admin; history and diff are viewable. | Must |
| EMP-5 | **Pause**: employee stops picking up new work; in-flight runs finish or are cancelled (user chooses). Status shows “Paused”; **Resume** restores (“Just resumed”). | Must |
| EMP-6 | **Fire**: confirmation dialog; removes from org chart, disables calls/assignment, stops computer, revokes tool tokens for that employee; history and memory retained read-only. Open tasks must be reassigned (dialog lists them). | Must |
| EMP-7 | **Rehire**: restores status, org-chart position (or asks for a new manager), and previous tool grants after confirmation. | Should |
| EMP-8 | Set manager / subagent relationships; subagents belong to exactly one parent and are **not** directly callable by default. | Must |
| EMP-9 | Autonomy level per employee: *Suggest only*, *Ask before external actions*, *Act and report*. | Must |
| EMP-10 | Model & voice selection per employee (from org-allowed list). | Should |
| EMP-11 | Monthly budget per employee; at 80 % notify, at 100 % pause. | Must |
| EMP-12 | Duplicate employee; export/import role as template. | Could |

### B3. Tools & integrations

| ID | Requirement | Priority |
|---|---|---|
| TOOL-1 | Org-level **Tools** page lists available integrations; “Connect” runs OAuth (or API key) and stores credentials encrypted. | Must |
| TOOL-2 | Custom MCP server: admin adds a remote MCP URL + auth; the platform discovers its tools. | Should |
| TOOL-3 | Employee Tools tab shows **only connected apps**; toggle grants access (“Allowed / No access”). | Must |
| TOOL-4 | Per grant, expandable scopes: allowed tool actions (read/write/delete), resource filters (e.g. repos, channels), and **approval rule** (never / for write actions / always). | Must |
| TOOL-5 | Connection health: expired/revoked tokens show an error state with “Reconnect”. | Must |
| TOOL-6 | Disconnecting an app at org level revokes all employee grants after confirmation listing affected employees. | Must |

### B4. Task management (Kanban)

| ID | Requirement | Priority |
|---|---|---|
| TASK-1 | Create task from Kanban, call (ticket button), chat, workflow, or API: title, description, assignee (AI or human), priority, due date, sprint, labels, attachments. | Must |
| TASK-2 | Columns: Backlog → To do → In progress → Needs review/approval → Done (+ Blocked, Failed as states). Drag & drop updates status. | Must |
| TASK-3 | Assigning to an AI employee (or moving to *To do*) enqueues a **run**; the card shows a live “working” indicator. | Must |
| TASK-4 | Task detail drawer: description, comments thread (humans and AI), **run timeline** (plan, steps, tool calls, outputs), deliverables (links/files), cost. | Must |
| TASK-5 | When the agent needs approval, task moves to *Needs approval* and an approval request is created (B7). | Must |
| TASK-6 | Failed runs show a human-readable reason, logs, and actions: **Retry**, **Retry with instructions**, **Reassign**, **Cancel**. | Must |
| TASK-7 | Manager agents may split a task into subtasks assigned to reports/subagents; parent shows progress. | Must |
| TASK-8 | Human review: reviewer can Accept, Request changes (comment → new run), or Reject. Outcome feeds performance metrics and optional memory. | Should |

### B5. Communication (chat & calls)

| ID | Requirement | Priority |
|---|---|---|
| COM-1 | Text chat with any active, callable employee; streaming responses; attach files/screenshots. | Must |
| COM-2 | **Voice call**: “Call” opens the conversation panel; mic permission prompt; live transcript; mute; hang up. | Should (MVP+1) |
| COM-3 | Ask the manager to bring a teammate into the conversation (“put Bob on the call”); participant row updates. Also an explicit **Add participant** control. | Should |
| COM-4 | Screen share into a call; the employee can see frames as images. | Could |
| COM-5 | **Ticket button** creates a task from the current conversation with an AI-drafted title/description for confirmation. | Must (text) |
| COM-6 | Conversations are saved to chat history with date, message count, tickets created, participants, AI summary. | Must |
| COM-7 | **Archive** chat history (per employee or all): removes from active context; remains readable. | Must |
| COM-8 | Agent-to-agent messages are allowed only along permitted edges (manager ↔ reports, parent ↔ subagent, or explicitly allowed peers) and are visible in the task timeline. | Must |

### B6. Memory & knowledge

| ID | Requirement | Priority |
|---|---|---|
| MEM-1 | After each conversation/task, the system proposes memories (preferences, facts, decisions); they appear in the employee’s timeline marked “learned”. | Must |
| MEM-2 | User can add, edit (shows “Edited” timestamp), delete, and pin memories. | Must |
| MEM-3 | Memory scope: employee-private, or project-shared (“team memory”). | Should |
| MEM-4 | Knowledge base per project: upload files, add URLs, sync Notion/Drive folders; indexing status visible. | Must (uploads) |
| MEM-5 | Answers based on knowledge show citations. | Should |

### B7. Approvals, activity & rollback

| ID | Requirement | Priority |
|---|---|---|
| APR-1 | Approval request shows: employee, action, tool, exact payload preview (e.g. email body, PR diff), reason, risk level. | Must |
| APR-2 | Approve / Edit & approve / Reject with comment; notification to requester; run resumes or re-plans. | Must |
| APR-3 | Approvals inbox with badge count; also actionable from Slack/email. | Must (inbox) |
| ACT-1 | Activity feed (org, project, employee): every external action logged with who, what, where, when, result. | Must |
| ACT-2 | **Rollback**: actions with a registered compensating operation show “Rollback”; confirmation dialog lists what will be reverted; result logged. Non-reversible actions are labelled. | Should |
| ACT-3 | **Kill switch**: pause all employees in a project/org instantly. | Must |

### B8. Virtual computer

| ID | Requirement | Priority |
|---|---|---|
| CPU-1 | Start/stop the employee’s sandboxed desktop; status: Off, Starting, Running, Stopping, Error. | Should |
| CPU-2 | Live view (read-only by default); **Take control** to interact; **Hand back**. | Should |
| CPU-3 | **Relay** (autonomous mode) toggle: the employee may operate the computer to complete tasks. | Should |
| CPU-4 | Auto-stop after idle N minutes; session recordings retained per policy. | Should |
| CPU-5 | Credentials are never typed by the agent from plain text; login uses a vault-injected session or the human takes control. | Must |

### B9. Automation (workflows & schedules)

| ID | Requirement | Priority |
|---|---|---|
| WF-1 | Create workflow: Trigger (schedule/cron, webhook, integration event, task status change, manual) → Steps (assign task to employee, run instruction, call tool, wait for approval, condition, delay) → Output (post to Slack, create doc, update task). | Should |
| WF-2 | Recurring tasks shortcut: “Every Monday 9:00, Samantha posts sprint status to #eng”. | Must |
| WF-3 | Run history with per-step status, duration, logs, cost; re-run; cancel. | Should |
| WF-4 | Error policy per step: retry count, backoff, on-failure branch, notify. | Should |
| WF-5 | Versioned workflows; editing doesn’t affect in-flight runs. | Should |

### B10. Calendar, feedback, dashboard, notifications

| ID | Requirement | Priority |
|---|---|---|
| CAL-1 | Team calendar shows task due dates, sprint boundaries, scheduled workflows, booked calls; syncs Google Calendar optionally. | Should |
| FB-1 | Feedback inbox: collect feedback (from users via form/integration, or owner feedback on employees); AI employees triage into tasks. | Should |
| DASH-1 | Dashboard: today’s activity, tasks by status, approvals waiting, spend vs budget, employees’ status, recent deliverables. | Must |
| NOT-1 | In-app notifications + email/Slack: approval needed, task done/failed, budget threshold, integration broken. User preferences per channel. | Must |
