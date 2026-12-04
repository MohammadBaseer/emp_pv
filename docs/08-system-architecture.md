# 08 — System Architecture

> **Today:** the diagram is the target design. The running system is the web app, one API process (which also runs the queue worker) and PostgreSQL. There is no Redis, BullMQ, Socket.IO or object storage yet: runs are queued in PostgreSQL and the board updates by polling.

## 1. High-level diagram

```mermaid
flowchart LR
  subgraph Client
    WEB["Next.js web app<br/>(React, TanStack Query,<br/>Socket.IO client, LiveKit client)"]
  end

  subgraph Edge
    CDN["CDN / WAF"]
  end

  subgraph Core["Core services (containers)"]
    API["Express API<br/>REST /api/v1 + webhooks"]
    WS["Socket.IO gateway<br/>(Redis adapter)"]
    WRK["Workers (BullMQ)<br/>agent runs · memory · indexing<br/>workflows · notifications · rollback"]
    VOICE["Voice agent workers<br/>(LiveKit Agents)"]
    SCHED["Scheduler<br/>(repeatable jobs / cron)"]
  end

  subgraph Agent["Agent runtime (library used by workers & voice)"]
    PC["Prompt compiler"]
    LOOP["Agent loop"]
    POL["Policy engine<br/>(grants, scopes, approvals, budgets)"]
    TR["Tool registry<br/>(platform tools + MCP tools)"]
    LLMGW["LLM gateway<br/>(routing, retries, cost)"]
  end

  subgraph Data
    PG[("PostgreSQL<br/>+ pgvector + RLS")]
    RD[("Redis<br/>queues · pub/sub · rate limits")]
    S3[("Object storage<br/>S3/R2")]
  end

  subgraph External
    LLM["LLM providers<br/>(Anthropic, OpenAI…)"]
    STT["STT / TTS"]
    LK["LiveKit (WebRTC SFU)"]
    MCP["MCP servers<br/>(GitHub, Slack, Notion,<br/>Linear, Gmail, Sentry…)"]
    SBX["Sandbox computers<br/>(E2B / Firecracker:<br/>Ubuntu + browser + terminal)"]
    MAIL["Email (SES/Resend)"]
  end

  WEB --> CDN --> API
  WEB <-->|websocket| WS
  WEB <-->|WebRTC audio/video| LK
  API --> PG
  API --> RD
  API --> S3
  API -->|enqueue| RD
  RD --> WRK
  SCHED --> RD
  WRK --> Agent
  VOICE --> Agent
  VOICE <--> LK
  VOICE --> STT
  Agent --> LLMGW --> LLM
  TR --> MCP
  TR --> SBX
  WRK --> PG
  WRK --> S3
  WRK -->|publish events| RD --> WS
  WRK --> MAIL
  MCP -->|webhooks| API
  WEB -->|noVNC stream via signed URL| SBX
```

## 2. Component responsibilities

| Component | Responsibilities | Scales by |
|---|---|---|
| **Next.js web** | UI, SSR shells, auth pages; reads via API | Requests (stateless) |
| **Express API** | Auth/session, RBAC, CRUD, validation, OAuth callbacks, inbound webhooks, presigned uploads, enqueuing jobs, approvals decisions | CPU / requests (stateless) |
| **Socket.IO gateway** | Authenticated sockets; rooms `org:{id}`, `project:{id}`, `conversation:{id}`, `task:{id}`, `user:{id}`; fans out events from Redis | Connections |
| **Workers** | Execute agent runs step-by-step, memory extraction, knowledge indexing, workflow steps, notifications, compensations (rollback). Idempotent jobs | Queue depth per queue |
| **Voice agent workers** | One process/session per active call: STT → agent runtime (low-latency mode) → TTS; multi-participant orchestration in a LiveKit room | Concurrent calls |
| **Scheduler** | BullMQ repeatable jobs from `schedules` table; reconciled on startup | Single leader |
| **Agent runtime** | Shared TS library: compile prompt, loop, call LLM, check policy, execute tools, persist steps, emit events | Embedded |
| **Sandbox computers** | Isolated VM/container per employee session; exposes control API (screenshot, mouse, keyboard, shell) + VNC stream | Running sessions |

## 3. Main runtime flows

### 3.1 Task run (asynchronous)
1. API `POST /tasks/:id/runs` (or assignment) → insert `task_runs(status=queued)` → enqueue `agent-run` job `{runId}`.
2. Worker loads run, employee, JD version, grants, budget; compiles prompt; enters **agent loop**.
3. Each step is persisted to `run_steps` **before** and **after** execution (write-ahead), and published to Redis → Socket.IO → UI timeline.
4. If policy requires approval → create `approvals` row, set run `waiting_approval`, **end the job** (no worker blocked). On decision, API re-enqueues the run with the decision; the loop resumes from persisted state.
5. On completion: deliverables saved, task → `needs_review`/`done`, memory-extraction job enqueued, usage recorded.

### 3.2 Chat (synchronous-ish streaming)
API receives message → creates `messages` row → enqueues *interactive* run on a high-priority queue → worker streams tokens through Socket.IO to `conversation:{id}`. (SSE from API is a valid alternative for simple 1:1 chat.)

### 3.3 Voice call
Client asks API for a LiveKit token → API creates `conversations(type=call)` and dispatches a voice agent for the employee → voice worker joins the room. Transcript segments are saved as `messages`. Tool calls in calls go through the same policy engine; long actions are delegated as tasks so the voice turn stays fast. `add_participant` dispatches another employee’s voice agent into the same room.

### 3.4 Integration events
Provider webhook → API verifies signature → normalizes into `integration_events` → workflow trigger matcher enqueues workflow runs.

## 4. Multi-tenancy model

- Every tenant-owned row carries `organization_id` (and `project_id` where relevant).
- API sets `SET LOCAL app.org_id = '<uuid>'` inside each transaction; **RLS policies** restrict rows to that org. Workers do the same per job.
- Redis keys and S3 object keys are prefixed `org/{orgId}/…`.
- Socket rooms are joined only after the server checks membership.

## 5. Environments

| Env | Purpose |
|---|---|
| Local | No Docker. Postgres+pgvector and Redis as hosted development instances or native installs; object storage, LiveKit and email as hosted development accounts |
| Preview | Per-PR web + API against a branched DB (Neon branching) |
| Staging | Production-like, synthetic data, LLM eval suite runs nightly |
| Production | Multi-AZ; separate sandbox account/VPC |

## 6. Non-functional targets (🔵 initial SLOs)

| Metric | Target |
|---|---|
| API p95 latency (CRUD) | < 200 ms |
| Chat first token | < 1.5 s |
| Voice response latency (end of user speech → start of audio) | < 1 s typical |
| Realtime event fan-out | < 500 ms |
| Availability (API) | 99.9 % |
| Run step durability | No lost steps on worker crash (resume from last persisted step) |
