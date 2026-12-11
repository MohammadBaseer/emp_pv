// First slice of docs/09-database-schema.md: identity and tenancy.
import { sql } from "drizzle-orm";
import { boolean, check, customType, date, doublePrecision, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid, bigint } from "drizzle-orm/pg-core";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();
const updatedAt = () => timestamptz("updated_at").notNull().defaultNow().$onUpdate(() => new Date());

export const orgRole = pgEnum("org_role", ["owner", "admin", "member", "viewer"]);

export const organizationStatus = pgEnum("organization_status", ["active", "suspended", "archived"]);
export const platformRole = pgEnum("platform_role", ["super_admin", "admin"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: citext("email").notNull().unique(),
  name: text("name").notNull(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("avatar_url"),
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  /** Set = the account is disabled. Not enforced yet. */
  disabledAt: timestamptz("disabled_at"),
  disabledReason: text("disabled_reason"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: citext("slug").notNull().unique(),
  plan: text("plan").notNull().default("starter"),
  /** Only "active" is used until suspension is built. */
  status: organizationStatus("status").notNull().default("active"),
  suspendedAt: timestamptz("suspended_at"),
  suspensionReason: text("suspension_reason"),
  settings: jsonb("settings").notNull().default({}),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: orgRole("role").notNull().default("member"),
    /** The person's own choice: an email when a request they may decide is waiting. */
    approvalEmails: boolean("approval_emails").notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.userId] })],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    key: text("key").notNull(),
    icon: text("icon"),
    briefMd: text("brief_md"),
    teamLabel: text("team_label").notNull().default("Your team"),
    archivedAt: timestamptz("archived_at"),
    /** Set = the kill switch is on: no AI employee works in this project. */
    stoppedAt: timestamptz("stopped_at"),
    // Model for agent runs; null = the server's default.
    llmModel: text("llm_model"),
    // A counter rather than max()+1, so numbers of deleted tasks are not reused.
    nextTaskNumber: integer("next_task_number").notNull().default(1),
    createdAt: createdAt(),
  },
  // The second constraint is the target for same-organization foreign keys.
  (t) => [unique().on(t.organizationId, t.key), unique().on(t.id, t.organizationId)],
);

// Better Auth tables. Global rather than tenant data, so they have no row-level security.
const userId = () => uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" });

export const sessions = pgTable("sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: userId(),
  token: text("token").notNull().unique(),
  expiresAt: timestamptz("expires_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.userId)]);

export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: userId(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamptz("access_token_expires_at"),
  refreshTokenExpiresAt: timestamptz("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"), // password hash, set by Better Auth
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.userId)]);

// The second step of signing in (Better Auth two-factor plugin). The secret and the backup codes are encrypted by it.
export const twoFactors = pgTable("two_factors", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: userId(),
  secret: text("secret").notNull(),
  backupCodes: text("backup_codes").notNull(),
  /** False until the person proved the app works by giving a first code. */
  verified: boolean("verified").notNull().default(true),
  failedVerificationCount: integer("failed_verification_count").notNull().default(0),
  lockedUntil: timestamptz("locked_until"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.userId)]);

// What a person sees in the app's bell: an approval waiting, a run finished. One row per person; `link` is a path in the web app.
export const inboxItems = pgTable(
  "inbox_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: userId(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    readAt: timestamptz("read_at"),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.userId, t.organizationId, t.createdAt)],
);

export const verifications = pgTable("verifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamptz("expires_at").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index().on(t.identifier)]);

export const employeeStatus = pgEnum("employee_status", ["draft", "pending_approval", "active", "paused", "fired"]);
export const employeeKind = pgEnum("employee_kind", ["teammate", "subagent"]);
export const autonomyLevel = pgEnum("autonomy_level", ["suggest", "ask_before_external", "act_and_report"]);

export const jdStatus = pgEnum("jd_status", ["draft", "pending_approval", "approved", "superseded"]);

// Library item; its content lives in versions. The current one is the version with status "approved".
export const jobDescriptions = pgTable(
  "job_descriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    title: text("title").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "job_descriptions_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("job_descriptions_id_org_unique").on(t.id, t.organizationId),
    unique("job_descriptions_id_project_unique").on(t.id, t.projectId),
    index().on(t.projectId),
  ],
);

