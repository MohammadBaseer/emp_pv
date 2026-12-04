# 07 — Recommended Technology Stack

**Fixed by you:** Next.js + React (TypeScript) · Node.js + Express (TypeScript) · PostgreSQL.

**Language rule:** all application, package, script and test code is TypeScript with `strict` enabled. No hand-written JavaScript source; compiled output (`.next/`, `dist/`) is not committed.
Everything else is chosen to fit those three and keep the number of moving parts small.

> **Today:** this is the recommended target. Differences so far: a PostgreSQL job queue instead of Redis and BullMQ, Google Gemini as the only model provider, and direct GitHub API calls instead of MCP.

## 1. Summary table

| Concern | Choice | Why it fits |
|---|---|---|
| Monorepo | **pnpm workspaces + Turborepo** | Share types/Zod schemas between Next.js, Express API, workers; cached builds |
| Frontend | **Next.js (App Router) + React + TypeScript** | Routing/layouts match the sidebar shell; Server Components for fast first paint; client components for realtime areas |
| UI kit | **Tailwind CSS + shadcn/ui (Radix) + lucide-react** | Reference look (soft cards, pill tabs, outline icons) is quick to reproduce; accessible primitives |
| Client data | **TanStack Query** + typed API client generated from OpenAPI (or `ts-rest`) | Caching, optimistic updates for Kanban/toggles |
| Client state | **Zustand** (call panel, UI prefs) | Small, no boilerplate |
| Forms | **React Hook Form + Zod** (schemas shared with API) | One validation source of truth |
| Rich text | **Tiptap** (Markdown in/out) | Matches the job-description editor (B/I/H2/list, Markdown toggle, AI-refine bubble menu) |
| Kanban DnD | **dnd-kit** | Accessible, performant |
| Org chart | **React Flow** (read-only layout via `elkjs`) or custom SVG tree | Handles 50+ nodes, zoom/pan |
| Charts | **Recharts** | Dashboard/usage charts |
| Backend | **Node.js 22 LTS + Express 5 + TypeScript** | Your requirement; mature middleware ecosystem |
| Validation | **Zod** (+ `zod-to-openapi`) | Shared schemas, generates OpenAPI docs |
| ORM / SQL | **Drizzle ORM** + drizzle-kit migrations | SQL-first, first-class Postgres features (pgvector, RLS, JSONB, enums), typed queries. *Alternative:* Prisma if the team prefers it (weaker for RLS/pgvector) |
| Database | **PostgreSQL 16+** (managed: AWS RDS / Neon / Supabase) | Relational core + JSONB for flexible payloads + RLS for tenant isolation |
| Vector store | **pgvector** (HNSW index) in the same Postgres | No extra database; transactional consistency with memories/docs; scales to millions of chunks. Move to a dedicated vector DB only if needed |
| Full-text search | Postgres `tsvector` + `pg_trgm` | Hybrid search with pgvector |
| Cache / queues | **Redis** (managed: Upstash/ElastiCache) | Rate limiting, presence, pub/sub, job queues |
| Background jobs | **BullMQ** | Agent runs, memory extraction, indexing, workflow steps, retries/backoff, repeatable (cron) jobs, flows (parent/child) |
| Workflow engine | **Own engine on BullMQ** (state in Postgres) | Steps are simple and agent-centric; upgrade path to **Temporal** if workflows become long-running & complex |
| Realtime | **Socket.IO** with Redis adapter | Live status, waveforms, run timelines, Kanban updates, notifications; rooms per org/project/conversation |
| Voice calls | **LiveKit** (Cloud or self-hosted) + LiveKit Agents (Node) with streaming STT/TTS (e.g. Deepgram + ElevenLabs/Cartesia) or a realtime speech model | WebRTC rooms naturally support multi-party calls (“put Bob on the call”), screen share tracks, low latency |
| Auth | **Better Auth** (TypeScript, runs inside Express, Postgres adapter) — email/password, Google OAuth, sessions, 2FA, organizations plugin. Enterprise SSO later via WorkOS | Self-hosted, data stays in your Postgres, works across Next.js + Express via httpOnly cookies |
| Authorization | Own **RBAC + policy layer** (CASL or custom) + Postgres **RLS** | Two layers: app checks + DB-enforced tenant isolation |
| LLM access | **Provider-agnostic LLM gateway** module wrapping official SDKs (Anthropic, OpenAI; Google optional), or the **Vercel AI SDK** core for unified streaming/tool calling | Swap models per employee/task, fallbacks, cost tracking in one place |
| Agent orchestration | **Custom agent runtime** (TypeScript) — explicit loop, tool registry, policy hooks, persisted state | Full control over approvals, budgets, audit and resumability (frameworks hide exactly what you need to control). Optional: LangGraph.js if the team wants graph abstractions |
| Tool protocol | **Model Context Protocol** via `@modelcontextprotocol/sdk` (client) | The reference explicitly uses MCP; huge ecosystem (GitHub, Slack, Notion, Linear, Sentry, Figma…) |
| OAuth token mgmt | Own encrypted token store; optionally **Nango** for 3rd-party OAuth + refresh | Many providers, refresh handling |
| Virtual computers | **E2B Desktop sandboxes** (managed) *or* self-hosted Firecracker images (Ubuntu + XFCE + Firefox + Xvfb + noVNC) on a separate cluster; computer-use capable model | Matches “Her own Ubuntu desktop with a browser and a terminal”; isolation from core infra |
| Browser automation (headless) | **Playwright** | Cheaper than full desktops for web-only tasks |
| File storage | **S3-compatible** (AWS S3 / Cloudflare R2 / a separate development bucket), presigned uploads | Attachments, knowledge files, call recordings, computer recordings |
| Document parsing | `unstructured` service or `pdf-parse`/`mammoth` + OCR fallback | Knowledge ingestion |
| Email | **Resend** or AWS SES + React Email | Invites, notifications |
| Logging | **pino** (JSON) → Grafana Loki / Datadog / Better Stack | Structured, fast |
| Tracing & metrics | **OpenTelemetry** (Node SDK) → Grafana Tempo/Prometheus or Datadog | Follow a request from UI → API → worker → LLM → tool |
| LLM observability | **Langfuse** (self-host or cloud) | Prompt/trace/cost per run, evals |
| Errors | **Sentry** (Next.js + Node) | Frontend & backend exceptions, release tracking |
| Product analytics | PostHog | Funnels (hire → first task), feature flags |
| Testing | Vitest, Supertest, Playwright E2E, a dedicated test database and Redis, LLM eval harness | See roadmap Phase 9 |
| CI/CD | GitHub Actions; preview environments per PR | |
| Hosting | Frontend: **Vercel** (or container). API + workers + voice agents: **containers on AWS ECS Fargate / Fly.io / Railway**, later Kubernetes. Postgres: RDS/Neon. Redis: ElastiCache/Upstash. Sandboxes: E2B or dedicated node pool | Independent scaling of web, API, workers and sandboxes |
| Secrets | AWS Secrets Manager / Doppler; KMS for envelope encryption of OAuth tokens | |
| IaC | Terraform (or Pulumi TS) | Reproducible environments |

