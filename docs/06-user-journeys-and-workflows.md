# 06 — User Journeys & Workflow Diagrams

Diagrams use Mermaid (renders on GitHub, GitLab, Notion, VS Code with a Mermaid extension).

## J1. First-run onboarding → first delegated task

```mermaid
journey
  title Owner's first 15 minutes
  section Setup
    Sign up & verify email: 4: Owner
    Name organization & first project: 5: Owner
    Connect Slack and GitHub (OAuth): 3: Owner
  section Hire
    Pick Engineering Manager template: 5: Owner
    Edit job description with AI refine: 4: Owner
    Grant tools, set autonomy & budget: 4: Owner
    Approve & hire: 5: Owner
  section First work
    Call the manager, describe the goal: 5: Owner
    Manager creates tickets on Kanban: 5: Owner, Manager
    Review first deliverable, approve: 4: Owner
```

## J2. Hiring an AI employee (with job-description approval)

```mermaid
flowchart LR
  A[Hire employee] --> B[Choose role template]
  B --> C[Identity: name, avatar, voice]
  C --> D[Job description draft]
  D -->|AI refine| D
  D --> E[Reports to / subagents]
  E --> F[Tool grants & scopes]
  F --> G[Knowledge sources]
  G --> H[Autonomy & budget]
  H --> I{Reviewer is Owner/Admin?}
  I -- yes --> J[Approve & hire]
  I -- no --> K[Submit for approval] --> L[Approver notified] --> J
  J --> M[JD version N = approved]
  M --> N[Employee status = active]
  N --> O["System memory: Joined after X approved JD vN"]
  O --> P[Node appears on org chart]
```

## J3. Delegating via a call (reference behaviour + recommendation)

```mermaid
sequenceDiagram
  actor U as Owner
  participant UI as Web app
  participant RT as Realtime voice gateway
  participant M as Samantha (Manager agent)
  participant B as Bob (Fullstack agent)
  participant API as Core API
  U->>UI: Click "Call" on Samantha
  UI->>RT: Join room (conversationId, token)
  RT->>M: Start voice session
  M-->>U: "Hey Aemal! How is it going?"
  U->>M: "Can you put Bob on the call?"
  M->>API: tool add_participant(Bob)
  API->>RT: Bob joins room
  B-->>U: "Bob here, ready to help with portal UI and API"
  U->>B: Describes the feature
  B->>API: tool create_task(...)
  API-->>UI: realtime: task.created (chip in transcript)
  U->>UI: Hang up
  API->>API: Summarize call, propose memories
  UI-->>U: Call summary (tickets, decisions, memories to keep)
```

## J4. Task execution lifecycle

```mermaid
stateDiagram-v2
  [*] --> Backlog
  Backlog --> ToDo: assigned / prioritized
  ToDo --> InProgress: run started (worker)
  InProgress --> WaitingApproval: risky action requested
  WaitingApproval --> InProgress: approved / edited
  WaitingApproval --> InProgress: rejected → agent re-plans
  InProgress --> Blocked: missing info / tool error after retries
  Blocked --> InProgress: human replies / reconnects tool
  InProgress --> NeedsReview: deliverable ready
  NeedsReview --> Done: accepted
  NeedsReview --> InProgress: changes requested
  InProgress --> Failed: unrecoverable / budget hit
  Failed --> ToDo: retry / reassign
  Done --> [*]
```

## J5. Human-in-the-loop approval

```mermaid
sequenceDiagram
  participant A as Agent runtime
  participant P as Policy engine
  participant DB as Postgres
  participant N as Notifier
  actor H as Approver
  A->>P: propose tool call (gmail.send, payload)
  P->>P: check grant, scope, approval rule, risk
  alt allowed without approval
    P-->>A: allow → execute
  else approval required
    P->>DB: insert approval (pending), run → waiting
    P->>N: notify (in-app, Slack, email)
    H->>DB: approve / edit & approve / reject
    DB-->>A: resume run with decision (job re-enqueued)
  end
```

## J6. Firing and rehiring

```mermaid
flowchart TD
  F[Fire employee] --> C1{Open tasks?}
  C1 -- yes --> R[Reassign dialog] --> X
  C1 -- no --> X[Confirm]
  X --> S1[Status = fired]
  S1 --> S2[Cancel queued runs, stop computer]
  S2 --> S3[Revoke employee tool grants]
  S3 --> S4[Hide from org chart, disable calls]
  S4 --> S5[Keep memory & history read-only]
  S5 --> RH[Rehire] --> Q[Choose manager & restore grants] --> A[Status = active]
```

## J7. Scheduled workflow (recurring task)

```mermaid
flowchart LR
  T["Trigger: cron Mon 09:00"] --> S1["Step 1: Samantha — compile sprint status (Linear, GitHub)"]
  S1 --> S2{"Any blockers?"}
  S2 -- yes --> S3["Step 2: Create task for owner + notify"]
  S2 -- no --> S4["Step 3: Post summary to #eng (Slack)"]
  S3 --> S4
  S4 --> E["Run complete → history, cost logged"]
  S1 -. error .-> RT["Retry 3× exp. backoff"] -. still failing .-> NF["Mark failed, notify owner"]
```

## J8. Rollback of an activity (pattern from screenshot 1)

```mermaid
sequenceDiagram
  actor U as User
  participant UI
  participant API
  participant W as Worker
  participant T as Tool / App
  U->>UI: Click "Rollback" on activity
  UI->>U: Confirm dialog (lists changes to revert)
  U->>UI: Confirm Rollback
  UI->>API: POST /activities/:id/rollback
  API->>W: enqueue compensation job
  loop each action in reverse order
    W->>T: compensating call (e.g. delete uploaded doc)
  end
  W->>API: result (full / partial / failed)
  API-->>UI: realtime update + toast
```

## J9. Memory learning loop

```mermaid
flowchart LR
  C[Conversation / task ends] --> X[Extractor LLM: candidate memories]
  X --> D{Duplicate or conflicting?}
  D -- duplicate --> M[Merge / bump recency]
  D -- conflict --> U[Update older memory, keep history]
  D -- new --> P[Proposed memory]
  P --> R{Auto-accept policy?}
  R -- yes --> A[Active memory]
  R -- no --> H[User Keep / Discard in profile]
  H --> A
  A --> E[Embedded in pgvector → retrieved in future prompts]
```