export const jobDescriptionVersions = pgTable(
  "job_description_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    jobDescriptionId: uuid("job_description_id").notNull(),
    version: integer("version").notNull(),
    contentMd: text("content_md").notNull(),
    status: jdStatus("status").notNull().default("draft"),
    authoredBy: uuid("authored_by").references(() => users.id, { onDelete: "set null" }),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamptz("approved_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "jd_versions_job_description_fk", columns: [t.jobDescriptionId, t.organizationId], foreignColumns: [jobDescriptions.id, jobDescriptions.organizationId] }).onDelete("cascade"),
    unique("jd_versions_number_unique").on(t.jobDescriptionId, t.version),
  ],
);

// Model and presence columns from docs/09 arrive with the features that use them.
export const aiEmployees = pgTable(
  "ai_employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    kind: employeeKind("kind").notNull().default("teammate"),
    name: text("name").notNull(),
    title: text("title").notNull(),
    specialty: text("specialty"),
    currentFocus: text("current_focus"),
    managerId: uuid("manager_id"),
    parentId: uuid("parent_id"),
    jobDescriptionId: uuid("job_description_id"),
    status: employeeStatus("status").notNull().default("draft"),
    callable: boolean("callable").notNull().default(true),
    autonomy: autonomyLevel("autonomy").notNull().default("ask_before_external"),
    monthlyBudgetCents: integer("monthly_budget_cents"),
    /** May read the web pages whose addresses the team wrote down (tools/web-pages.ts). */
    webAccess: boolean("web_access").notNull().default(false),
    hiredAt: timestamptz("hired_at"),
    pausedAt: timestamptz("paused_at"),
    firedAt: timestamptz("fired_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // Foreign key checks ignore row-level security, so these include the tenant or project columns.
    foreignKey({ columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("ai_employees_id_project_unique").on(t.id, t.projectId),
    foreignKey({ name: "ai_employees_manager_fk", columns: [t.managerId, t.projectId], foreignColumns: [t.id, t.projectId] }),
    foreignKey({ name: "ai_employees_parent_fk", columns: [t.parentId, t.projectId], foreignColumns: [t.id, t.projectId] }),
    foreignKey({ name: "ai_employees_job_description_fk", columns: [t.jobDescriptionId, t.projectId], foreignColumns: [jobDescriptions.id, jobDescriptions.projectId] }),
    check("ai_employees_subagent_has_parent", sql`${t.kind} <> 'subagent' OR ${t.parentId} IS NOT NULL`),
    index().on(t.projectId, t.status),
  ],
);

export const memoryType = pgEnum("memory_type", ["preference", "fact", "procedure", "event"]);

// Notes an employee is given on every run. Proposed memories and search (embeddings) from docs/09 come later.
export const memories = pgTable(
  "memories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    type: memoryType("type").notNull().default("fact"),
    content: text("content").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    editedAt: timestamptz("edited_at"),
  },
  (t) => [
    // Together these keep a memory, its employee and its project in one organization.
    foreignKey({ name: "memories_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    foreignKey({ name: "memories_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    index().on(t.employeeId),
  ],
);

// A project's documents. Every run in the project is given all of them; search comes later.
export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    title: text("title").notNull(),
    content: text("content").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "knowledge_documents_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// What search by meaning needs: the vectors of one document (one per passage) or one note. Kept apart so
// that documents and notes stay small in every response. Made when first needed, and made again when the
// text or the model changes (`textHash`). Deleting the document or the note deletes its vectors.
export const searchEmbeddings = pgTable(
  "search_embeddings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    documentId: uuid("document_id").references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    memoryId: uuid("memory_id").references(() => memories.id, { onDelete: "cascade" }),
    /** Fingerprint of the model and of the text the vectors were made from. */
    textHash: text("text_hash").notNull(),
    vectors: jsonb("vectors").$type<number[][]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "search_embeddings_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    check("search_embeddings_one_source", sql`(${t.documentId} IS NULL) <> (${t.memoryId} IS NULL)`),
    unique().on(t.documentId),
    unique().on(t.memoryId),
    index().on(t.projectId),
  ],
);

export const chatSender = pgEnum("chat_sender", ["user", "employee"]);

// One private text chat between a person and an employee. Calls and group chats from docs/09 come later.
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    sender: chatSender("sender").notNull(),
    content: text("content").notNull(),
    /** Set = the person archived this conversation. The employee no longer sees it; the person can still read it. */
    archivedAt: timestamptz("archived_at"),
    /** A task the employee suggested in this reply. Nothing is created: the person reviews it and creates it themselves. */
    suggestion: jsonb("suggestion").$type<{ title: string; description: string }>(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "chat_messages_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    foreignKey({ name: "chat_messages_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    index().on(t.employeeId, t.userId, t.createdAt),
  ],
);

// Invitations into an organization. Only a SHA-256 hash of the link token is stored.
export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    email: citext("email").notNull(),
    role: orgRole("role").notNull().default("member"),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamptz("expires_at").notNull(),
    acceptedAt: timestamptz("accepted_at"),
    revokedAt: timestamptz("revoked_at"),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId)],
);