## 2. Repository layout

```
/apps
  /web            Next.js (App Router) – UI only, calls API; no business logic
  /api            Express REST + Socket.IO gateway
  /worker         BullMQ processors: agent runs, memory, indexing, workflows, notifications
  /voice-agent    LiveKit Agents worker (voice sessions per employee)
/packages
  /db             Drizzle schema, migrations, RLS policies, seed
  /shared         Zod schemas, DTOs, enums, permission constants
  /agent-runtime  Agent loop, prompt compiler, tool registry, policy engine, LLM gateway
  /integrations   MCP client manager, OAuth providers, compensations (rollback)
  /ui             Design-system components (shadcn-based) + tokens
  /config         eslint, tsconfig, tailwind preset
/infra            Terraform, server images (incl. sandbox desktop image)
/docs             This blueprint
```

## 3. Why Next.js *and* Express (division of responsibilities)

- **Next.js** renders UI, handles routing and SSR of read-heavy pages (fetching from the API with the user’s cookie). No direct DB access — avoids two back ends with diverging rules.
- **Express** is the single source of truth for business logic, auth, permissions, and webhooks; it’s also where Socket.IO lives.
- Deploy both under one parent domain (`app.example.com`, `api.example.com`) so the session cookie (`Domain=.example.com; HttpOnly; Secure; SameSite=Lax`) works for both.

## 4. Key library alternatives considered

| Area | Chosen | Alternative | When to switch |
|---|---|---|---|
| ORM | Drizzle | Prisma | Team strongly prefers Prisma DX |
| Jobs | BullMQ | pg-boss (Postgres-only) | Want to avoid Redis entirely in very early MVP |
| Workflows | BullMQ engine | Temporal | Many multi-day workflows, complex compensation |
| Realtime | Socket.IO | Ably/Pusher (managed) | Don’t want to operate websockets |
| Vector | pgvector | Qdrant / Pinecone | > ~50M vectors or heavy filtering at low latency |
| Voice | LiveKit | OpenAI Realtime over WebRTC directly | 1:1 calls only, simplest MVP |
| Sandbox | E2B | Self-hosted Firecracker | Cost at scale, data-residency |
