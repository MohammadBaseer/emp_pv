// Domain types for the frontend. They mirror the database schema in docs/09-database-schema.md
// so that the mock store can be swapped for the Express API without touching the UI.

export type ID = string;

export type EmployeeStatus = "active" | "paused" | "fired";
export type EmployeeKind = "teammate" | "subagent";
export type Presence = "idle" | "working" | "coordinating" | "waiting";
export type Autonomy = "suggest" | "ask_before_external" | "act_and_report";

export interface Employee {
  id: ID;
  name: string;
  title: string;
  kind: EmployeeKind;
  specialty?: string;
  managerId?: ID;
  parentId?: ID;
  status: EmployeeStatus;
  presence: Presence;
  callable: boolean;
  /** May read the web pages whose addresses the team wrote down. Real projects only. */
  webAccess?: boolean;
  autonomy: Autonomy;
  focus: string;
  color: string;
  jobDescriptionId: ID;
  lastWorkedAt?: number;
  monthlyBudgetCents: number;
  spentCents: number;
  hiredAt: number;
  firedAt?: number;
  computer: Computer;
}

export type ComputerStatus = "off" | "starting" | "running" | "stopping";
export interface Computer {
  status: ComputerStatus;
  relay: boolean;
  log: { at: number; text: string }[];
}

export type JDStatus = "draft" | "pending_approval" | "approved" | "superseded";
export interface JDVersion {
  /** Set for versions saved in the database. */
  id?: ID;
  version: number;
  content: string;
  status: JDStatus;
  createdAt: number;
  approvedAt?: number;
  approvedBy?: string;
}
export interface JobDescription {
  id: ID;
  title: string;
  versions: JDVersion[];
}

export type IntegrationStatus = "connected" | "needs_reauth" | "disconnected";
export interface Integration {
  id: ID;
  name: string;
  description: string;
  status: IntegrationStatus;
  /** Tools this integration exposes through MCP, with their effect. */
  tools: { name: string; effect: "read" | "write" | "destructive" }[];
}

export type ApprovalRule = "never" | "writes" | "always";
export interface ToolGrant {
  employeeId: ID;
  integrationId: ID;
  enabled: boolean;
  approval: ApprovalRule;
}

export type MemoryType = "preference" | "fact" | "procedure" | "event";
export interface Memory {
  id: ID;
  employeeId: ID;
  content: string;
  type: MemoryType;
  pinned: boolean;
  source: "manual" | "learned" | "conversation" | "task" | "system";
  createdAt: number;
  editedAt?: number;
}

export interface Message {
  id: ID;
  /** "user" or an employee id */
  sender: "user" | ID;
  content: string;
  at: number;
  kind: "text" | "action";
}
export interface Conversation {
  id: ID;
  type: "chat" | "call";
  participantIds: ID[];
  startedAt: number;
  endedAt?: number;
  messages: Message[];
  archived: boolean;
  ticketIds: ID[];
}