export const taskStatus = pgEnum("task_status", ["backlog", "todo", "in_progress", "waiting_approval", "needs_review", "done", "failed"]);
export const taskPriority = pgEnum("task_priority", ["none", "low", "medium", "high", "urgent"]);

// Sprints and sources from docs/09 arrive with the features that use them.
export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    parentTaskId: uuid("parent_task_id"),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    descriptionMd: text("description_md"),
    status: taskStatus("status").notNull().default("backlog"),
    priority: taskPriority("priority").notNull().default("none"),
    assigneeEmployeeId: uuid("assignee_employee_id"),
    assigneeUserId: uuid("assignee_user_id").references(() => users.id, { onDelete: "set null" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    dueAt: timestamptz("due_at"),
    labels: text("labels").array().notNull().default(sql`'{}'`),
    sortOrder: doublePrecision("sort_order").notNull().default(0),
    completedAt: timestamptz("completed_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "tasks_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    foreignKey({ name: "tasks_assignee_employee_fk", columns: [t.assigneeEmployeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }),
    unique("tasks_number_unique").on(t.projectId, t.number),
    unique("tasks_id_org_unique").on(t.id, t.organizationId),
    unique("tasks_id_project_unique").on(t.id, t.projectId),
    foreignKey({ name: "tasks_parent_fk", columns: [t.parentTaskId, t.projectId], foreignColumns: [t.id, t.projectId] }).onDelete("cascade"),
    check("tasks_one_assignee", sql`${t.assigneeEmployeeId} IS NULL OR ${t.assigneeUserId} IS NULL`),
    index().on(t.projectId, t.status, t.sortOrder),
  ],
);

export const taskComments = pgTable(
  "task_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    taskId: uuid("task_id").notNull(),
    authorUserId: uuid("author_user_id").references(() => users.id, { onDelete: "set null" }),
    /** Set when an AI employee wrote it (handing work to a colleague, reporting back); then there is no author user. */
    authorEmployeeId: uuid("author_employee_id").references(() => aiEmployees.id, { onDelete: "set null" }),
    bodyMd: text("body_md").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "task_comments_task_fk", columns: [t.taskId, t.organizationId], foreignColumns: [tasks.id, tasks.organizationId] }).onDelete("cascade"),
    index().on(t.taskId),
  ],
);

export const runStatus = pgEnum("run_status", ["running", "succeeded", "failed", "cancelled"]);

/** One thing an employee did during a run. `tool` is the function's name; `detail` is short text for people. */
export interface RunStep {
  at: string;
  kind: "context" | "lookup" | "request" | "refused" | "check";
  tool?: string;
  detail: string;
}

