// First slice of docs/09-database-schema.md: identity and tenancy.
import { sql } from "drizzle-orm";
import { boolean, check, customType, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => timestamptz("created_at").notNull().defaultNow();
const updatedAt = () => timestamptz("updated_at").notNull().defaultNow().$onUpdate(() => new Date());

export const orgRole = pgEnum("org_role", ["owner", "admin", "member", "viewer"]);

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: citext("email").notNull().unique(),
  name: text("name").notNull(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("avatar_url"),
  twoFactorEnabled: boolean("two_factor_enabled").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: citext("slug").notNull().unique(),
  plan: text("plan").notNull().default("starter"),
  settings: jsonb("settings").notNull().default({}),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  "memberships",
  {
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: orgRole("role").notNull().default("member"),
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
