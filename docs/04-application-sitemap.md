# 04 — Application Sitemap

Legend: 🟢 page seen in screenshots · 🟡 page exists in nav but content unseen · 🔵 recommended new page.

```mermaid
flowchart TD
  ROOT["/"] --> AUTH["Auth (public)"]
  ROOT --> APP["App shell /p/:projectId"]
  ROOT --> ORGSET["Org settings /settings"]

  AUTH --> A1["/login 🔵"]
  AUTH --> A2["/signup 🔵"]
  AUTH --> A3["/forgot-password 🔵"]
  AUTH --> A4["/invite/:token 🔵"]
  AUTH --> A5["/onboarding 🔵"]

  APP --> D["Dashboard 🟡"]
  APP --> T["Your team 🟢"]
  APP --> K["Kanban 🟡"]
  APP --> F["Feedback 🟡"]
  APP --> C["Team calendar 🟡"]
  APP --> J["Job descriptions 🟡"]
  APP --> E["AI employees 🟢"]
  APP --> TL["Tools 🟡"]
  APP --> W["Workflows 🔵"]
  APP --> KB["Knowledge 🔵"]
  APP --> AP["Approvals 🔵"]
  APP --> AC["Activity 🔵"]
  APP --> PB["Project brief 🟡"]

  T --> CALL["Conversation panel 🟢 (overlay)"]
  K --> TD["Task drawer 🔵"]
  J --> JD["Job description editor / versions 🔵"]
  E --> HIRE["Hire wizard 🔵"]
  E --> PROF["Employee profile 🟢"]
  PROF --> P1["Long-term memory 🟢"]
  PROF --> P2["Job description 🟢"]
  PROF --> P3["Tools 🟢"]
  PROF --> P4["Chat history 🟢"]
  PROF --> P5["Computer 🟢"]
  PROF --> P6["Tasks 🔵"]
  PROF --> P7["Performance 🔵"]
  PROF --> P8["Settings 🔵"]
  W --> WE["Workflow editor 🔵"]
  W --> WR["Run detail 🔵"]

  ORGSET --> S1["Profile & preferences"]
  ORGSET --> S2["Members & roles"]
  ORGSET --> S3["Projects"]
  ORGSET --> S4["Billing & plan"]
  ORGSET --> S5["Usage & budgets"]
  ORGSET --> S6["Security (SSO, API keys)"]
  ORGSET --> S7["Audit log"]
  ORGSET --> S8["Notifications"]
  ORGSET --> S9["AI models & policies"]
```

## Route table (Next.js App Router)

Routes that exist today besides the project pages: `/login`, `/signup`, `/invite/[token]`, `/start` (opens or sets up a workspace), `/admin` (platform admin), `/p/[projectId]/members` and `/p/[projectId]/model`. A page existing does not mean it is connected to the API (see [13](13-development-roadmap.md)).

| Route | Page | Status |
|---|---|---|
| `/login`, `/signup`, `/forgot-password`, `/reset-password/[token]`, `/verify-email/[token]` | Auth | 🔵 |
| `/invite/[token]` | Accept invitation | 🔵 |
| `/onboarding` | Create org → first project → connect a tool → hire first employee | 🔵 |
| `/p/[projectId]` | Dashboard | 🟡 |
| `/p/[projectId]/team` | Your team (org chart) | 🟢 |
| `/p/[projectId]/team?call=[conversationId]` | Conversation panel (URL-addressable overlay) | 🟢 |
| `/p/[projectId]/kanban` and `/p/[projectId]/kanban?task=[taskId]` | Kanban + task drawer | 🟡/🔵 |
| `/p/[projectId]/feedback` | Feedback inbox | 🟡 |
| `/p/[projectId]/calendar` | Team calendar | 🟡 |
| `/p/[projectId]/job-descriptions` | Library | 🟡 |
| `/p/[projectId]/job-descriptions/[jdId]` | Editor + versions + approval | 🔵 |
| `/p/[projectId]/employees` | AI employees table | 🟢 |
| `/p/[projectId]/employees/new` | Hire wizard | 🔵 |
| `/p/[projectId]/employees/[employeeId]/{memory,job,tools,chats,computer,tasks,performance,settings}` | Profile tabs | 🟢/🔵 |
| `/p/[projectId]/tools` | Connected apps | 🟡 |
| `/p/[projectId]/workflows`, `/workflows/[id]`, `/workflows/[id]/runs/[runId]` | Automation | 🔵 |
| `/p/[projectId]/knowledge` | Knowledge base | 🔵 |
| `/p/[projectId]/approvals` | Approvals inbox | 🔵 |
| `/p/[projectId]/activity` | Activity log with rollback | 🔵 |
| `/p/[projectId]/brief` | Project brief | 🟡 |
| `/settings/*` | Org settings | 🔵 |

> **Navigation decision 🔵:** keep the reference’s 8 nav items in their order, then add a divider and “Workflows, Knowledge, Approvals (badge), Activity”. Settings sits in the account menu at the sidebar bottom (replacing “Presentation demo”). Tools stays project-level in nav but connections are stored org-wide and *enabled* per project.
