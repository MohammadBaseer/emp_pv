# 11 — API Endpoint Planning (Express, REST + Socket.IO)

Base URL `https://api.example.com/api/v1`. JSON, Zod-validated, OpenAPI generated from schemas.
Auth: session cookie (web) or `Authorization: Bearer <api_key>` (server-to-server). Tenant context from the URL (`/orgs/:orgId/...` or project → org lookup) and checked against membership.

**Conventions**
- Cursor pagination: `?limit=50&cursor=…` → `{ data, nextCursor }`.
- Errors: `{ error: { code, message, details?, requestId } }` with proper HTTP status.
- Idempotency: `Idempotency-Key` header on POSTs that create/execute.
- Optimistic concurrency: `If-Match: <version>` on edits to JDs/workflows.
- Role column = minimum org role (O=owner, A=admin, M=member, V=viewer).

## Built so far

The tables below are the plan; paths of built routes can differ. Built routes are nested under `/orgs/:orgId` (see the [root README](../README.md)), plus approvals and GitHub (§8) and the member, invitation and platform admin routes ([17 §7](17-admin-controls-and-access.md)). Not yet built: Socket.IO, API keys, idempotency keys, cursor pagination (admin lists use `before` and `limit`).

## 1. Auth & session (Better Auth mounted at `/api/auth/*`)
| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/sign-up/email` | Register |
| POST | `/auth/sign-in/email` | Login |
| GET | `/auth/sign-in/social?provider=google` | OAuth login |
| POST | `/auth/sign-out` | Logout |
| POST | `/auth/forget-password`, `/auth/reset-password` | Password reset |
| POST | `/auth/two-factor/*` | 2FA |
| GET | `/me` | Current user, memberships, preferences |
| PATCH | `/me` | Update profile/preferences |

## 2. Organizations, members, projects
| Method | Path | Role |
|---|---|---|
| POST | `/orgs` | any user |
| GET / PATCH | `/orgs/:orgId` | V / A |
| GET | `/orgs/:orgId/members` | V |
| PATCH / DELETE | `/orgs/:orgId/members/:userId` | A |
| POST | `/orgs/:orgId/invitations` | A |
| POST | `/invitations/:token/accept` | invited |
| GET / POST | `/orgs/:orgId/projects` | V / A |
| GET / PATCH / DELETE | `/projects/:projectId` | V / A / O |
| GET / PUT | `/projects/:projectId/brief` | V / M |
| GET / POST | `/projects/:projectId/sprints` | V / M |
| PATCH | `/sprints/:sprintId` | M |
| GET | `/projects/:projectId/dashboard` | V (aggregates) |

## 3. AI employees
| Method | Path | Purpose | Role |
|---|---|---|---|
| GET | `/projects/:projectId/employees?status=&kind=&q=` | Directory (incl. tools summary, last worked, activity buckets) | V |
| GET | `/projects/:projectId/org-chart` | Tree with presence & counts | V |
| POST | `/projects/:projectId/employees` | Create draft (from role template) | M |
| GET | `/employees/:id` | Profile | V |
| PATCH | `/employees/:id` | Name, avatar, voice, model, autonomy, budget, manager, callable | M |
| POST | `/employees/:id/submit-for-approval` | Hire request | M |
| POST | `/employees/:id/hire` | Approve & activate (pins approved JD) | A |
| POST | `/employees/:id/pause` `{ inflight: 'finish'\|'cancel' }` | Pause | M |
| POST | `/employees/:id/resume` | Resume | M |
| POST | `/employees/:id/fire` `{ reassignTo?: {...} }` | Fire | A |
| POST | `/employees/:id/rehire` `{ managerId? }` | Rehire | A |
| POST | `/employees/:id/duplicate` | Duplicate | M |
| GET | `/employees/:id/performance?range=30d` | Metrics | V |
| GET | `/employees/:id/activity-signal?window=60m` | Waveform buckets | V |
| GET / POST | `/employees/:id/subagents` | List / create subagent | V / M |
| GET / PUT | `/employees/:id/collaboration-edges` | Peer permissions | V / A |
| GET | `/roles` | Role templates (global + org) | V |

## 4. Job descriptions
| Method | Path | Purpose | Role |
|---|---|---|---|
| GET / POST | `/projects/:projectId/job-descriptions` | Library | V / M |
| GET | `/job-descriptions/:id` | With current version | V |
| GET | `/job-descriptions/:id/versions` | History | V |
| POST | `/job-descriptions/:id/versions` | New draft (content_md) | M |
| GET | `/job-descriptions/:id/versions/:v/diff?against=` | Diff | V |
| POST | `/job-description-versions/:vid/submit` | Submit for approval | M |
| POST | `/job-description-versions/:vid/approve` / `/reject` | Decision | A |
| POST | `/ai/refine-text` `{ text, instruction, context }` | “Select text to refine with AI” (streams) | M |
| GET | `/employees/:id/compiled-prompt` | Preview compiled instructions | A |

## 5. Memory

Built: `GET` and `POST /orgs/:orgId/employees/:id/memories`, `PATCH` and `DELETE /orgs/:orgId/memories/:memoryId` (content, type, pinned; at most 50 per employee). Filters, proposed memories and team memory below are planned.
| Method | Path | Role |
|---|---|---|
| GET | `/employees/:id/memories?type=&status=&q=` | V |
| POST | `/employees/:id/memories` | M |
| PATCH | `/memories/:memoryId` (content, pinned, type, status: accept proposed) | M |
| DELETE | `/memories/:memoryId` | M |
| GET / POST | `/projects/:projectId/memories` (team memory) | V / M |

## 6. Integrations & tool grants
| Method | Path | Purpose | Role |
|---|---|---|---|
| GET | `/integrations/catalog` | Available providers | V |
| GET | `/orgs/:orgId/integrations` | Connected apps + health | V |
| POST | `/orgs/:orgId/integrations/:provider/connect` | Start OAuth → returns redirect URL | A |
| GET | `/integrations/oauth/callback/:provider` | OAuth callback | — |
| POST | `/orgs/:orgId/integrations/custom-mcp` `{url, auth}` | Add MCP server | A |
| POST | `/integrations/:id/test` | Health check & tool discovery | A |
| POST | `/integrations/:id/refresh-tools` | Re-discover | A |
| DELETE | `/integrations/:id` | Disconnect (revokes grants) | A |
| PUT | `/projects/:projectId/integrations/:id` | Enable for project | A |
| GET | `/employees/:id/tool-grants` | Tools tab | V |
| PUT | `/employees/:id/tool-grants/:integrationId` `{enabled, allowedTools, resourceFilters, approval}` | Toggle/scope | M |
| POST | `/webhooks/:provider` | Inbound provider webhooks (signature verified) | — |

## 7. Tasks (Kanban)
| Method | Path | Purpose | Role |
|---|---|---|---|
| GET | `/projects/:projectId/tasks?status=&assignee=&sprint=&q=` | Board/list | V |
| POST | `/projects/:projectId/tasks` | Create | M |
| GET / PATCH / DELETE | `/tasks/:taskId` | Detail / edit / delete | V / M / M |
| POST | `/tasks/:taskId/move` `{status, beforeId?, afterId?}` | DnD reorder | M |
| GET / POST | `/tasks/:taskId/comments` | Thread (mentions trigger runs) | V / M |
| GET | `/tasks/:taskId/subtasks` | Subtasks | V |
| POST | `/tasks/:taskId/runs` `{instructions?}` | Start/retry run | M |
| GET | `/tasks/:taskId/runs` | Attempts | V |
| GET | `/runs/:runId` / `/runs/:runId/steps` | Timeline | V |
| POST | `/runs/:runId/cancel` | Cancel | M |
| POST | `/tasks/:taskId/review` `{decision: accept\|changes\|reject, note}` | Review | M |
| GET / POST | `/tasks/:taskId/deliverables` | Artifacts | V / M |

Knowledge, built so far (under `/orgs/:orgId`): GET and POST `/projects/:projectId/documents` `{title, content}` (viewer to read, member to write), and GET, PATCH, DELETE `/documents/:documentId`. Limits: 50 documents per project, 20,000 characters each, 200,000 together. A run or chat reply is given at most 12,000 characters of them: all of them while they fit, otherwise the passages that best match the task or message (`knowledge-search.ts`, BM25 over passages of about 900 characters; no database change). Also POST `/projects/:projectId/documents/from-url` `{url}` (member): reads a public web page for the form, saves nothing.

Chat, built so far (under `/orgs/:orgId`): GET (viewer), POST `{message}` and DELETE (member) `/employees/:employeeId/chat`. Each person sees only their own messages. POST waits for the answer and returns both messages; it counts towards the daily run limit and the employee's budget. No streaming.

## 8. Approvals & activity
Built so far: GET `/orgs/:orgId/projects/:projectId/activity?employeeId=&before=&limit=` (viewer) returns `{data, next}`, newest first; pass `next` as `before` for older entries. Rollback is not built.

Built so far (under `/orgs/:orgId`): list approvals, and decide with `{decision: approve|reject, subtasks?, note?}`, where `subtasks` replaces the proposal. Actions: adding subtasks, and creating a GitHub issue (`issue: {title, body}` replaces the draft). Each listed request has `expiresAt` while it waits (null when requests never expire) and `remindedAt`; a request nobody decides becomes `expired` and can no longer be decided (409). Subtasks are decided by members and above; GitHub issues by admins and owners only (the list returns `canDecide`). A project has one GitHub connection: GET `/projects/:projectId/github` (viewer). Admin and above: DELETE it, POST `.../github/authorize`, POST `.../github/check`, GET `.../github/available`, PUT `.../github/repositories` `{repositories: [{id, branch?}]}`, GET `.../github/repositories/:id/branches`, and PUT `.../github/employees/:employeeId` `{level: none|read|write, repo?}`. Platform admin: POST `/api/v1/admin/github-app` `{organization?, projectId?}` returns the form to post to GitHub, DELETE forgets the app. GitHub returns to GET `/api/v1/github/app-created` and GET `/api/v1/github/callback`.

| Method | Path | Role |
|---|---|---|
| GET | `/projects/:projectId/approvals?status=pending` | V |
| GET | `/approvals/:id` | V |
| POST | `/approvals/:id/decide` `{decision: approve\|reject, editedPayload?, note}` | M (configurable: A for destructive) |
| GET | `/projects/:projectId/activities?employee=&tool=&from=&to=` | V |
| POST | `/activities/:id/rollback` | A |
| POST | `/projects/:projectId/kill-switch` `{paused: true}` | A |

## 9. Conversations, chat & calls
| Method | Path | Purpose | Role |
|---|---|---|---|
| POST | `/projects/:projectId/conversations` `{type, employeeIds}` | Start chat | M |
| GET | `/employees/:id/conversations?archived=` | Chat history tab | V |
| GET | `/conversations/:id` / `/conversations/:id/messages` | Read | V |
| POST | `/conversations/:id/messages` `{content, attachments}` | Send (response streams via socket) | M |
| POST | `/conversations/:id/participants` `{employeeId}` | Add participant | M |
| POST | `/conversations/:id/tickets` `{draft?: true}` | AI-drafted ticket from conversation | M |
| POST | `/conversations/:id/end` | End & summarize | M |
| POST | `/employees/:id/conversations/archive` | Archive one employee’s history | M |
| POST | `/projects/:projectId/conversations/archive-all` | “Archive all chats (19)” | A |
| POST | `/calls` `{projectId, employeeIds}` | Create call → `{conversationId, livekitUrl, token}` | M |
| POST | `/calls/:conversationId/token` | Rejoin token | M |

## 10. Knowledge & files
| Method | Path | Role |
|---|---|---|
| POST | `/files/presign` `{filename, mime, size}` → `{uploadUrl, fileId}` | M |
| POST | `/files/:id/complete` | M |
| GET | `/files/:id/download` (signed URL) | V |
| GET / POST | `/projects/:projectId/knowledge-sources` | V / M |
| PATCH / DELETE | `/knowledge-sources/:id` | M |
| POST | `/knowledge-sources/:id/sync` | M |
| POST | `/projects/:projectId/knowledge/search` `{query}` | V |

## 11. Workflows & schedules
| Method | Path | Role |
|---|---|---|
| GET / POST | `/projects/:projectId/workflows` | V / M |
| GET / PATCH / DELETE | `/workflows/:id` | V / M / M |
| POST | `/workflows/:id/versions` (draft) / `/workflows/:id/publish` | M |
| POST | `/workflows/:id/enable` / `/disable` | M |
| POST | `/workflows/:id/run` (manual / test) | M |
| GET | `/workflows/:id/runs`, `/workflow-runs/:runId` | V |
| POST | `/workflow-runs/:runId/retry` / `/cancel` | M |
| POST | `/hooks/w/:workflowId/:secret` | Public webhook trigger (HMAC optional) |

## 12. Computers
| Method | Path | Role |
|---|---|---|
| GET | `/employees/:id/computer` (status) | V |
| POST | `/employees/:id/computer/start` / `/stop` / `/restart` | M |
| PATCH | `/employees/:id/computer` `{relayEnabled, idleTimeoutMin}` | M |
| POST | `/employees/:id/computer/stream-token` → short-lived noVNC URL | M |
| POST | `/employees/:id/computer/take-control` / `/hand-back` | M |
| GET | `/employees/:id/computer/sessions` (recordings) | V |

## 13. Calendar, feedback, notifications
| Method | Path | Role |
|---|---|---|
| GET | `/projects/:projectId/calendar?from=&to=` | V |
| POST / PATCH / DELETE | `/projects/:projectId/calendar-events[/:id]` | M |
| GET / POST | `/projects/:projectId/feedback` | V / M |
| PATCH | `/feedback/:id` · POST `/feedback/:id/convert-to-task` | M |
| POST | `/public/feedback/:projectToken` (public form) | — |
| GET | `/notifications?unread=true` | self |
| POST | `/notifications/read` `{ids \| all}` | self |
| GET / PUT | `/me/notification-preferences` | self |

## 14. Admin: usage, budgets, audit, API keys
| Method | Path | Role |
|---|---|---|
| GET | `/orgs/:orgId/usage?groupBy=employee\|model\|meter&from=&to=` | A |
| GET / POST / PATCH | `/orgs/:orgId/budgets[/:id]` | A |
| GET | `/orgs/:orgId/audit-logs?actor=&action=&from=` · GET `…/export.csv` | A |
| GET / POST / DELETE | `/orgs/:orgId/api-keys[/:id]` | A |
| GET / PATCH | `/orgs/:orgId/ai-policies` (allowed models, default autonomy, retention, PII redaction) | O |
| GET / POST | `/orgs/:orgId/billing/*` (Stripe portal/checkout/webhook) | O |

## 15. Realtime (Socket.IO)

Namespace `/rt`, auth via session cookie handshake. Client emits `subscribe {room}`; server authorizes.

| Room | Server → client events |
|---|---|
| `org:{id}` | `integration.status`, `budget.threshold`, `notification.new` |
| `project:{id}` | `employee.presence` `{employeeId, presence, signal[]}`, `task.created/updated/moved`, `approval.created/decided`, `activity.created`, `killswitch.changed` |
| `task:{id}` | `run.status`, `run.step` (append), `comment.created` |
| `conversation:{id}` | `message.created`, `message.delta` (token stream), `participant.joined/left`, `agent.state` (listening/thinking/speaking), `action.chip` |
| `employee:{id}` | `computer.status`, `computer.action`, `memory.proposed` |
| `user:{id}` | `notification.new`, `approval.assigned` |

Client → server: `typing`, `subscribe`, `unsubscribe`. All mutations stay on REST.

## 16. Example: task creation from a call

```http
POST /api/v1/conversations/2b1…/tickets
Idempotency-Key: 6f0c…
{ "draft": true }

200 OK
{ "draft": { "title": "Portal API: add OAuth login", "description_md": "…", "assignee_employee_id": "bob-uuid", "priority": "high" } }

POST /api/v1/projects/atl-uuid/tasks
{ "title": "Portal API: add OAuth login", "...": "...", "source": "call", "source_conversation_id": "2b1…" }

201 Created  { "id": "…", "number": 42, "key": "ATL-42", "status": "todo" }
→ socket project:atl-uuid  task.created
→ socket conversation:2b1… action.chip {"kind":"ticket","key":"ATL-42"}
```