// One attempt by an AI employee at a task.
export const taskRuns = pgTable(
  "task_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    taskId: uuid("task_id").notNull(),
    employeeId: uuid("employee_id").notNull().references(() => aiEmployees.id, { onDelete: "cascade" }),
    status: runStatus("status").notNull().default("running"),
    model: text("model").notNull(),
    // What the model is asked, saved so that an interrupted run can be repeated exactly.
    /** `tools`: what was offered, with each tool's settings. `githubRepo` is only on runs queued before that. */
    input: jsonb("input").$type<{ system: string; prompt: string; model: string; tools?: Record<string, Record<string, string>>; githubRepo?: string; /** Part of the task was written outside the team, such as customer feedback. */
    outside?: boolean; reads?: { path: string; chars: number }[]; documents?: string[]; notes?: { given: number; total: number }; meaning?: boolean }>(),
    resultMd: text("result_md"),
    error: text("error"),
    /** What the employee did, oldest first, over every attempt. */
    steps: jsonb("steps").$type<RunStep[]>().notNull().default([]),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamptz("started_at").notNull().defaultNow(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [
    foreignKey({ name: "task_runs_task_fk", columns: [t.taskId, t.organizationId], foreignColumns: [tasks.id, tasks.organizationId] }).onDelete("cascade"),
    index().on(t.taskId),
  ],
);

export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "edited_approved", "rejected", "expired"]);
type Proposal = {
  /** Saved without asking, because of the employee's autonomy level. */
  automatic?: boolean;
  /** A question for the team. `answer` is added when a person answers it. */
  question?: { question: string; answer?: string };
  subtasks?: { title: string; description?: string; assigneeEmployeeId?: string; assigneeName?: string }[];
  memories?: { content: string; type: "preference" | "fact" | "procedure" | "event" }[];
  issue?: { repo: string; title: string; body: string };
  /** The ids, like `from` and `account` below, say where the draft was meant to go; older drafts lack them. */
  slack?: { channel: string; text: string; channelId?: string };
  linear?: { team: string; title: string; description: string; teamId?: string };
  gitlab?: { project: string; title: string; description: string };
  facebook?: { page: string; pageId: string; message: string };
  instagram?: { account: string; accountId: string; imageUrl: string; caption: string };
  notion?: { parent: string; title: string; text: string };
  /** `to` is one address as text in drafts made before copies existed. */
  email?: { to: string | string[]; cc?: string[]; bcc?: string[]; subject: string; body: string; from?: string };
  calendar?: { title: string; start: string; end: string; description: string; location: string; account?: string };
  /** `cell` and `before` are for "update": where the change starts and what was there when it was drafted. */
  sheet?: { spreadsheetId: string; spreadsheetTitle: string; action: "append" | "update"; tab: string; cell: string; rows: string[][]; before?: string[][] };
  pull?: { repo: string; base: string; title: string; body: string; files: { path: string; content: string; before?: string | null }[] };
};

