# 01 — Screenshot Analysis Report

> **Legend used throughout this blueprint**
> - 🟢 **Observed**: directly visible in a screenshot.
> - 🟡 **Implied**: strongly suggested by what is visible (labels, counts, states), but the behaviour itself is not shown.
> - 🔵 **Recommended**: my proposal; not present in the reference.

---

## 0. Context: what the references actually are

| # | File (as uploaded) | What it shows |
|---|---|---|
| 1 | Screenshot 15.38.05 | A YouTube page (“MC 02 – How to Build Your First AI Employee \| Live AI Masterclass”, channel *Aemal Sayer*). The video frame shows a **different product**: a “DATEV AI Agent (Beta)” side panel driving the DATEV web app, with a **Confirm Rollback** dialog. |
| 2 | 15.38.44 | “Your team” org chart page of a demo app whose sidebar header reads **Atlas · PROJECT · AI TEAM**. |
| 3 | 15.39.32 | Same page with a **Team conversation** (voice call) panel open on the right. |
| 4 | 15.40.34 | Employee profile of a **fired** employee (“QA Officer”), Long-term memory tab. |
| 5 | 15.40.42 | **AI employees** list (table), with the Tools column highlighted in orange by the presenter. |
| 6 | 15.41.06 | Samantha’s profile → **Tools** tab (per-employee MCP tool toggles). |
| 7 | 15.41.08 | Samantha’s profile → **Chat history** tab. |
| 8 | 15.41.10 | Samantha’s profile → **Job description** tab (rich-text editor). |
| 9 | 15.41.47 | Samantha’s profile → **Computer** tab (her own Ubuntu desktop, currently off). |

Important caveats that shape everything below:

1. **It is a presentation demo, not a production product.** The sidebar footer says “Presentation demo” and the employees table footer says *“Demo employees · Activity is simulated · Profile edits are saved in this browser.”* The “Last worked” cells are labelled “Simulated”. So the reference tells us the **intended product experience**, not a proven back end. Every back-end behaviour in this blueprint is therefore 🟡 or 🔵.
2. **“Atlas” is the project name, not the product name.** The header reads “Atlas / PROJECT · AI TEAM” and breadcrumbs read “ATLAS / SPRINT 03”, “ATLAS / AI EMPLOYEES”, “ATLAS / CONVERSATION”. This implies a multi-project workspace where each project has its own AI team. 🟡
3. **Screenshots are video frames.** A presenter webcam overlay covers part of the sidebar (e.g. “AI employ…” is truncated) and the bottom of several pages is cut off (chat history list, computer viewport, call composer, org chart subagent rows).
4. **Pages never shown**: Dashboard, Kanban, Feedback, Team calendar, Job descriptions (library page), Tools (org-level page). Their content is unknown; I only infer purpose from the nav label.
5. **Identity / IP**: build your own brand, own avatars and own copy. The reference is a creator’s demo; use it for interaction patterns, not as an asset source.

---

## 1. Global structure (observed across screenshots 2–9)

### Layout 🟢
- **Two-column app shell**: fixed left sidebar (~400 px at the captured resolution, i.e. ≈ 240–260 px at 1×) + scrollable main content on a warm off-white canvas.
- **Right-hand slide-over panel** for live conversations (screenshot 3) that overlays/pushes the main content.
- Content pages start with an **uppercase, letter-spaced breadcrumb** (“ATLAS / AI EMPLOYEES”), then a **large bold headline** written as a short brand line (“Your people. Their context.”, “Great work starts with a great team.”), then a **muted one-line subtitle**.

### Sidebar 🟢
| Element | Notes |
|---|---|
| Logo tile (purple rounded square, white swirl icon) | Brand mark |
| Title “Atlas” + caption “PROJECT · AI TEAM” | Current project/workspace 🟡 (likely a switcher) |
| Collapse button (panel-left icon) | Sidebar collapse 🟢 control, behaviour 🟡 |
| Nav: Dashboard, Your team, Kanban, Feedback, Team calendar, Job descriptions, AI employees, Tools | Outline icons; active item = lavender pill + purple icon/text |
| Footer “Presentation demo” | Environment / account label |

### Missing global elements 🔵
User/account menu, organization & project switcher, global search / command palette (⌘K), notifications bell, approvals inbox badge, usage/credits indicator, settings entry, help.

---

## 2. Screenshot-by-screenshot

### Screenshot 1 — DATEV AI Agent (inside a YouTube video)

