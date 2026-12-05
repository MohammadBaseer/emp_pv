# 09 — Database Schema & ER Diagram (PostgreSQL)

Conventions: `uuid` primary keys (`gen_random_uuid()` or UUIDv7 from the app), `timestamptz` everywhere, `created_at/updated_at` on all tables (omitted below for brevity unless meaningful), soft-delete via `deleted_at` where users expect recovery, `organization_id` on every tenant row with **RLS**. Extensions: `pgcrypto`, `vector`, `pg_trgm`, `citext`.

## Built so far

The schema in `packages/db/src/schema.ts` and its migrations are the source of truth; the DDL below is the target design and differs in places.

| Area | Tables |
|---|---|
| Login (Better Auth, global) | `users`, `sessions`, `accounts`, `verifications` |
| Tenancy | `organizations`, `memberships`, `projects`, `invitations`, `audit_log` (append-only) |
| Employees and work | `job_descriptions`, `job_description_versions`, `ai_employees`, `tasks`, `task_comments`, `task_runs`, `run_jobs`, `approvals`, `usage_records` |
| GitHub | `github_app`, `github_connections`, `github_repositories`, `github_access` |
| Platform | `platform_admins`, `admin_audit_log` (append-only), `platform_invitations` (invitations to start an organization) |

## 1. ER diagram (core)

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : has
  ORGANIZATIONS ||--o{ TEAMS : has
  TEAMS ||--o{ TEAM_MEMBERS : has
  ORGANIZATIONS ||--o{ PROJECTS : has
  PROJECTS ||--o{ SPRINTS : has
  PROJECTS ||--o{ AI_EMPLOYEES : staffs
  AI_EMPLOYEES ||--o{ AI_EMPLOYEES : "manages / parent of"
  EMPLOYEE_ROLES ||--o{ JOB_DESCRIPTIONS : templates
  JOB_DESCRIPTIONS ||--o{ JOB_DESCRIPTION_VERSIONS : versions
  AI_EMPLOYEES }o--|| JOB_DESCRIPTION_VERSIONS : "runs on"
  ORGANIZATIONS ||--o{ INTEGRATIONS : connects
  INTEGRATIONS ||--o{ TOOLS : exposes
  AI_EMPLOYEES ||--o{ EMPLOYEE_TOOL_GRANTS : granted
  INTEGRATIONS ||--o{ EMPLOYEE_TOOL_GRANTS : "scoped by"
  PROJECTS ||--o{ TASKS : contains
  TASKS ||--o{ TASKS : subtasks
  TASKS ||--o{ TASK_RUNS : executed_by
  TASK_RUNS ||--o{ RUN_STEPS : logs
  RUN_STEPS ||--o| APPROVALS : may_require
  RUN_STEPS ||--o{ ACTIVITIES : produces
  PROJECTS ||--o{ CONVERSATIONS : has
  CONVERSATIONS ||--o{ CONVERSATION_PARTICIPANTS : includes
  CONVERSATIONS ||--o{ MESSAGES : contains
  AI_EMPLOYEES ||--o{ MEMORIES : remembers
  PROJECTS ||--o{ KNOWLEDGE_SOURCES : has
  KNOWLEDGE_SOURCES ||--o{ KNOWLEDGE_DOCUMENTS : contains
  KNOWLEDGE_DOCUMENTS ||--o{ DOCUMENT_CHUNKS : split_into
  PROJECTS ||--o{ WORKFLOWS : automates
  WORKFLOWS ||--o{ WORKFLOW_VERSIONS : versions
  WORKFLOWS ||--o{ WORKFLOW_RUNS : runs
  WORKFLOW_RUNS ||--o{ WORKFLOW_STEP_RUNS : steps
  AI_EMPLOYEES ||--o| COMPUTERS : uses
  USERS ||--o{ NOTIFICATIONS : receives
  ORGANIZATIONS ||--o{ AUDIT_LOGS : records
  ORGANIZATIONS ||--o{ USAGE_RECORDS : meters
  ORGANIZATIONS ||--o{ BUDGETS : limits
```

## 2. Enums

```sql
CREATE TYPE org_role            AS ENUM ('owner','admin','member','viewer');
CREATE TYPE employee_status     AS ENUM ('draft','pending_approval','active','paused','fired');
CREATE TYPE employee_kind       AS ENUM ('teammate','subagent');
CREATE TYPE autonomy_level      AS ENUM ('suggest','ask_before_external','act_and_report');
CREATE TYPE jd_status           AS ENUM ('draft','pending_approval','approved','rejected','superseded');
CREATE TYPE task_status         AS ENUM ('backlog','todo','in_progress','waiting_approval','blocked','needs_review','done','failed','cancelled');
CREATE TYPE task_priority       AS ENUM ('none','low','medium','high','urgent');
CREATE TYPE run_status          AS ENUM ('queued','running','waiting_approval','waiting_input','succeeded','failed','cancelled','budget_exceeded');
CREATE TYPE step_type           AS ENUM ('plan','llm_call','tool_call','message','delegate','approval','memory_write','result','error');
CREATE TYPE approval_status     AS ENUM ('pending','approved','edited_approved','rejected','expired');
CREATE TYPE approval_rule       AS ENUM ('never','writes','always');
CREATE TYPE conversation_type   AS ENUM ('chat','call','team_call','agent_to_agent','task_thread');
CREATE TYPE participant_kind    AS ENUM ('user','employee');
CREATE TYPE memory_type         AS ENUM ('preference','fact','procedure','relationship','event');
CREATE TYPE memory_status       AS ENUM ('proposed','active','archived');
CREATE TYPE integration_status  AS ENUM ('connected','needs_reauth','error','disconnected');
CREATE TYPE computer_status     AS ENUM ('off','starting','running','stopping','error');
CREATE TYPE rollback_state      AS ENUM ('not_supported','available','in_progress','rolled_back','partial','failed');
```

## 3. Tables (DDL, abridged to important columns)

### 3.1 Identity & tenancy

```sql
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext UNIQUE NOT NULL,
  name text, avatar_url text,
  email_verified_at timestamptz, two_factor_enabled boolean DEFAULT false,
  created_at timestamptz DEFAULT now()
);
-- sessions / accounts / verification tables are managed by Better Auth.

CREATE TABLE organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL, slug citext UNIQUE NOT NULL,
  plan text NOT NULL DEFAULT 'starter',
  settings jsonb NOT NULL DEFAULT '{}',        -- allowed models, retention, default autonomy
  created_at timestamptz DEFAULT now()
);

CREATE TABLE memberships (
  organization_id uuid REFERENCES organizations ON DELETE CASCADE,
  user_id uuid REFERENCES users ON DELETE CASCADE,
  role org_role NOT NULL DEFAULT 'member',
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  email citext NOT NULL, role org_role NOT NULL,
  token_hash text NOT NULL, expires_at timestamptz NOT NULL, accepted_at timestamptz
);

CREATE TABLE teams (               -- human teams, used for access scoping
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name text NOT NULL
);
CREATE TABLE team_members (team_id uuid REFERENCES teams ON DELETE CASCADE, user_id uuid REFERENCES users ON DELETE CASCADE, PRIMARY KEY (team_id,user_id));

CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations ON DELETE CASCADE,
  name text NOT NULL, key text NOT NULL,       -- e.g. 'ATL' for ticket ids
  icon text, brief_md text,                    -- "Project brief"
  team_label text DEFAULT 'Your team',         -- "YOUR ENGINEERING TEAM"
  archived_at timestamptz,
  UNIQUE (organization_id, key)
);
CREATE TABLE project_access (project_id uuid REFERENCES projects ON DELETE CASCADE, team_id uuid REFERENCES teams ON DELETE CASCADE, PRIMARY KEY (project_id, team_id));

CREATE TABLE sprints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL, project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  number int NOT NULL, name text, goal text, starts_on date, ends_on date, is_active boolean DEFAULT false
);
```

### 3.2 AI employees, roles, job descriptions

```sql
CREATE TABLE employee_roles (            -- templates: platform-global (organization_id NULL) or org-custom
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations ON DELETE CASCADE,
  slug text NOT NULL, title text NOT NULL, category text,
  default_jd_md text NOT NULL,
  suggested_tools text[] DEFAULT '{}', default_autonomy autonomy_level DEFAULT 'ask_before_external'
);

CREATE TABLE job_descriptions (          -- library item ("Job descriptions" page)
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL, project_id uuid REFERENCES projects ON DELETE CASCADE,
  role_id uuid REFERENCES employee_roles,
  title text NOT NULL,
  current_version_id uuid                -- FK added after versions table
);

CREATE TABLE job_description_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  job_description_id uuid NOT NULL REFERENCES job_descriptions ON DELETE CASCADE,
  version int NOT NULL,
  content_md text NOT NULL,              -- Mission, Responsibilities, Boundaries, Escalation…
  structured jsonb DEFAULT '{}',         -- parsed sections for the prompt compiler
  status jd_status NOT NULL DEFAULT 'draft',
  authored_by uuid REFERENCES users, approved_by uuid REFERENCES users, approved_at timestamptz,
  UNIQUE (job_description_id, version)
);

CREATE TABLE ai_employees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL, project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  kind employee_kind NOT NULL DEFAULT 'teammate',
  name text NOT NULL, title text NOT NULL, specialty text,     -- subagent label e.g. 'Frontend'
  avatar_url text, voice_id text,
  current_focus text,                                         -- "Coordinating the private beta"
  manager_id uuid REFERENCES ai_employees,                    -- reporting line (teammate→teammate)
  parent_id uuid REFERENCES ai_employees,                     -- subagent → owner teammate
  job_description_id uuid REFERENCES job_descriptions,
  jd_version_id uuid REFERENCES job_description_versions,     -- pinned approved version
  status employee_status NOT NULL DEFAULT 'draft',
  callable boolean NOT NULL DEFAULT true,                     -- "voice-enabled"
  autonomy autonomy_level NOT NULL DEFAULT 'ask_before_external',
  model text NOT NULL DEFAULT 'default', model_settings jsonb DEFAULT '{}',
  monthly_budget_cents int,
  presence text DEFAULT 'idle',            -- idle|working|coordinating|waiting  (cached; truth in runs)
  last_worked_at timestamptz,
  hired_at timestamptz, fired_at timestamptz, paused_at timestamptz,
  position int DEFAULT 0,                  -- order on org chart
  CHECK (kind <> 'subagent' OR parent_id IS NOT NULL)
);
CREATE INDEX ON ai_employees (project_id, status);
```

### 3.3 Integrations, tools, permissions

```sql
CREATE TABLE integrations (                     -- an org's connection to an app or MCP server
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  provider text NOT NULL,                       -- 'github','slack','gmail','notion','custom_mcp'…
  display_name text NOT NULL,
  mcp_url text, transport text,                 -- 'streamable_http' | 'stdio' (internal) 
  status integration_status NOT NULL DEFAULT 'connected',
  connected_by uuid REFERENCES users, external_account text,
  scopes text[] DEFAULT '{}',
  last_error text, last_checked_at timestamptz
);
CREATE TABLE integration_credentials (          -- separate table, tighter grants
  integration_id uuid PRIMARY KEY REFERENCES integrations ON DELETE CASCADE,
  organization_id uuid NOT NULL,
  encrypted_payload bytea NOT NULL,             -- envelope-encrypted (KMS data key)
  key_id text NOT NULL, expires_at timestamptz
);
CREATE TABLE project_integrations (project_id uuid REFERENCES projects ON DELETE CASCADE, integration_id uuid REFERENCES integrations ON DELETE CASCADE, PRIMARY KEY(project_id,integration_id));

CREATE TABLE tools (                            -- discovered MCP tools + platform tools
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,                         -- NULL for built-in platform tools
  integration_id uuid REFERENCES integrations ON DELETE CASCADE,
  name text NOT NULL,                           -- 'slack.post_message'
  description text, input_schema jsonb NOT NULL,
  effect text NOT NULL DEFAULT 'write',         -- 'read' | 'write' | 'destructive'
  compensation text,                            -- name of rollback handler, NULL if not reversible
  UNIQUE (integration_id, name)
);

CREATE TABLE employee_tool_grants (            -- the toggles on the Tools tab
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  employee_id uuid NOT NULL REFERENCES ai_employees ON DELETE CASCADE,
  integration_id uuid NOT NULL REFERENCES integrations ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  allowed_tools text[],                         -- NULL = all read tools + listed write tools
  resource_filters jsonb DEFAULT '{}',          -- {"repos":["org/portal"],"channels":["#eng"]}
  approval approval_rule NOT NULL DEFAULT 'writes',
  last_used_at timestamptz,
  UNIQUE (employee_id, integration_id)
);

CREATE TABLE collaboration_edges (             -- which employees may talk/delegate to which
  organization_id uuid NOT NULL,
  from_employee_id uuid REFERENCES ai_employees ON DELETE CASCADE,
  to_employee_id uuid REFERENCES ai_employees ON DELETE CASCADE,
  can_delegate boolean DEFAULT true, can_message boolean DEFAULT true,
  PRIMARY KEY (from_employee_id, to_employee_id)
);
-- manager/parent edges are implicit; this table holds extra peer permissions.
```

### 3.4 Work: tasks, runs, steps, approvals, activities

```sql
CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL, project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  number int NOT NULL,                                  -- ATL-42
  parent_task_id uuid REFERENCES tasks ON DELETE CASCADE,
  sprint_id uuid REFERENCES sprints,
  title text NOT NULL, description_md text,
  status task_status NOT NULL DEFAULT 'backlog',
  priority task_priority NOT NULL DEFAULT 'none',
  assignee_employee_id uuid REFERENCES ai_employees,
  assignee_user_id uuid REFERENCES users,
  created_by_user_id uuid REFERENCES users, created_by_employee_id uuid REFERENCES ai_employees,
  source text DEFAULT 'manual',                         -- manual|call|chat|workflow|api|feedback
  source_conversation_id uuid,
  due_at timestamptz, labels text[] DEFAULT '{}',
  sort_order double precision NOT NULL DEFAULT 0,       -- Kanban ordering (fractional)
  completed_at timestamptz,
  UNIQUE (project_id, number),
  CHECK (NOT (assignee_employee_id IS NOT NULL AND assignee_user_id IS NOT NULL))
);
CREATE INDEX ON tasks (project_id, status, sort_order);

CREATE TABLE task_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  task_id uuid NOT NULL REFERENCES tasks ON DELETE CASCADE,
  author_user_id uuid REFERENCES users, author_employee_id uuid REFERENCES ai_employees,
  body_md text NOT NULL, created_at timestamptz DEFAULT now()
);

CREATE TABLE task_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  task_id uuid REFERENCES tasks ON DELETE CASCADE,          -- NULL for chat-only runs
  conversation_id uuid,                                     -- for interactive runs
  workflow_step_run_id uuid,
  employee_id uuid NOT NULL REFERENCES ai_employees,
  parent_run_id uuid REFERENCES task_runs,                  -- delegation tree
  attempt int NOT NULL DEFAULT 1,
  status run_status NOT NULL DEFAULT 'queued',
  plan jsonb,                                               -- current plan (checklist)
  state jsonb NOT NULL DEFAULT '{}',                        -- resumable loop state
  result_summary text, error text,
  input_tokens int DEFAULT 0, output_tokens int DEFAULT 0, cost_cents numeric(12,4) DEFAULT 0,
  started_at timestamptz, finished_at timestamptz
);
CREATE INDEX ON task_runs (employee_id, status);

CREATE TABLE run_steps (                                    -- the "execution log"
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  run_id uuid NOT NULL REFERENCES task_runs ON DELETE CASCADE,
  seq int NOT NULL,
  type step_type NOT NULL,
  tool_id uuid REFERENCES tools, tool_name text,
  input jsonb, output jsonb,                                -- redacted per policy
  status text NOT NULL DEFAULT 'started',                   -- started|succeeded|failed|skipped
  idempotency_key text,
  duration_ms int, tokens int, cost_cents numeric(12,4),
  created_at timestamptz DEFAULT now(),
  UNIQUE (run_id, seq)
);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL, run_id uuid NOT NULL REFERENCES task_runs ON DELETE CASCADE,
  step_id uuid NOT NULL REFERENCES run_steps,
  employee_id uuid NOT NULL REFERENCES ai_employees,
  action_summary text NOT NULL,                             -- "Send email to client@acme.com"
  payload jsonb NOT NULL, edited_payload jsonb,
  risk text DEFAULT 'medium', reason text,
  status approval_status NOT NULL DEFAULT 'pending',
  decided_by uuid REFERENCES users, decided_at timestamptz, decision_note text,
  expires_at timestamptz
);
CREATE INDEX ON approvals (project_id, status);

CREATE TABLE activities (                                   -- user-facing activity feed + rollback
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid, employee_id uuid REFERENCES ai_employees,
  run_id uuid REFERENCES task_runs, step_id uuid REFERENCES run_steps,
  verb text NOT NULL, summary text NOT NULL,                 -- "uploaded 10 invoices to DATEV"
  target jsonb,                                              -- {"provider":"github","url":"…"}
  compensation jsonb,                                        -- data needed to undo
  rollback rollback_state NOT NULL DEFAULT 'not_supported',
  rolled_back_by uuid REFERENCES users, rolled_back_at timestamptz,
  created_at timestamptz DEFAULT now()
);
```

### 3.5 Conversations & messages

Built so far: only `chat_messages` (one private text chat per person and employee). The design below is the later target.

```sql
CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  type conversation_type NOT NULL,
  title text, summary text,
  started_by_user_id uuid REFERENCES users,
  livekit_room text, started_at timestamptz DEFAULT now(), ended_at timestamptz,
  message_count int DEFAULT 0, tickets_created int DEFAULT 0,
  archived_at timestamptz                                     -- "fresh start", still readable
);
CREATE TABLE conversation_participants (
  conversation_id uuid REFERENCES conversations ON DELETE CASCADE,
  kind participant_kind NOT NULL,
  user_id uuid REFERENCES users, employee_id uuid REFERENCES ai_employees,
  joined_at timestamptz DEFAULT now(), left_at timestamptz,
  archived_for_employee_at timestamptz                        -- per-employee archive
);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
  sender_kind participant_kind NOT NULL,
  sender_user_id uuid REFERENCES users, sender_employee_id uuid REFERENCES ai_employees,
  modality text NOT NULL DEFAULT 'text',                      -- text|voice_transcript|system|action
  content text NOT NULL, attachments jsonb DEFAULT '[]',
  run_id uuid REFERENCES task_runs,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX ON messages (conversation_id, created_at);
```

### 3.6 Memory & knowledge (pgvector)

Built so far: `memories` (without embeddings), and a simpler `knowledge_documents` (title and text per project, no sources or chunks yet). The design below is the later target.

```sql
CREATE TABLE memories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL,
  employee_id uuid REFERENCES ai_employees ON DELETE CASCADE,   -- NULL = project/team memory
  type memory_type NOT NULL DEFAULT 'fact',
  status memory_status NOT NULL DEFAULT 'active',
  content text NOT NULL,
  embedding vector(1536),
  importance smallint DEFAULT 3, pinned boolean DEFAULT false,
  source_kind text,                                              -- conversation|task|system|manual
  source_id uuid,
  supersedes_id uuid REFERENCES memories,
  created_by_user_id uuid REFERENCES users,
  created_at timestamptz DEFAULT now(), edited_at timestamptz, last_accessed_at timestamptz
);
CREATE INDEX ON memories USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON memories (employee_id, status);

CREATE TABLE knowledge_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  kind text NOT NULL,                       -- upload|url|notion|gdrive
  config jsonb, integration_id uuid REFERENCES integrations,
  status text NOT NULL DEFAULT 'queued', last_synced_at timestamptz,
  visibility text DEFAULT 'all_employees'   -- or 'selected'
);
CREATE TABLE knowledge_source_employees (source_id uuid REFERENCES knowledge_sources ON DELETE CASCADE, employee_id uuid REFERENCES ai_employees ON DELETE CASCADE, PRIMARY KEY(source_id, employee_id));

CREATE TABLE files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  storage_key text NOT NULL, filename text, mime_type text, size_bytes bigint, sha256 text,
  uploaded_by uuid REFERENCES users, created_at timestamptz DEFAULT now()
);
CREATE TABLE knowledge_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  source_id uuid NOT NULL REFERENCES knowledge_sources ON DELETE CASCADE,
  file_id uuid REFERENCES files, external_id text, title text, url text,
  checksum text, status text DEFAULT 'queued', error text
);
CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES knowledge_documents ON DELETE CASCADE,
  project_id uuid NOT NULL,
  seq int NOT NULL, content text NOT NULL, token_count int,
  metadata jsonb DEFAULT '{}',              -- headings, page, url anchor
  embedding vector(1536) NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
CREATE INDEX ON document_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON document_chunks USING gin (tsv);
```
> Embedding dimension depends on the chosen embedding model; keep it in one config constant and a migration.

### 3.7 Automation

```sql
CREATE TABLE workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
  name text NOT NULL, enabled boolean DEFAULT false, current_version_id uuid
);
CREATE TABLE workflow_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  workflow_id uuid NOT NULL REFERENCES workflows ON DELETE CASCADE,
  version int NOT NULL, definition jsonb NOT NULL,   -- {trigger:{…}, steps:[{id,type,config,onError}]}
  published_by uuid REFERENCES users, published_at timestamptz
);
CREATE TABLE workflow_triggers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  workflow_id uuid NOT NULL REFERENCES workflows ON DELETE CASCADE,
  kind text NOT NULL,                      -- cron|webhook|integration_event|task_event|manual
  cron text, timezone text, webhook_secret_hash text, event_filter jsonb,
  next_run_at timestamptz
);
CREATE TABLE workflow_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  workflow_id uuid NOT NULL REFERENCES workflows, version_id uuid NOT NULL REFERENCES workflow_versions,
  trigger_payload jsonb, status text NOT NULL DEFAULT 'queued',
  started_at timestamptz, finished_at timestamptz, cost_cents numeric(12,4) DEFAULT 0, error text
);
CREATE TABLE workflow_step_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  workflow_run_id uuid NOT NULL REFERENCES workflow_runs ON DELETE CASCADE,
  step_key text NOT NULL, attempt int DEFAULT 1, status text NOT NULL,
  input jsonb, output jsonb, error text, started_at timestamptz, finished_at timestamptz
);
CREATE TABLE integration_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  integration_id uuid REFERENCES integrations, event_type text, payload jsonb,
  received_at timestamptz DEFAULT now(), processed_at timestamptz, dedupe_key text UNIQUE
);
```

### 3.8 Computers, calendar, feedback

```sql
CREATE TABLE computers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  employee_id uuid NOT NULL UNIQUE REFERENCES ai_employees ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'e2b', image text NOT NULL DEFAULT 'ubuntu-desktop',
  sandbox_id text, status computer_status NOT NULL DEFAULT 'off',
  relay_enabled boolean DEFAULT false,               -- autonomous mode
  controlled_by_user_id uuid REFERENCES users,        -- human take-over
  started_at timestamptz, last_active_at timestamptz, idle_timeout_min int DEFAULT 15,
  usage_seconds_month int DEFAULT 0
);
CREATE TABLE computer_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  computer_id uuid NOT NULL REFERENCES computers ON DELETE CASCADE,
  run_id uuid REFERENCES task_runs, recording_file_id uuid REFERENCES files,
  started_at timestamptz, ended_at timestamptz
);

CREATE TABLE calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL, kind text NOT NULL,      -- meeting|deadline|scheduled_work|sprint
  title text NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz,
  employee_ids uuid[] DEFAULT '{}', task_id uuid REFERENCES tasks, workflow_id uuid REFERENCES workflows,
  external_event_id text
);

CREATE TABLE feedback_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  project_id uuid NOT NULL, source text NOT NULL,   -- form|slack|email|internal
  author text, body text NOT NULL, sentiment text, about_employee_id uuid REFERENCES ai_employees,
  status text DEFAULT 'new', task_id uuid REFERENCES tasks, created_at timestamptz DEFAULT now()
);
```

### 3.9 Notifications, audit, usage, budgets, API keys

```sql
CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  type text NOT NULL, title text NOT NULL, body text, link text,
  data jsonb, read_at timestamptz, created_at timestamptz DEFAULT now()
);
CREATE TABLE notification_preferences (user_id uuid, organization_id uuid, type text, in_app boolean DEFAULT true, email boolean DEFAULT true, slack boolean DEFAULT false, PRIMARY KEY(user_id, organization_id, type));

CREATE TABLE audit_logs (                          -- append-only (no UPDATE/DELETE grants)
  id bigserial PRIMARY KEY, organization_id uuid NOT NULL,
  actor_kind text NOT NULL,                        -- user|employee|system|api_key
  actor_id uuid, action text NOT NULL,             -- 'employee.fired','grant.updated','approval.approved'
  target_type text, target_id uuid,
  before jsonb, after jsonb, ip inet, user_agent text, request_id text,
  created_at timestamptz DEFAULT now()
);  -- partition by month (pg_partman) once large

CREATE TABLE usage_records (
  id bigserial PRIMARY KEY, organization_id uuid NOT NULL,
  project_id uuid, employee_id uuid, run_id uuid,
  meter text NOT NULL,                             -- llm_input_tokens|llm_output_tokens|voice_seconds|computer_seconds|embedding_tokens
  model text, quantity bigint NOT NULL, cost_cents numeric(12,4) NOT NULL,
  occurred_at timestamptz DEFAULT now()
);
CREATE INDEX ON usage_records (organization_id, occurred_at);

CREATE TABLE budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  scope text NOT NULL,                             -- org|project|employee
  scope_id uuid, period text NOT NULL DEFAULT 'month',
  limit_cents int NOT NULL, alert_thresholds int[] DEFAULT '{80,100}',
  hard_stop boolean DEFAULT true
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organization_id uuid NOT NULL,
  name text, prefix text NOT NULL, key_hash text NOT NULL, scopes text[] NOT NULL,
  created_by uuid REFERENCES users, last_used_at timestamptz, revoked_at timestamptz
);
```

## 4. Row-Level Security (pattern)

```sql
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON tasks
  USING (organization_id = current_setting('app.org_id')::uuid)
  WITH CHECK (organization_id = current_setting('app.org_id')::uuid);
-- Repeat for every tenant table (generate via migration helper).
-- App DB role has no BYPASSRLS; migrations use a separate owner role.
```

Every request/job runs inside `BEGIN; SET LOCAL app.org_id = $1; … COMMIT;` (Drizzle transaction wrapper).

## 5. Entity ↔ requested list mapping

| Requested entity | Table(s) |
|---|---|
| Users / Organizations / Teams | `users`, `organizations`, `memberships`, `teams`, `team_members` |
| AI Employees / Employee Roles | `ai_employees`, `employee_roles` |
| AI Instructions | `job_descriptions`, `job_description_versions` (+ `organizations.settings` policies) |
| Tasks / Workflows | `tasks`, `task_runs`, `workflows*` |
| Conversations / Messages | `conversations`, `conversation_participants`, `messages` |
| Knowledge Documents / Memory | `knowledge_*`, `document_chunks`, `memories` |
| Integrations / Tools / Permissions | `integrations`, `integration_credentials`, `tools`, `employee_tool_grants`, `collaboration_edges`, `memberships.role` |
| Execution Logs | `run_steps`, `activities`, `workflow_step_runs` |
| Notifications | `notifications`, `notification_preferences` |