// Something an employee asks to do. Steps, risk and expiry from docs/09 come with outside tools.
export const approvals = pgTable(
  "approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    taskId: uuid("task_id").notNull(),
    runId: uuid("run_id").notNull().references(() => taskRuns.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").notNull().references(() => aiEmployees.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<Proposal>().notNull(),
    editedPayload: jsonb("edited_payload").$type<Proposal>(),
    /** Link to what was created outside Uswah. */
    resultUrl: text("result_url"),
    status: approvalStatus("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamptz("decided_at"),
    decisionNote: text("decision_note"),
    /** When the reminder email was sent; one per request. */
    remindedAt: timestamptz("reminded_at"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "approvals_task_fk", columns: [t.taskId, t.organizationId], foreignColumns: [tasks.id, tasks.organizationId] }).onDelete("cascade"),
    foreignKey({ name: "approvals_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.projectId, t.status),
    index().on(t.taskId),
  ],
);

type GitHubAccount = { installationId: number; login: string; avatarUrl: string; repositoryIds: number[] };

// The server's own GitHub App, created once by a platform admin. Not tenant data. The secrets are
// encrypted by the API.
export const githubApp = pgTable("github_app", {
  /** Always 1: there is one app. */
  id: integer("id").primaryKey().default(1),
  appId: text("app_id").notNull(),
  slug: text("slug").notNull(),
  clientId: text("client_id").notNull(),
  clientSecretEncrypted: text("client_secret_encrypted").notNull(),
  privateKeyEncrypted: text("private_key_encrypted").notNull(),
  createdAt: createdAt(),
});

// A project's GitHub connection, made by an admin and shared by the employees they allow.
// `repo` is the main repository.
export const githubConnections = pgTable(
  "github_connections",
  {
    projectId: uuid("project_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    repo: text("repo"),
    /** Installations the connecting admin can reach, with the repository ids they can reach in each. */
    accounts: jsonb("accounts").$type<GitHubAccount[]>().notNull(),
    /** "connected", or "revoked" once GitHub refuses the credentials. */
    status: text("status").notNull().default("connected"),
    lastSyncedAt: timestamptz("last_synced_at"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "github_connections_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("github_connections_org_unique").on(t.projectId, t.organizationId),
  ],
);

// Repositories chosen for the project.
export const githubRepositories = pgTable(
  "github_repositories",
  {
    projectId: uuid("project_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    repositoryId: bigint("repository_id", { mode: "number" }).notNull(),
    installationId: bigint("installation_id", { mode: "number" }).notNull(),
    fullName: text("full_name").notNull(),
    private: boolean("private").notNull(),
    description: text("description"),
    defaultBranch: text("default_branch").notNull(),
    branch: text("branch").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.repositoryId] }),
    foreignKey({ name: "github_repositories_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [githubConnections.projectId, githubConnections.organizationId] }).onDelete("cascade"),
  ],
);

// What each employee may do with the project's GitHub; no row means nothing.
export const githubAccess = pgTable(
  "github_access",
  {
    employeeId: uuid("employee_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** "read": sees open issues. "write": may also draft new ones. "code": also reads files and drafts pull requests. */
    level: text("level", { enum: ["read", "write", "code"] }).notNull(),
    /** Used instead of the main repository. */
    repo: text("repo"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "github_access_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "github_access_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [githubConnections.projectId, githubConnections.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// A project's Slack workspace, connected by an admin with a bot token that is stored encrypted.
export const slackConnections = pgTable(
  "slack_connections",
  {
    projectId: uuid("project_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    teamId: text("team_id").notNull(),
    teamName: text("team_name").notNull(),
    botUserId: text("bot_user_id").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    /** "connected", or "revoked" once Slack refuses the token. */
    status: text("status").notNull().default("connected"),
    checkedAt: timestamptz("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "slack_connections_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("slack_connections_org_unique").on(t.projectId, t.organizationId),
  ],
);

// The channels employees of the project may use.
export const slackChannels = pgTable(
  "slack_channels",
  {
    projectId: uuid("project_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    channelId: text("channel_id").notNull(),
    name: text("name").notNull(),
    private: boolean("private").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.channelId] }),
    foreignKey({ name: "slack_channels_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [slackConnections.projectId, slackConnections.organizationId] }).onDelete("cascade"),
  ],
);

// What each employee may do in Slack; no row means nothing.
export const slackAccess = pgTable(
  "slack_access",
  {
    employeeId: uuid("employee_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** "read": sees recent messages of the allowed channels. "post": may also draft messages. */
    level: text("level", { enum: ["read", "post"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "slack_access_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "slack_access_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [slackConnections.projectId, slackConnections.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// A project's Linear workspace, connected by an admin with a personal API key that is stored encrypted.
export const linearConnections = pgTable(
  "linear_connections",
  {
    projectId: uuid("project_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    workspaceName: text("workspace_name").notNull(),
    /** The part of Linear's addresses that names the workspace, e.g. "acme" in linear.app/acme. */
    urlKey: text("url_key").notNull(),
    /** The person whose key it is: what the employees do in Linear is done as them. */
    userName: text("user_name").notNull(),
    keyEncrypted: text("key_encrypted").notNull(),
    /** "connected", or "revoked" once Linear refuses the key. */
    status: text("status").notNull().default("connected"),
    checkedAt: timestamptz("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "linear_connections_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("linear_connections_org_unique").on(t.projectId, t.organizationId),
  ],
);

// The Linear teams employees of the project may use.
export const linearTeams = pgTable(
  "linear_teams",
  {
    projectId: uuid("project_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    teamId: text("team_id").notNull(),
    /** Short team key such as "ENG". */
    key: text("key").notNull(),
    name: text("name").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.teamId] }),
    foreignKey({ name: "linear_teams_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [linearConnections.projectId, linearConnections.organizationId] }).onDelete("cascade"),
  ],
);

// What each employee may do in Linear; no row means nothing.
export const linearAccess = pgTable(
  "linear_access",
  {
    employeeId: uuid("employee_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** "read": sees open issues of the allowed teams. "write": may also draft issues. */
    level: text("level", { enum: ["read", "write"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "linear_access_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "linear_access_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [linearConnections.projectId, linearConnections.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// A project's Notion workspace, connected by an admin with an internal integration token that is stored encrypted.
export const notionConnections = pgTable(
  "notion_connections",
  {
    projectId: uuid("project_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    workspaceName: text("workspace_name").notNull(),
    /** The integration's own name in Notion: what employees create is shown as made by it. */
    botName: text("bot_name").notNull(),
    tokenEncrypted: text("token_encrypted").notNull(),
    /** "connected", or "revoked" once Notion refuses the token. */
    status: text("status").notNull().default("connected"),
    checkedAt: timestamptz("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "notion_connections_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("notion_connections_org_unique").on(t.projectId, t.organizationId),
  ],
);

// The pages and databases employees of the project may use.
export const notionItems = pgTable(
  "notion_items",
  {
    projectId: uuid("project_id").notNull(),
    organizationId: uuid("organization_id").notNull(),
    itemId: text("item_id").notNull(),
    kind: text("kind", { enum: ["page", "database"] }).notNull(),
    title: text("title").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.itemId] }),
    foreignKey({ name: "notion_items_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [notionConnections.projectId, notionConnections.organizationId] }).onDelete("cascade"),
  ],
);

// What each employee may do in Notion; no row means nothing.
export const notionAccess = pgTable(
  "notion_access",
  {
    employeeId: uuid("employee_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** "read": sees the allowed pages and databases. "write": may also draft new pages. */
    level: text("level", { enum: ["read", "write"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "notion_access_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "notion_access_connection_fk", columns: [t.projectId, t.organizationId], foreignColumns: [notionConnections.projectId, notionConnections.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// An employee's own Gmail account, connected by an admin through Google's sign-in. Only the long-lived refresh token
// is kept, encrypted; short-lived access tokens are made when needed and never stored. No row means no Gmail.
export const gmailConnections = pgTable(
  "gmail_connections",
  {
    employeeId: uuid("employee_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** The Gmail address this employee reads and sends as. */
    email: text("email").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    /** A Gmail search that limits which messages the employee may read, e.g. "label:support newer_than:7d". */
    readQuery: text("read_query").notNull().default("in:inbox newer_than:7d"),
    /** "read": sees the latest messages that match the search. "send": may also draft emails. */
    level: text("level", { enum: ["read", "send"] }).notNull().default("read"),
    /** "connected", or "revoked" once Google refuses the token. */
    status: text("status").notNull().default("connected"),
    checkedAt: timestamptz("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "gmail_connections_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "gmail_connections_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// The server's own app with Google, Slack, Linear or Notion (its id and secret), entered once by a super admin. Also
// where errors are reported: service "sentry", with the server's name as id and the DSN as secret. Not tenant data. The secret is encrypted by the API. Customers sign in through it; their tokens are stored per project
// (or per employee for Gmail).
export const oauthApps = pgTable("oauth_apps", {
  service: text("service", { enum: ["google", "slack", "linear", "notion", "sentry"] }).primaryKey(),
  clientId: text("client_id").notNull(),
  clientSecretEncrypted: text("client_secret_encrypted").notNull(),
  createdAt: createdAt(),
});

// An employee's own Google account for Calendar or Drive, connected by an admin through Google's sign-in (the same
// server app as Gmail). One row per employee and service. Only the refresh token is kept, encrypted.
export const googleConnections = pgTable(
  "google_connections",
  {
    employeeId: uuid("employee_id").notNull(),
    service: text("service", { enum: ["calendar", "drive"] }).notNull(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    /** The Google address this employee uses. */
    email: text("email").notNull(),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    /** Calendar: "read" or "write" (may draft events). Drive: always "read". */
    level: text("level", { enum: ["read", "write"] }).notNull().default("read"),
    /** Drive: the folder the employee may read, as "<id>" and its name; empty until an admin chooses one. */
    folderId: text("folder_id"),
    folderName: text("folder_name"),
    /** "connected", or "revoked" once Google refuses the token. */
    status: text("status").notNull().default("connected"),
    checkedAt: timestamptz("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.employeeId, t.service] }),
    foreignKey({ name: "google_connections_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "google_connections_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// Integration Tools (docs/architecture/integration-hub.md): a project's connection to an outside service, made once by an
// admin. The credential is encrypted by the vault. Gmail, Calendar and Drive are connected separately, one row each.
export const integrationProviders = ["gmail", "calendar", "drive", "sheets", "github", "gitlab", "linear", "slack", "notion", "facebook", "instagram"] as const;
export const integrations = pgTable(
  "integrations",
  {
    projectId: uuid("project_id").notNull(),
    provider: text("provider", { enum: integrationProviders }).notNull(),
    organizationId: uuid("organization_id").notNull(),
    /** What the admin sees: the mailbox address, workspace name or account. Never a secret. */
    accountLabel: text("account_label").notNull(),
    /** The sealed token or key. Empty for GitHub, whose app needs nothing stored per project. */
    credentialEncrypted: text("credential_encrypted").notNull(),
    /** Details of this service and what admins chose for employees to use: channels, teams, pages or repositories. */
    config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
    /** What the service agreed to, for example the Google scopes. */
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    /** "connected", or "needs_reconnect" once the service refuses the credential. */
    status: text("status", { enum: ["connected", "needs_reconnect"] }).notNull().default("connected"),
    checkedAt: timestamptz("checked_at"),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.provider] }),
    foreignKey({ name: "integrations_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    unique("integrations_org_unique").on(t.projectId, t.provider, t.organizationId),
  ],
);

// What one employee may do with a connected service. No row means off. "read" only reads; "write" may also ask for changes,
// which a person still approves. `scope` limits it further (a Gmail search, a Drive folder, repositories, channels, ...).
export const integrationGrants = pgTable(
  "integration_grants",
  {
    employeeId: uuid("employee_id").notNull(),
    provider: text("provider", { enum: integrationProviders }).notNull(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    level: text("level", { enum: ["read", "write"] }).notNull(),
    scope: jsonb("scope").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.employeeId, t.provider] }),
    foreignKey({ name: "integration_grants_employee_fk", columns: [t.employeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }).onDelete("cascade"),
    foreignKey({ name: "integration_grants_integration_fk", columns: [t.projectId, t.provider, t.organizationId], foreignColumns: [integrations.projectId, integrations.provider, integrations.organizationId] }).onDelete("cascade"),
    index().on(t.projectId),
  ],
);

// One row per started run, kept when the task is deleted so that limits and budgets cannot be reset.
export const usageRecords = pgTable(
  "usage_records",
  {
    runId: uuid("run_id").primaryKey(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    employeeId: uuid("employee_id").notNull(),
    // Estimated cost in millionths of a US dollar.
    costMicroUsd: integer("cost_micro_usd").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "usage_records_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.organizationId, t.createdAt),
  ],
);

// The queue of runs still to be done; a row is removed when its run ends.
export const runJobs = pgTable(
  "run_jobs",
  {
    runId: uuid("run_id").primaryKey().references(() => taskRuns.id, { onDelete: "cascade" }),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    attempts: integer("attempts").notNull().default(0),
    availableAt: timestamptz("available_at").notNull().defaultNow(),
    lockedUntil: timestamptz("locked_until"),
  },
  (t) => [index().on(t.availableAt)],
);

// People who run the platform. Not tenant data. PLATFORM_ADMIN_EMAILS adds super admins on top, so that
// there is always a first one.
export const platformAdmins = pgTable("platform_admins", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  role: platformRole("role").notNull().default("admin"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

// What platform admins did. Rows can be added and read, never changed. No foreign keys, so that an entry
// outlives the user or organization it names.
export const adminAuditLog = pgTable(
  "admin_audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorUserId: uuid("actor_user_id").notNull(),
    actorEmail: text("actor_email").notNull(),
    action: text("action").notNull(),
    organizationId: uuid("organization_id"),
    targetType: text("target_type").notNull(),
    targetId: text("target_id"),
    details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.createdAt), index().on(t.organizationId)],
);

// Evals an admin started from /admin. About the server's AI model, not about any customer.
export const evalRuns = pgTable(
  "eval_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    startedBy: uuid("started_by").references(() => users.id, { onDelete: "set null" }),
    model: text("model").notNull(),
    status: text("status", { enum: ["running", "finished", "failed"] }).notNull().default("running"),
    cases: jsonb("cases").$type<string[]>().notNull(),
    results: jsonb("results").$type<{ name: string; expects: string; problem?: string; answer: string; seconds: number; tokens: number }[]>().notNull().default([]),
    error: text("error"),
    createdAt: createdAt(),
    finishedAt: timestamptz("finished_at"),
  },
  (t) => [index().on(t.createdAt)],
);

// An invitation to start a new organization: sent by a platform admin to an email address. The
// organization is created when it is accepted, and the person who accepts becomes its owner.
export const platformInvitations = pgTable(
  "platform_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: citext("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    expiresAt: timestamptz("expires_at").notNull(),
    acceptedAt: timestamptz("accepted_at"),
    revokedAt: timestamptz("revoked_at"),
    createdOrganizationId: uuid("created_organization_id").references(() => organizations.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.createdAt), index().on(t.email)],
);

// What people did inside an organization: member and project changes. Rows can be added and read, never
// changed. No foreign keys, so that an entry outlives what it names.
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    actorUserId: uuid("actor_user_id").notNull(),
    actorEmail: text("actor_email").notNull(),
    action: text("action").notNull(),
    targetType: text("target_type").notNull(),
    targetId: text("target_id").notNull(),
    details: jsonb("details").$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.createdAt)],
);

// A task that is made again on a schedule (daily, weekly or monthly, in a time zone), and optionally started right away
// by its assignee. The worker looks at `nextRunAt` about once a minute (recurring.ts in the API).
export const recurringTasks = pgTable(
  "recurring_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    title: text("title").notNull(),
    descriptionMd: text("description_md").notNull().default(""),
    priority: taskPriority("priority").notNull().default("none"),
    assigneeEmployeeId: uuid("assignee_employee_id"),
    /** "daily", "weekly" (on `weekday`, 0 = Monday) or "monthly" (on `dayOfMonth`, 1 to 28). */
    frequency: text("frequency").notNull(),
    hour: integer("hour").notNull(),
    minute: integer("minute").notNull(),
    weekday: integer("weekday"),
    dayOfMonth: integer("day_of_month"),
    /** An IANA name such as "Europe/Berlin": the hour is the wall clock there, also across summer time. */
    timezone: text("timezone").notNull().default("UTC"),
    /** Start the assignee's run as soon as the task is made. Otherwise the task waits on the board. */
    autoRun: boolean("auto_run").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    nextRunAt: timestamptz("next_run_at").notNull(),
    lastRunAt: timestamptz("last_run_at"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({ name: "recurring_tasks_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    foreignKey({ name: "recurring_tasks_employee_fk", columns: [t.assigneeEmployeeId, t.projectId], foreignColumns: [aiEmployees.id, aiEmployees.projectId] }),
    index().on(t.enabled, t.nextRunAt),
    check("recurring_tasks_frequency", sql`${t.frequency} in ('daily', 'weekly', 'monthly')`),
    check("recurring_tasks_time", sql`${t.hour} between 0 and 23 and ${t.minute} between 0 and 59`),
  ],
);

// What customers and colleagues say about a project, kept until someone turns it into a task or dismisses it.
export const feedbackItems = pgTable(
  "feedback_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    source: text("source", { enum: ["form", "email", "slack", "other"] }).notNull().default("other"),
    author: text("author").notNull(),
    body: text("body").notNull(),
    sentiment: text("sentiment", { enum: ["positive", "neutral", "negative"] }).notNull().default("neutral"),
    status: text("status", { enum: ["new", "converted", "dismissed"] }).notNull().default("new"),
    /** The task it became. Kept as a plain id: deleting the task keeps the feedback. */
    taskId: uuid("task_id"),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "feedback_items_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.projectId, t.createdAt),
  ],
);

// Something on the team calendar that is not a task: a meeting, a release, a holiday.
export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull(),
    projectId: uuid("project_id").notNull(),
    title: text("title").notNull(),
    /** The day, as YYYY-MM-DD: the same day for everyone, whatever their time zone. */
    day: date("day", { mode: "string" }).notNull(),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({ name: "calendar_events_project_fk", columns: [t.projectId, t.organizationId], foreignColumns: [projects.id, projects.organizationId] }).onDelete("cascade"),
    index().on(t.projectId, t.day),
  ],
);
