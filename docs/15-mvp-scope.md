# 15 — MVP Feature Scope

**MVP goal:** an owner can hire 2–4 AI employees from templates, give them access to real tools, delegate work by chat or Kanban, approve risky actions, and see trustworthy results — within one session.

**Activation metric:** first AI-completed task accepted (Done) within 24 h of sign-up.
**Quality bar:** ≥ 70 % of golden tasks per launch role succeed without human correction; 0 cross-tenant leaks; no unapproved external write actions under default settings.

## In scope ✅

| Area | Included (requirement IDs from [03](03-feature-list-and-functional-requirements.md)) |
|---|---|
| Accounts | ORG-1…5: email/Google sign-up, org, invites, roles, projects, project brief |
| Shell & nav | Sidebar (Dashboard, Your team, Kanban, Job descriptions, AI employees, Tools + Approvals, Activity, Knowledge, Settings) |
| Employees | EMP-1…6, 8, 9, 11: hire wizard from 4–6 role templates, JD approval & versions, pause/resume, fire, subagents (created by owner), autonomy, budget |
| Org chart | Your team page with status + waveform; **Chat** button (instead of Call) |
| Profile | Long-term memory, Job description (Tiptap + AI refine + Markdown), Tools (toggles + approval rule), Chat history (+ archive) |
| Tools | TOOL-1, 3, 4 (approval rule + allowed tools; basic resource filters), 5, 6; integrations: **Slack, GitHub, Gmail, Notion, Linear** via MCP |
| Tasks | TASK-1…7: Kanban, task drawer, run timeline, retries, subtasks via manager delegation |
| Chat | COM-1, 5, 6, 7, 8: text chat with streaming, ticket-from-chat, history, archive, visible agent-to-agent messages |
| Memory & knowledge | MEM-1, 2, 4 (file uploads + URLs), citations basic |
| Approvals & safety | APR-1…3 (in-app + email), ACT-1 activity feed, ACT-3 kill switch |
| Automation | WF-2 recurring tasks only |
| Dashboard & notifications | DASH-1, NOT-1 (in-app + email) |
| Admin | Usage & budgets page, audit log (view), members |
| Platform | RLS tenancy, RBAC, audit, rate limits, Sentry, OTel, Langfuse, backups |

## Out of scope for MVP ⏭️ (planned)

| Feature | Target |
|---|---|
| Voice calls, team calls, screen share (COM-2/3/4) | v1.1 |
| Virtual computers / Relay (CPU-*) | v1.1 |
| Full workflow builder (WF-1, 3, 4, 5) | v1.0 |
| Rollback/compensation (ACT-2) | v1.0 |
| Team calendar (CAL-1), Feedback inbox (FB-1) | v1.0 |
| Sentry, Figma, Vercel, Google Drive/Calendar, custom MCP | v1.0 |
| Rehire (EMP-7), duplicate (EMP-12), performance tab | v1.0 |
| Slack approvals, sprints UI polish, model/voice selection | v1.0 |
| SSO/SCIM, data residency, BYO keys | Business plan, post-launch |

## Launch role templates (MVP)

1. **Operations Manager** (coordinator; delegates; Slack/Notion/Linear/Gmail) — mirrors the reference’s “Engineering Manager” pattern for general SMB use.
2. **Fullstack Engineer** (GitHub/Linear/Slack) with subagents Frontend & Backend.
3. **Customer Support Agent** (Gmail/Notion/Slack).
4. **Marketing Content Writer** (Notion/Slack).
5. **Research Analyst** (web search tool + Notion).

Pick 3 based on Phase 1 interviews; fewer, better roles beat many shallow ones.

## MVP acceptance scenarios

1. Owner signs up, connects Slack + Linear, hires an Operations Manager, asks in chat “Plan next week’s release checklist”, and the manager creates Linear issues (after approval) and posts a summary in Slack (after approval).
2. Owner assigns a Kanban task to the Fullstack Engineer: “Fix failing test in repo X”; engineer delegates to Backend subagent, opens a PR, verifies CI, reports with PR link; task lands in Needs review.
3. Owner edits a memory and deletes another; the next run reflects the change.
4. Owner fires an employee with open tasks; reassignment dialog works; the employee cannot be chatted with; history remains readable.
5. Budget hits 100 %; runs pause with notification; raising budget resumes queued work.
6. Org B user cannot access any org A resource via UI or API.