**1. Module:** A browser-automation agent panel (“DATEV AI Agent · Beta · Connected”, subtitle “Your intelligent DATEV assistant”) sitting beside the DATEV accounting web app it controls.
**2. Purpose:** Let a user delegate repetitive back-office work in a third-party web app (here: uploading invoices into DATEV) to an agent, and undo it if needed.
**3. Functionality observed 🟢**
- Status line “Connected to DATEV automation server”.
- Chat thread: user message “Can you please upload these invoices in DATEV?” with an attachment list (invoice1.pdf, invoice2.pdf, invoice3.pdf, “+7 more files…”).
- A second user message: “Can you please login to DATEV?”.
- **Recent Activities** list: “Invoice upload process completed successfully. You may proceed with further tasks.” timestamp 14:03:54, with a **Rollback** action.
- **Confirm Rollback** modal: explains that rolling back reverts all changes made during the activity, echoes the activity text and timestamp, buttons **Cancel** / **Confirm Rollback** (red, destructive).
- Bottom toolbar of small icons (likely files, screen, history, settings, etc. — unlabeled) and a message composer with send button.
- Right half: the real DATEV web UI being operated (document upload screens).
**4. Interaction:** chat → attach files → agent acts in the browser → activity appears in a log → user can roll back an activity after confirmation.
**5. Missing / to add 🔵:** per-activity detail (step list, screenshots, affected records), partial rollback, “rollback not possible” state, approval *before* irreversible steps, login handled by user/credential vault rather than the agent typing passwords.

> **Relevance:** Different product, same author/series. It contributes two strong patterns to our product: **an activity log with rollback (compensating actions)** and **agents operating real web apps**. Both map onto the “Computer” tab in screenshot 9.

---

### Screenshot 2 — “Your team” (org chart)

**1. Module:** Team / org chart page. Breadcrumb “ATLAS / SPRINT 03”, headline “Great work starts with a great team.”, subtitle “One shared mission. 4 teammates to talk to. A whole team behind them.”
**2. Purpose:** Show the AI team’s hierarchy, who is working, and give one-click voice access to each teammate.
**3. Functionality observed 🟢**
- **Project brief ↗** button (top right) — opens the project brief (external/new view).
- Section label “YOUR ENGINEERING TEAM”, right-aligned stats: “● 4 voice-enabled teammates · 8 specialist subagents”.
- **Tree**: Samantha (Engineering Manager, status “Coordinating” + animated waveform) at the top; three reports: Bob (Fullstack Engineer), Lisa (DevOps Engineer), John (UX Designer), each with a **Call** button and status “Working” + waveform.
- **Subagent cards** under each report (two visible each, cut off below): Bob → Maya (Frontend), Felix (Backend); Lisa → Nova (Delivery), Kai (Reliability); John → Iris (Accessibility), Leo (Interaction). Each card: branch icon, name, specialty, status dot (filled = active, ring = idle 🟡), chevron “>”.
- Only 6 of the stated 8 subagents are visible → 2 are below the fold.
**4. Interaction:** Click **Call** → opens the conversation panel (screenshot 3). Click a subagent card → detail view 🟡. Project brief opens brief 🟡.
**5. Missing 🔵:** add teammate / hire CTA on the chart, drag-to-reorganize reporting lines, hover cards (current task, last activity), text chat option in addition to Call, legend for status dots, zoom/pan for large teams, empty state for a project with no team.

---

### Screenshot 3 — Team conversation (voice call panel)

**1. Module:** Live multi-party conversation panel. Breadcrumb “ATLAS / CONVERSATION”, title “Team conversation”.
**2. Purpose:** Real-time voice (and text) conversation with one or more AI teammates, with the manager able to bring others in.
**3. Functionality observed 🟢**
- Header controls: **mic** (mute), **screen share** (monitor with up-arrow), **ticket** icon, **hang up** (red), **close** (×).
- Participant row: Samantha, Bob avatars + names; status “● Listening · 0:16” (call timer).
- Transcript bubbles: Samantha “Hey Aemal! How is it going?” → You “Good, thanks. Um, can you put Bob on the call, please?” → Samantha “Sure thing, on it.” → Bob “Hey Aemal, Bob here. I am ready to help with the portal UI and API, what do you need?”
- Composer (partly cut off): image/screenshot attach icon, placeholder “Message or paste a screenshot”, mic icon, send icon.
**4. Interaction:** speak or type; ask the manager to add teammates; share screen; (🟡) create a ticket from the conversation — corroborated by “1 tickets” in chat history (screenshot 7).
**5. Missing 🔵:** explicit “Add participant” control, speaking indicator per participant, connection-quality state, push-to-talk option, live “actions taken” chips (e.g. “Created ticket ATL-42”), call summary on hang-up, consent/recording notice.