export type TaskStatus = "backlog" | "todo" | "in_progress" | "waiting_approval" | "needs_review" | "done" | "failed";
export type Priority = "none" | "low" | "medium" | "high" | "urgent";
export type RunStatus = "running" | "waiting_approval" | "succeeded" | "failed" | "cancelled";
export type StepType = "plan" | "tool_call" | "approval" | "delegate" | "result" | "error";
export interface RunStep {
  id: ID;
  type: StepType;
  label: string;
  detail?: string;
  at: number;
}
export interface Run {
  id: ID;
  status: RunStatus;
  steps: RunStep[];
  startedAt: number;
  finishedAt?: number;
  costCents: number;
}
export interface Comment {
  id: ID;
  author: "user" | ID;
  /** Set when the author is a person other than the signed-in user. */
  authorName?: string;
  body: string;
  at: number;
}
export interface Task {
  id: ID;
  number: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  assigneeId?: ID;
  /** Set on subtasks. */
  parentId?: ID;
  dueAt?: number;
  /** Only real projects have these. */
  labels?: string[];
  sprintId?: ID;
  createdAt: number;
  source: "manual" | "chat" | "call" | "feedback";
  runs: Run[];
  comments: Comment[];
  order: number;
}

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";
export interface Approval {
  id: ID;
  taskId: ID;
  runId: ID;
  employeeId: ID;
  integrationId: ID;
  toolName: string;
  summary: string;
  payload: string;
  /** Set on requests to create a GitHub issue; `payload` is then its body. */
  issue?: { repo: string; title: string };
  /** Set on requests to open a pull request; `payload` is then its description. */
  pull?: { repo: string; base: string; title: string; files: { path: string; content: string; before?: string | null }[] };
  /** Set on requests to post a Slack message; `payload` is then its text. */
  slack?: { channel: string };
  /** Set on requests to create a Linear issue; `payload` is then its description. */
  linear?: { team: string; title: string };
  /** Set on requests to create a GitLab issue; `payload` is then its description. */
  gitlab?: { project: string; title: string };
  /** Set on requests to post on a Facebook Page; `payload` is then the post's text. */
  facebook?: { page: string };
  /** Set on requests to post a photo on Instagram; `payload` is then its caption. */
  instagram?: { account: string; imageUrl: string };
  /** Set on requests to create a Notion page; `payload` is then its text. */
  notion?: { parent: string; title: string };
  /** Set on a question from an employee; a person answers it. */
  question?: { question: string };
  /** Addresses of a waiting email that the organization has never written to. */
  newRecipients?: string[];
  /** Set on requests to send an email; `payload` is then its body. */
  email?: { to: string; cc: string; bcc: string; subject: string; from?: string };
  /** Set on requests to add a calendar event; `payload` is then its description. */
  calendar?: { title: string; start: string; end: string; location: string; account?: string };
  /** Set on requests to change a spreadsheet. `before` holds what an update would replace. */
  sheet?: { spreadsheetTitle: string; action: "append" | "update"; tab: string; cell: string; rows: string[][]; before?: string[][] };
  /** False when this person's role may not decide. */
  canDecide?: boolean;
  /** Link to what was created. */
  resultUrl?: string;
  status: ApprovalStatus;
  createdAt: number;
  decidedAt?: number;
  /** When a waiting request expires, if requests expire on this server. */
  expiresAt?: number;
  /** Saved without asking, because of the employee's autonomy level. */
  automatic?: boolean;
}

export interface Activity {
  id: ID;
  employeeId?: ID;
  summary: string;
  integrationId?: ID;
  at: number;
  rollback: "none" | "available" | "rolled_back";
}

export interface FeedbackItem {
  id: ID;
  source: "form" | "slack" | "email" | "other";
  author: string;
  body: string;
  sentiment: "positive" | "neutral" | "negative";
  status: "new" | "converted" | "dismissed";
  taskId?: ID;
  at: number;
}

export interface KnowledgeSource {
  id: ID;
  kind: "upload" | "url";
  name: string;
  status: "indexing" | "ready";
  sizeKb: number;
  addedAt: number;
}

export interface Notification {
  id: ID;
  text: string;
  at: number;
  read: boolean;
  /** Only for a real project: what happened in more words, and where to go. */
  body?: string;
  link?: string;
}

export interface Workspace {
  id: string;
  name: string;
  canCreate: boolean;
  projects: { id: string; name: string; key: string }[];
}

export interface Project {
  id: ID;
  name: string;
  key: string;
  brief: string;
  sprint: number;
  teamLabel: string;
  /** Set for database-backed projects. */
  orgName?: string;
  /** The user's organizations and their projects, for the switcher. */
  workspaces?: Workspace[];
}

export interface AppState {
  version: number;
  project: Project;
  user: { name: string; email: string };
  employees: Employee[];
  jobDescriptions: JobDescription[];
  integrations: Integration[];
  grants: ToolGrant[];
  memories: Memory[];
  conversations: Conversation[];
  tasks: Task[];
  approvals: Approval[];
  activities: Activity[];
  feedback: FeedbackItem[];
  knowledge: KnowledgeSource[];
  notifications: Notification[];
  killSwitch: boolean;
}
