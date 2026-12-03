# 05 — Page-by-Page UI/UX Specification

Builds on the visual language extracted in [01 §3](01-screenshot-analysis.md#3-visual-design-language-extracted). 🟢 = matches reference, 🔵 = new/improved.

---

## Part A — Design system

### A1. Tokens (Tailwind CSS v4 `@theme` / CSS variables)

```css
:root {
  --bg-canvas: #F7F6F3;   --bg-surface: #FFFFFF;   --bg-muted: #F2F0F7;
  --primary-500: #7C5CFA; --primary-600: #6A48F0;  --primary-50: #F5F2FF; --primary-100: #EFEBFF;
  --text-strong: #16161D; --text-default: #2A2A35; --text-muted: #6B6B78; --text-faint: #9A9AA6;
  --border: #ECEAF2;      --danger: #E5484D;       --success: #2FA36B;    --warning: #E8A33D;
  --radius-sm: 8px; --radius-md: 12px; --radius-lg: 16px; --radius-xl: 20px; --radius-pill: 999px;
  --shadow-card: 0 1px 2px rgba(16,16,32,.04), 0 8px 24px rgba(16,16,32,.04);
  --font-sans: "Inter", "Geist", system-ui, sans-serif;
}
```

Spacing: 4-pt scale; page padding 40 px; card padding 24–32 px; section gap 32–48 px.
Type scale: Display 40/44 bold −0.02em (page headlines) · H2 28/34 semibold · H3 20/28 semibold · Body 15/22 · Small 13/18 · Overline 12/16 uppercase, 600, tracking 0.12em (breadcrumbs, section labels).
Dark mode 🔵: tokens mirrored; not in reference, plan for it in tokens from day one.

### A2. Core components (shadcn/ui + Radix primitives, restyled)

| Component | Spec |
|---|---|
| `AppSidebar` | Logo tile, project switcher, nav items (icon 20 px, label 15 px), active = `primary-100` pill, collapse to 72 px icon rail, account menu at bottom |
| `PageHeader` | Overline breadcrumb (with leading purple dot when “live”), Display headline, muted subtitle, right-aligned actions |
| `Button` | Primary (purple fill, white text, radius 12), Secondary (white, border, shadow-card), Soft (primary-100 fill, purple text — used for “Call”), Ghost, Danger |
| `Tabs` | Pill tabs inside `bg-muted` track; active = white pill with shadow |
| `EmployeeAvatar` | Circle photo, 2 px purple ring; `fired` → grayscale + gray ring; `paused` → amber ring 🔵; optional presence dot |
| `ActivityWaveform` | 24–32 bars SVG; heights from last-N-minutes activity buckets; animates while `working`; flat dotted line when idle; gray when disabled |
| `StatusLabel` | Dot + text: Working, Coordinating, Idle, Paused, Waiting for approval, Error, Disabled |
| `ToolCard` | Integration icon tile, name, state text, `Switch`; purple border when enabled; expand for scopes 🔵 |
| `MemoryItem` | Timeline dot, timestamp + “Edited …”, body, Edit/Delete links, source chip 🔵, pin 🔵 |
| `ConversationRow` | Date/time bold, meta line, preview text, chevron to expand |
| `RichTextEditor` | Tiptap: B / I / H2 / list, AI refine on selection (floating menu), Markdown toggle |
| `ConversationPanel` | Right slide-over 560–640 px; header (overline + title + controls), participants row, transcript, composer |
| `ConfirmDialog` | Title, explanation, echoed object, Cancel + Danger confirm (pattern from screenshot 1) |
| `KanbanColumn`, `TaskCard` | Card: title, assignee avatar, priority, due date, live working waveform mini |
| `RunTimeline` | Vertical steps: Plan, Tool call, Message, Approval, Result — with expandable JSON/preview |
| `EmptyState` | Line icon, title, one sentence, primary action |
| `Skeleton` | Shimmer blocks matching layout |
| `Toast` | Bottom-right, success/error/info, with Undo when possible |

### A3. Global state patterns

| State | Pattern |
|---|---|
| Loading | Skeletons shaped like final layout (never full-page spinners); waveform shows a slow pulse |
| Empty | `EmptyState` with a single clear CTA |
| Success | Toast + optimistic UI update |
| Error (recoverable) | Inline banner within the card with Retry; keep user input |
| Error (page) | Friendly error card, “Try again” + “Go to dashboard”, request ID for support |
| Permission denied | Lock icon card explaining which role is needed |
| Offline / realtime lost | Thin top banner “Reconnecting…”; live indicators freeze |

---

## Part B — Pages

Each page lists: **Purpose · Layout · Components · Actions · Data · Navigation · States.**

### B1. Auth & onboarding 🔵
- **Purpose:** sign in/up; first-run setup.
- **Layout:** centered card on canvas, logo top; onboarding is a 4-step stepper.
- **Steps:** (1) Organization name → (2) First project name + brief → (3) Connect a tool (Slack/GitHub/Gmail…, skippable) → (4) Hire first employee from template (pre-select “Manager”).
- **States:** field validation inline; OAuth popup blocked → instructions; invite token expired → request new.

### B2. Dashboard 🟡→🔵
- **Purpose:** “What is my team doing and what needs me?”
- **Layout:** PageHeader (“ATLAS / SPRINT 03”, “Good morning, Aemal.”), then grid: row 1 KPI tiles (Tasks done this week, In progress, Waiting for you, Spend vs budget); row 2 left “Needs your attention” (approvals, failed tasks, broken integrations), right “Team now” (avatars + status + waveform); row 3 “Recent deliverables” and “Activity feed”.
- **Actions:** approve inline, open task, call manager, view all.
- **Data:** aggregates from tasks, approvals, usage, activity.
- **Empty:** no employees → “Hire your first teammate”. **Error:** per-widget error with retry.

### B3. Your team (org chart) 🟢
- **Purpose:** visualize hierarchy, presence, and start calls.
- **Layout (as reference):** PageHeader with **Project brief ↗**; section overline “YOUR [TEAM NAME]” with stats; centered tree: manager node → report nodes → subagent cards.
- **Node:** avatar (ring), name, title, **Call** (soft button), status + waveform. 🔵 add “Chat” icon button beside Call; hover card with current task & last activity.
- **Subagent card:** branch icon, name, specialty, status dot, chevron → opens subagent profile (lighter profile: job description, tools, runs).
- **Actions:** Call/Chat, open profile, 🔵 “+ Add teammate” ghost node at each level, 🔵 “Edit structure” mode with drag to re-parent.
- **States:** Loading = skeleton tree; Empty = single dashed node “Hire your first teammate”; Paused node = amber ring & “Paused”; Calls disabled for subagents (tooltip “Subagents work through Bob”).
- **Responsive:** < 1024 px switches to an indented list.

### B4. Conversation panel 🟢
- **Purpose:** voice/text conversation with one or many employees.
- **Layout:** right slide-over; header overline “ATLAS / CONVERSATION”, title (“Team conversation” or “Call with Samantha”); controls row: Mic, Screen share, Create ticket, Hang up (danger round), Close. Participants row with avatars, + Add participant 🔵, status (“Listening / Thinking / Speaking”) and timer. Transcript (AI bubbles left, gray; user bubbles right, lavender; name overline in each). Composer: attach/paste screenshot, input “Message or paste a screenshot”, dictation mic, send.
- **🔵 Inline action chips** in the transcript: “🎫 Created ATL-42 ‘Portal API auth’”, “✅ Approved by you”, “Bob joined”.
- **Actions:** speak, type, add participant, create ticket (opens prefilled mini-form), share screen, end call → shows **Call summary** card (summary, decisions, tickets, memories proposed — accept/reject).
- **States:** Connecting (spinner on hang-up button area), Mic blocked (inline guidance), Reconnecting, Employee unavailable (fired/paused → banner), Budget reached (banner + disable).

### B5. Kanban 🟡→🔵
- **Purpose:** track work across AI and human assignees.
- **Layout:** PageHeader + toolbar (sprint selector, filter by assignee/label/priority, search, “+ New task”). Columns: Backlog, To do, In progress, Needs review, Done. Collapsible.
- **TaskCard:** title, key (ATL-42), assignee avatar, priority icon, due date, subtasks progress, live mini-waveform when a run is active, red dot when failed.
- **Task drawer** (right, 720 px): title (inline edit), status/assignee/priority/due/sprint fields, description (rich text), tabs: **Activity** (comments + run timeline merged), **Runs** (each attempt with cost/duration), **Deliverables**, **Subtasks**. Footer actions depending on state: Approve/Reject (review), Retry/Reassign (failed), Cancel run.
- **States:** empty board → “Create a task or ask your manager on a call”; drag failure → card snaps back + toast.

### B6. Feedback 🟡→🔵
- **Purpose:** inbox of feedback (from customers via form/Slack/email, and from humans about employee work).
- **Layout:** two-pane: list (source icon, excerpt, sentiment tag, status New/Triaged/Converted) + detail (full text, AI summary, suggested task, “Convert to task”, “Assign to …”).
- **Empty:** explain sources and provide a share link for a feedback form.

### B7. Team calendar 🟡→🔵
- **Purpose:** time view of sprints, due dates, scheduled workflows, calls.
- **Layout:** month/week toggle, legend by type and employee color; click event → popover with link to task/workflow.
- **Actions:** create scheduled task (“Every Friday 16:00, Samantha sends weekly report”), drag to reschedule due dates.

### B8. Job descriptions library 🟡→🔵
- **Purpose:** manage role definitions and templates.
- **Layout:** grid of cards: role title, mission line, # employees using it, latest version + status (Draft / Pending approval / Approved), “Use to hire”.
- **Editor page:** left editor (Tiptap, as screenshot 8) with structured sections — Mission, Responsibilities, Boundaries (must never), Escalation rules, Definition of done, Tone & communication, KPIs; right rail: Versions list, diff viewer, **Submit for approval / Approve / Reject**, “Preview agent prompt” (read-only compiled instructions).
- **States:** unsaved changes guard; approval pending banner; conflict when edited concurrently (Yjs optional later).

### B9. AI employees list 🟢
- **Layout (as reference):** PageHeader with actions **Archive all chats (n)**, counter pill, 🔵 primary **Hire employee**. Toolbar 🔵: search, filter chips (Active, Paused, Fired), sort.
- **Table columns:** Name, Title, Last worked (relative + secondary line: current task title instead of “Simulated”), Activity signal, Tools (max 4 icons + “+n”), 🔵 Spend (month), 🔵 Open tasks, Details + kebab (Pause/Resume, Fire, Duplicate).
- **States:** empty → hire CTA with template chips; fired rows dimmed with “Not on the org chart”.

### B10. Employee profile 🟢
**Header card:** avatar, name, title, current focus line, status chip, primary action (**Call** for active, **Resume** for paused, **Rehire** for fired), kebab (Pause, Fire, Duplicate, Export).
**Tabs:** Long-term memory · Job description · Tools · Chat history · Computer (active only) · 🔵 Tasks · 🔵 Performance · 🔵 Settings.

| Tab | Spec |
|---|---|
| Long-term memory 🟢 | Title “What {name} remembers”, subtitle, **+ Add memory**. Timeline list. 🔵 search, filter by type (Preference, Fact, Procedure, Relationship), source chip linking to the conversation/task, pin. Edit inline (textarea + Save/Cancel). Delete → confirm. Pending proposed memories at top (“Learned from call on 20 Nov — Keep / Discard”). |
| Job description 🟢 | Editor as B8 bound to this employee’s active version; banner if the employee uses a library template (“Changes apply to 2 employees”). |
| Tools 🟢 | Grid of `ToolCard`s; “Connect more tools” → org Tools page. 🔵 Expand card → scopes checklist, resource pickers, approval rule select, last used. |
| Chat history 🟢 | Rows as reference; expand to transcript; 🔵 filters (Calls / Chats / Agent-to-agent), AI summary line, ticket chips. **Archive chat history** → confirm. Archived section collapsed at bottom. |
| Computer 🟢 | Header with status chip and **Start computer** / **Stop** / 🔵 **Take control**; **Relay** toggle; 16:9 viewport (noVNC stream). Right rail 🔵: live action log (“Opened Firefox”, “Typed in search”), recordings list. States: Off (dark viewport, monitor icon, “{name}’s computer is off”), Checking…, Starting (progress), Running, Error (“Couldn’t start — Retry”), Quota reached. |
| Tasks 🔵 | Filtered task list for this employee. |
| Performance 🔵 | Completed tasks, success rate, avg cycle time, approval rejection rate, cost per task, trend charts. |
| Settings 🔵 | Name, avatar, voice, model, autonomy level, budget, working hours, manager, callable toggle. |

### B11. Hire wizard 🔵
- Full-page stepper (Role → Identity → Job description → Reporting → Tools → Knowledge → Autonomy & budget → Review).
- Review shows compiled summary and **Approve & hire**; success animates the new node into the org chart and navigates to Your team.

### B12. Tools (org/project) 🟡→🔵
- **Layout:** sections “Connected” and “Available”; cards with icon, name, description, status (Connected / Needs reconnect), # employees using; **Connect** opens OAuth popup; **Add custom MCP server** form (URL, auth type, headers) with “Test connection” listing discovered tools.
- **States:** connecting, success toast, OAuth error with retry, token expired banner.

### B13. Workflows 🔵
- **List:** name, trigger summary, last run status, next run, enabled switch.
- **Editor:** vertical step list (not a free-form canvas, to match the product’s calm style): Trigger card → Step cards (+ between) → each step configurable in a side sheet. Test run button, version badge, Publish.
- **Run detail:** step timeline with status, duration, input/output, retry button.

### B14. Knowledge 🔵
- Sources table (File/URL/Notion/Drive), status (Queued, Indexing, Ready, Failed), size, who can use (all employees / selected), last synced; upload dropzone; search playground (“Ask the knowledge base”) with citations.

### B15. Approvals 🔵
- List grouped by urgency; each item: employee avatar, action sentence (“Samantha wants to send an email to client@acme.com”), tool icon, time waiting; detail shows payload preview with editable fields, risk notes, task link; Approve / Edit & approve / Reject.

### B16. Activity 🔵
- Filterable feed (employee, tool, type, date). Each row: icon, sentence, timestamp, result, **Rollback** when supported (confirm dialog modelled on screenshot 1), “View details” (raw request/response, redacted).

### B17. Settings 🔵
Profile · Members & roles · Projects · Billing · Usage & budgets (charts per employee/model/tool, alerts) · Security (SSO, 2FA enforcement, API keys, IP allowlist) · Audit log (export CSV) · Notifications · AI models & policies (allowed models, default autonomy, PII redaction, data retention).