Notable 🟡: the transcript is verbatim speech (“Um,”) → speech-to-text transcript stored as messages. Bob joining via Samantha implies **agent-to-agent orchestration with a manager role**.

---

### Screenshot 4 — Employee profile, fired state (QA Officer)

**1. Module:** AI employee detail page, Long-term memory tab, for a **fired** employee.
**2. Purpose:** Inspect and curate what the employee remembers; manage employment status.
**3. Functionality observed 🟢**
- Back link “← All employees”.
- Header card: grayscale avatar, name “QA Officer”, title “QA Officer”, status line “Fired · no longer on the org chart and cannot be called”, primary button **Rehire**.
- Tabs: Long-term memory (active), Job description, Tools, Chat history — **no Computer tab** for this employee (active employees have it, screenshot 6–9).
- Section “What QA Officer remembers” with brain icon; subtitle “Preferences learned from working with you. Review, edit or remove any note.”; **+ Add memory** button.
- Memory timeline item: timestamp “12 Nov, 14:19”, “Edited 14 Nov, 17:17”, text “Joined the Atlas team as QA Officer after Aemal approved job description version 2”, actions **Edit**, **Delete**.
**4. Interaction:** add/edit/delete memories; rehire.
**5. Implied 🟡:** job descriptions are **versioned** and require **owner approval** before an employee is “hired”; hiring writes a memory automatically; firing removes from org chart and disables calls, but keeps history.
**6. Missing 🔵:** memory search/filter, memory categories (preference, fact, procedure), source link (“learned from chat on 12 Nov”), confidence, bulk delete, “pin” important memories, memory export.

---

### Screenshot 5 — AI employees list

**1. Module:** Employee directory. Breadcrumb “ATLAS / AI EMPLOYEES”, headline “Your people. Their context.”, subtitle “Roles, activity and the knowledge that stays with each teammate.”
**2. Purpose:** One table to see all employees, their status, recency and tool access.
**3. Functionality observed 🟢**
- Top-right: **Archive all chats (19)** button; pill “4 teammates · 1 fired”.
- Columns: NAME (avatar + name), TITLE, LAST WORKED (“Just now”, “Just resumed”, “Fired” + secondary line “Simulated” / “Not on the org chart”), ACTIVITY SIGNAL (waveform + “Working” / “Disabled”), TOOLS (integration icons, “+1” overflow), **Details** button.
- Rows: Samantha (Slack, Gmail, Google Calendar, Notion, +1), Bob (GitHub, Slack, Linear, Sentry), Lisa (GitHub, Slack, Sentry, Vercel), John (Slack, Notion, Linear, Figma), QA Officer (GitHub, Linear, Sentry; greyed, Disabled).
- Footer disclaimer about simulated demo data.
**4. Interaction:** Details → profile page. Archive all chats → bulk archive (🟡 with confirmation).
**5. Implied 🟡:** “Just resumed” → employees can be **paused/resumed**. Waveform → recent activity intensity.
**6. Missing 🔵:** “Hire employee” primary CTA, search, filters (status, role, tool), sort, row actions menu (pause, fire, duplicate), cost/usage column, open tasks count, pagination for large orgs, empty state.

---

### Screenshot 6 — Profile → Tools tab (Samantha)

**1. Module:** Per-employee tool permissions.
**2. Purpose:** Control which connected apps an employee can act in.
**3. Functionality observed 🟢**
- Header card: avatar, “Samantha”, “Engineering Manager”, current focus “Coordinating the private beta”, primary **Call** button.
- Tabs: Long-term memory, Job description, **Tools** (active), Chat history, Computer.
- Section “Tools Samantha can use”, subtitle “Only apps you connected appear here. Switch one on to let Samantha work in it through **MCP**.”; button **+ Connect more tools**.
- Tool cards (icon, name, state text, toggle): GitHub (No access), Slack (Allowed), Gmail (Allowed), Google Calendar (Allowed), Notion (Allowed), Linear (Allowed), Figma (No access), Sentry (No access), Google Drive (No access), Vercel (No access). Enabled cards get a purple border.
**4. Interaction:** toggle on/off per app; connect new apps (goes to org-level Tools page 🟡).
**5. Implied 🟡:** two-level model — **org connects apps once** (Tools page), **each employee is granted a subset**. Tool execution uses the **Model Context Protocol**.
**6. Missing 🔵:** granular scopes per tool (read vs write, specific channels/repos), “require approval” per action, last-used timestamp, per-tool usage/cost, error state for expired connections.

---

### Screenshot 7 — Profile → Chat history tab

**1. Module:** Conversation log for one employee.
**2. Purpose:** Review every call/chat; reset context.
**3. Functionality observed 🟢**
- Section “Conversations with Samantha”; subtitle “Every call and chat is saved here. Archive to give Samantha a fresh start; archived chats stay readable.”; button **Archive chat history**.
- Rows (collapsible, chevron): date/time (“Fri 20 Nov, 13:43”), meta (“14 messages · with Bob”, “10 messages · 1 tickets · with Bob”, “25 messages”, “9 messages · with John”), first user utterance as preview.
**4. Interaction:** expand a row to read transcript 🟡; archive all.
**5. Implied 🟡:** archiving removes conversations from the employee’s **active context** (short-term memory) without deleting them — distinct from long-term memory.
**6. Missing 🔵:** search, filter (calls vs chats, with whom), AI summary per conversation, link to tickets created, playback of audio (if recorded), export.

---

### Screenshot 8 — Profile → Job description tab

**1. Module:** Job description (role definition / system instructions) editor.
**2. Purpose:** Define the employee’s mission and responsibilities in human language — this is effectively the agent’s role prompt.
**3. Functionality observed 🟢**
- Toolbar: **B**, *I*, H2, bulleted list, hint “Write directly · select text to refine with AI”, toggle **</> Markdown**.
- Content: “Engineering Manager” (H1), “Mission — Coordinating the private beta.”, “Responsibilities — Coordinate engineering delivery, dependencies and launch readiness. / Agree priorities with Aemal and delegate clear outcomes to the team. / Escalate blockers early and keep owner updates brief and actionable.” (cut off below).
**4. Interaction:** WYSIWYG editing, switch to raw Markdown, select text → AI rewrite.
**5. Implied 🟡:** versions + approval (from screenshot 4’s memory “approved job description version 2”); a separate **Job descriptions** library in the sidebar suggests templates reusable for hiring.
**6. Missing 🔵:** save/publish bar, version history & diff, approval status badge, structured sections (Boundaries, Escalation rules, KPIs, Tone), preview of “what the agent will receive”.

---

### Screenshot 9 — Profile → Computer tab

**1. Module:** Per-employee virtual computer.
**2. Purpose:** Give the employee its own sandboxed desktop to operate browsers/terminals autonomously, visible to the human.
**3. Functionality observed 🟢**
- Section “Samantha’s computer”; subtitle “Her own Ubuntu desktop with a browser and a terminal. Start **Relay** to let her work on it by herself.”
- Status “● Checking…”, button **Start computer** (disabled while checking).
- Large dark viewport with monitor icon and text “Samantha’s computer is off” (cut off).
**4. Interaction:** start/stop computer; watch the live desktop 🟡; “Relay” appears to be the name of the autonomous-operation mode 🟡.
**5. Missing 🔵:** stop / restart, take-over (human controls the mouse), pause agent, live action feed beside the viewport, session recordings, resource/cost indicator, idle auto-shutdown notice, error state (“failed to start”).

---

## 3. Visual design language (extracted)

Values are **estimates from compressed video frames**; validate with the design team.

| Token | Observation | Proposed value 🔵 |
|---|---|---|
| Canvas background | Warm off-white | `#F7F6F3` |
| Surface / cards | White, very soft shadow, large radius | `#FFFFFF`, radius 16–20 px, shadow `0 1px 2px rgba(16,16,32,.04), 0 8px 24px rgba(16,16,32,.04)` |
| Primary | Violet/purple (buttons, toggles, avatar rings, active nav) | `#7C5CFA` (hover `#6A48F0`) |
| Primary tint | Lavender (active nav pill, tab track, Call pills) | `#EFEBFF` / `#F5F2FF` |
| Text primary | Near-black | `#16161D` |
| Text secondary | Muted gray | `#6B6B78` |
| Border | Hairline | `#ECEAF2` |
| Destructive | Red (hang up, Confirm Rollback) | `#E5484D` |
| Typography | Neo-grotesk sans (Inter/Geist-like); headlines ~40 px bold, tight tracking; breadcrumbs 12 px uppercase, tracking ~0.12em | Inter or Geist |
| Icons | Thin outline (Lucide-style), 20 px in nav | `lucide-react` |
| Tabs | Pill tabs inside a tinted rounded track; active tab = white pill | — |
| Avatars | Circular photo with 2 px purple ring; grayscale when fired | — |
| Signature element | **Activity waveform** next to status text | Custom SVG component |
| Status dots | Filled purple (active), ring (idle) | — |
