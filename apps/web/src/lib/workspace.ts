// Real workspaces: the organization, project and employees come from the API.
// The "northstar" project stays the local demo. Everything without an API yet is empty and in memory only.
import { refineText } from "./markdown";
import { api, ApiError, apiStream } from "./api";
import { createSeed, jdMarkdown } from "./seed";
import { actions, appStore, DEMO_PROJECT_ID, showDemo } from "./store";
import type { HireInput, TaskInput } from "./store/actions";
import type { AppState, Approval, Autonomy, Employee, ID, JDStatus, JobDescription, Memory, Notification, MemoryType, Priority, Task, TaskStatus } from "./types";

export interface Org { id: string; name: string; role: string }
export interface ApiProject { id: string; name: string; key: string; archivedAt: string | null; stoppedAt: string | null; brief?: string | null }
interface Me { name: string; email: string; organizations: Org[] }
interface ApiVersion { id: string; version: number; contentMd: string; status: JDStatus; createdAt: string; approvedBy: string | null; approvedAt: string | null }
interface ApiEmployee {
  id: string; name: string; title: string; kind: "teammate" | "subagent"; specialty: string | null; currentFocus: string | null;
  managerId: string | null; parentId: string | null; jobDescriptionId: string | null; status: "draft" | "pending_approval" | "active" | "paused" | "fired";
  callable: boolean; webAccess: boolean; autonomy: Autonomy; monthlyBudgetCents: number | null; hiredAt: string | null; firedAt: string | null;
}

const COLORS = ["#7C5CFA", "#E0739B", "#3BA4A0", "#E8A33D", "#5B8DEF", "#9B6BDF"];
let current: { orgId: string; projectId: string } | null = null;

export const LAST_PROJECT_KEY = "crew-last-project";
export const canCreateProjects = (org: Org) => org.role === "owner" || org.role === "admin";
export const isDemo = (projectId: string) => projectId === DEMO_PROJECT_ID;
/** The open real project; undefined in the demo. */
export const currentProject = () => current ?? undefined;
/** Fetches the board again, after something else made a task. */
export const reloadTasks = () => saved(async () => {});

function toEmployee(e: ApiEmployee & { status: Employee["status"] }, index: number): Employee {
  return {
    id: e.id, name: e.name, title: e.title, kind: e.kind, status: e.status, callable: e.callable, webAccess: e.webAccess, autonomy: e.autonomy,
    specialty: e.specialty ?? undefined, managerId: e.managerId ?? undefined, parentId: e.parentId ?? undefined,
    focus: e.currentFocus ?? "", presence: "idle", color: COLORS[index % COLORS.length], jobDescriptionId: e.jobDescriptionId ?? "",
    monthlyBudgetCents: e.monthlyBudgetCents ?? 0, spentCents: 0,
    hiredAt: e.hiredAt ? Date.parse(e.hiredAt) : 0, firedAt: e.firedAt ? Date.parse(e.firedAt) : undefined,
    computer: { status: "off", relay: false, log: [] },
  };
}

async function fetchEmployees(orgId: string, projectId: string): Promise<Employee[]> {
  const [{ data }, usage] = await Promise.all([
    api<{ data: ApiEmployee[] }>(`/orgs/${orgId}/projects/${projectId}/employees`),
    api<{ employees: { employeeId: string; spentCents: number }[] }>(`/orgs/${orgId}/projects/${projectId}/usage`),
  ]);
  const spent = (id: string) => Math.ceil(usage.employees.find((u) => u.employeeId === id)?.spentCents ?? 0);
  // Drafts and pending hires have no screen yet.
  return data.filter((e): e is ApiEmployee & { status: Employee["status"] } => e.status !== "draft" && e.status !== "pending_approval").map((e, i) => ({ ...toEmployee(e, i), spentCents: spent(e.id) }));
}

async function fetchJobDescriptions(orgId: string, projectId: string): Promise<JobDescription[]> {
  const [{ data }, members] = await Promise.all([
    api<{ data: { id: string; title: string }[] }>(`/orgs/${orgId}/projects/${projectId}/job-descriptions`),
    api<{ data: { userId: string; name: string }[] }>(`/orgs/${orgId}/members`),
  ]);
  const name = (userId: string | null) => members.data.find((m) => m.userId === userId)?.name;
  return Promise.all(data.map(async ({ id, title }) => {
    const history = await api<{ data: ApiVersion[] }>(`/orgs/${orgId}/job-descriptions/${id}/versions`);
    // The API lists newest first; the screens expect oldest first.
    const versions = history.data.reverse().map((v) => ({
      id: v.id, version: v.version, content: v.contentMd, status: v.status, createdAt: Date.parse(v.createdAt),
      approvedAt: v.approvedAt ? Date.parse(v.approvedAt) : undefined, approvedBy: name(v.approvedBy),
    }));
    return { id, title, versions };
  }));
}

interface ApiTask {
  labels?: string[]; sprintId?: string | null;
  id: string; number: number; title: string; descriptionMd: string | null; status: TaskStatus; priority: Priority;
  assigneeEmployeeId: string | null; parentTaskId: string | null; dueAt: string | null; sortOrder: number; createdAt: string;
}

/** Comments are loaded when a task is opened, so already loaded ones are carried over. */
async function fetchTasks(orgId: string, projectId: string, previous: Task[] = []): Promise<Task[]> {
  const { data } = await api<{ data: ApiTask[] }>(`/orgs/${orgId}/projects/${projectId}/tasks`);
  return data.map((t) => ({
    id: t.id, number: t.number, title: t.title, description: t.descriptionMd ?? "", status: t.status, priority: t.priority,
    assigneeId: t.assigneeEmployeeId ?? undefined, parentId: t.parentTaskId ?? undefined, labels: t.labels, sprintId: t.sprintId ?? undefined, dueAt: t.dueAt ? Date.parse(t.dueAt) : undefined, createdAt: Date.parse(t.createdAt),
    source: "manual", runs: previous.find((p) => p.id === t.id)?.runs ?? [], comments: previous.find((p) => p.id === t.id)?.comments ?? [], order: t.sortOrder,
  }));
}

interface Subtask { title: string; description?: string; assigneeEmployeeId?: string; assigneeName?: string }
interface Note { content: string; type: MemoryType }
interface Proposal { question?: { question: string; answer?: string }; automatic?: boolean; facebook?: { page: string; message: string }; instagram?: { account: string; imageUrl: string; caption: string }; gitlab?: { project: string; title: string; description: string }; sheet?: NonNullable<Approval["sheet"]>; calendar?: { title: string; start: string; end: string; description: string; location: string; account?: string }; memories?: Note[]; subtasks?: Subtask[]; issue?: { repo: string; title: string; body: string }; pull?: { repo: string; base: string; title: string; body: string; files: { path: string; content: string; before?: string | null }[] }; slack?: { channel: string; text: string }; linear?: { team: string; title: string; description: string }; notion?: { parent: string; title: string; text: string }; email?: { to: string | string[]; cc?: string[]; bcc?: string[]; subject: string; body: string; from?: string } }
/** The addresses of one list as one text for a field. Older drafts hold a single address as text. */
const joined = (list: string | string[] | undefined) => (Array.isArray(list) ? list.join(", ") : list ?? "");
interface ApiApproval {
  id: string; taskId: string; runId: string; employeeId: string; action: string; summary: string;
  payload: Proposal; editedPayload: Proposal | null; resultUrl: string | null;
  canDecide: boolean;
  newRecipients?: string[];
  status: "pending" | "approved" | "edited_approved" | "rejected" | "expired"; createdAt: string; decidedAt: string | null; expiresAt: string | null;
}

/** Descriptions of the proposed subtasks, by title, so that editing the titles keeps them. */
const proposed = new Map<ID, Subtask[]>();
/** The proposed notes, so that editing one line keeps the types of the others. */
const suggested = new Map<ID, Note[]>();

async function fetchApprovals(orgId: string, projectId: string): Promise<Approval[]> {
  const { data } = await api<{ data: ApiApproval[] }>(`/orgs/${orgId}/projects/${projectId}/approvals`);
  return data.map((a) => {
    const { subtasks = [], issue, pull, slack, linear, notion, email, calendar, sheet, gitlab, facebook, instagram, question, memories: notes } = a.editedPayload ?? a.payload;
    proposed.set(a.id, subtasks);
    if (notes) suggested.set(a.id, notes);
    return {
      id: a.id, taskId: a.taskId, runId: a.runId, employeeId: a.employeeId, integrationId: "", toolName: a.action, summary: a.summary,
      // One title or note per line; this is what the person can edit.
      payload: question ? question.answer ?? "" : issue ? issue.body : pull ? pull.body : linear ? linear.description : gitlab ? gitlab.description : facebook ? facebook.message : instagram ? instagram.caption : email ? email.body : calendar ? calendar.description : notion ? notion.text : slack ? slack.text : notes ? notes.map((n) => n.content).join("\n") : subtasks.map((s) => s.title).join("\n"),
      issue: issue && { repo: issue.repo, title: issue.title },
      question: question && { question: question.question },
      newRecipients: a.newRecipients,
      slack: slack && { channel: slack.channel },
      linear: linear && { team: linear.team, title: linear.title },
      notion: notion && { parent: notion.parent, title: notion.title },
      email: email && { to: joined(email.to), cc: joined(email.cc), bcc: joined(email.bcc), subject: email.subject, from: email.from },
      calendar: calendar && { title: calendar.title, start: calendar.start, end: calendar.end, location: calendar.location, account: calendar.account },
      sheet,
      gitlab: gitlab && { project: gitlab.project, title: gitlab.title },
      facebook: facebook && { page: facebook.page },
      instagram: instagram && { account: instagram.account, imageUrl: instagram.imageUrl },
      pull: pull && { repo: pull.repo, base: pull.base, title: pull.title, files: pull.files }, resultUrl: a.resultUrl ?? undefined,
      canDecide: a.canDecide,
      status: a.status === "edited_approved" ? "approved" : a.status, automatic: a.payload.automatic,
      createdAt: Date.parse(a.createdAt), decidedAt: a.decidedAt ? Date.parse(a.decidedAt) : undefined, expiresAt: a.expiresAt ? Date.parse(a.expiresAt) : undefined,
    };
  });
}

export const proposedSubtasks = (approvalId: ID) => proposed.get(approvalId) ?? [];

export async function findWorkspace(): Promise<{ me: Me; projects: (ApiProject & { org: Org })[] }> {
  const me = await api<Me>("/me");
  const lists = await Promise.all(
    me.organizations.map(async (org) => (await listProjects(org.id)).filter((p) => !p.archivedAt).map((p) => ({ ...p, org }))),
  );
  return { me, projects: lists.flat() };
}

/** Every project of the organization, archived ones included. */
export const listProjects = async (orgId: string) => (await api<{ data: ApiProject[] }>(`/orgs/${orgId}/projects`)).data;

/** A short code from the name, e.g. "Launch" -> LAUN. */
const projectKey = (name: string) => {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 4);
  return letters.length >= 2 ? letters : "PRJ";
};

/** Creates a project; if the key is already used in the organization, tries LAUN2, LAUN3, ... */
export async function createProject(orgId: string, name: string): Promise<ApiProject> {
  const base = projectKey(name);
  for (let n = 1; ; n++) {
    try {
      return await api<ApiProject>(`/orgs/${orgId}/projects`, "POST", { name, key: n === 1 ? base : `${base}${n}` });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409) || n >= 50) throw error;
    }
  }
}

/** Puts the right data in the store for `projectId`. Returns false if the user has no such project. */
export async function openWorkspace(projectId: string): Promise<boolean> {
  if (isDemo(projectId)) {
    current = null;
    showDemo();
    return true;
  }
  const { me, projects } = await findWorkspace();
  const project = projects.find((p) => p.id === projectId);
  if (!project) return false;
  const [employees, jobDescriptions, tasks, approvals] = await Promise.all([
    fetchEmployees(project.org.id, project.id), fetchJobDescriptions(project.org.id, project.id), fetchTasks(project.org.id, project.id),
    fetchApprovals(project.org.id, project.id),
  ]);
  const empty: AppState = {
    ...createSeed(Date.now()),
    project: { id: project.id, name: project.name, key: project.key, brief: project.brief ?? "", sprint: 1, teamLabel: "Your team", orgName: project.org.name,
      workspaces: me.organizations.map((o) => ({
        id: o.id, name: o.name, canCreate: canCreateProjects(o),
        projects: projects.filter((p) => p.org.id === o.id).map((p) => ({ id: p.id, name: p.name, key: p.key })),
      })) },
    user: { name: me.name, email: me.email },
    employees, jobDescriptions, integrations: [], grants: [], memories: [], conversations: [], tasks,
    approvals, activities: [], feedback: [], knowledge: [], notifications: [], killSwitch: !!project.stoppedAt,
  };
  current = { orgId: project.org.id, projectId: project.id };
  appStore.replace(empty);
  localStorage.setItem(LAST_PROJECT_KEY, project.id);
  return true;
}

async function refresh() {
  if (!current) return;
  const { orgId, projectId } = current;
  const [employees, jobDescriptions, tasks, approvals] = await Promise.all([
    fetchEmployees(orgId, projectId), fetchJobDescriptions(orgId, projectId), fetchTasks(orgId, projectId, appStore.get().tasks),
    fetchApprovals(orgId, projectId),
  ]);
  // The user may have switched projects while this was loading.
  if (current?.projectId !== projectId) return;
  appStore.mutate((s) => { s.employees = employees; s.jobDescriptions = jobDescriptions; s.tasks = tasks; s.approvals = approvals; });
}

/** Counts local changes, so a background check that started before one is thrown away. */
let changes = 0;

/** Runs the API calls, then reloads even after a failure so the screen matches the database. */
async function saved(work: (base: string) => Promise<unknown>) {
  changes++;
  try {
    await work(`/orgs/${current!.orgId}/employees`);
  } finally {
    await refresh();
  }
}

/** Creates a job description with its first draft; returns the ids. */
async function createJobDescription(title: string, contentMd: string) {
  const { orgId, projectId } = current!;
  const created = await api<{ id: string; latestVersion: { id: string } }>(`/orgs/${orgId}/projects/${projectId}/job-descriptions`, "POST", { title, contentMd });
  return { id: created.id, versionId: created.latestVersion.id };
}

const decide = (versionId: string, action: "submit" | "approve" | "reject") =>
  api(`/orgs/${current!.orgId}/job-description-versions/${versionId}/${action}`, "POST");

type Patch = Parameters<typeof actions.updateEmployee>[1];

// The same operations as the demo actions, saved through the API for real workspaces.
export const team = {
  async hire(input: HireInput): Promise<ID> {
    if (!current) return actions.hireEmployee(input);
    const { orgId, projectId } = current;
    let id = "";
    await saved(async (base) => {
      // Hiring approves the job description written in the wizard (EMP-3).
      const jd = await createJobDescription(input.title, jdMarkdown(input.title, input.mission, input.responsibilities));
      await decide(jd.versionId, "submit");
      await decide(jd.versionId, "approve");
      ({ id } = await api<{ id: string }>(`/orgs/${orgId}/projects/${projectId}/employees`, "POST", {
        name: input.name, title: input.title, jobDescriptionId: jd.id, managerId: input.managerId ?? null, autonomy: input.autonomy,
        callable: input.callable, monthlyBudgetCents: input.monthlyBudgetCents, currentFocus: input.mission.replace(/\.$/, "").slice(0, 200),
      }));
      await api(`${base}/${id}/submit-for-approval`, "POST");
      await api(`${base}/${id}/hire`, "POST");
    });
    return id;
  },
  async update(id: ID, patch: Patch) {
    if (!current) return actions.updateEmployee(id, patch);
    const { focus, ...rest } = patch;
    const body = { ...rest, ...("managerId" in patch ? { managerId: patch.managerId ?? null } : {}), ...(focus === undefined ? {} : { currentFocus: focus }) };
    await saved((base) => api(`${base}/${id}`, "PATCH", body));
  },
  async pause(id: ID) {
    if (!current) return actions.pauseEmployee(id);
    await saved((base) => api(`${base}/${id}/pause`, "POST"));
  },
  async resume(id: ID) {
    if (!current) return actions.resumeEmployee(id);
    await saved((base) => api(`${base}/${id}/resume`, "POST"));
  },
  async fire(id: ID, reassignTo?: ID) {
    if (!current) return actions.fireEmployee(id, reassignTo);
    // One step on the server: the employee leaves, running work stops, and open tasks (also those of their subagents) go to the colleague or become unassigned.
    await saved((base) => api(`${base}/${id}/fire`, "POST", { reassignTo: reassignTo ?? null }));
  },
  async rehire(id: ID, managerId?: ID) {
    if (!current) return actions.rehireEmployee(id, managerId);
    await saved(async (base) => {
      await api(`${base}/${id}/rehire`, "POST");
      if (managerId) await api(`${base}/${id}`, "PATCH", { managerId });
    });
  },
};

const latestVersionId = (jdId: ID) => appStore.get().jobDescriptions.find((j) => j.id === jdId)!.versions.at(-1)!.id!;

export const jobs = {
  /** For employees without a job description, e.g. those hired before they were saved. */
  async create(employee: Employee) {
    await saved(async (base) => {
      const jd = await createJobDescription(employee.title, jdMarkdown(employee.title, employee.focus || "Describe the mission.", ["Describe the responsibilities."]));
      await api(`${base}/${employee.id}`, "PATCH", { jobDescriptionId: jd.id });
    });
  },
  /** A suggested rewrite of some text. Nothing is saved. The demo only removes filler words. */
  async refine(text: string, style: "clearer" | "shorter" | "formal"): Promise<string> {
    if (!current) return refineText(text);
    return (await api<{ text: string }>(`/orgs/${current.orgId}/projects/${current.projectId}/job-descriptions/refine`, "POST", { text, style })).text;
  },
  async saveDraft(jdId: ID, content: string) {
    if (!current) return actions.saveJobDescriptionDraft(jdId, content);
    await saved(() => api(`/orgs/${current!.orgId}/job-descriptions/${jdId}/versions`, "POST", { contentMd: content }));
  },
  async submit(jdId: ID) {
    if (!current) return actions.submitJobDescription(jdId);
    await saved(() => decide(latestVersionId(jdId), "submit"));
  },
  async approve(jdId: ID) {
    if (!current) return actions.approveJobDescription(jdId);
    await saved(() => decide(latestVersionId(jdId), "approve"));
  },
  async reject(jdId: ID) {
    if (!current) return actions.rejectJobDescription(jdId);
    await saved(() => decide(latestVersionId(jdId), "reject"));
  },
};

interface ApiMemory { id: string; employeeId: string; type: MemoryType; content: string; pinned: boolean; createdAt: string; editedAt: string | null; source?: string }

const toMemory = (m: ApiMemory): Memory => ({
  id: m.id, employeeId: m.employeeId, type: m.type, content: m.content, pinned: m.pinned, source: m.source === "learned" ? "learned" : "manual",
  createdAt: Date.parse(m.createdAt), editedAt: m.editedAt ? Date.parse(m.editedAt) : undefined,
});

/** Loaded when an employee's profile is opened; saved through the API for real workspaces. */
export const memory = {
  async load(employeeId: ID) {
    if (!current) return;
    const { data } = await api<{ data: ApiMemory[] }>(`/orgs/${current.orgId}/employees/${employeeId}/memories`);
    appStore.mutate((s) => { s.memories = [...s.memories.filter((m) => m.employeeId !== employeeId), ...data.map(toMemory)]; });
  },
  async add(employeeId: ID, content: string, type: MemoryType) {
    if (!current) return actions.addMemory(employeeId, content, type);
    await api(`/orgs/${current.orgId}/employees/${employeeId}/memories`, "POST", { content, type });
    await memory.load(employeeId);
  },
  async update(note: Memory, content: string) {
    if (!current) return actions.updateMemory(note.id, content);
    await api(`/orgs/${current.orgId}/memories/${note.id}`, "PATCH", { content });
    await memory.load(note.employeeId);
  },
  async togglePin(note: Memory) {
    if (!current) return actions.togglePinMemory(note.id);
    await api(`/orgs/${current.orgId}/memories/${note.id}`, "PATCH", { pinned: !note.pinned });
    await memory.load(note.employeeId);
  },
  async remove(note: Memory) {
    if (!current) return actions.deleteMemory(note.id);
    await api(`/orgs/${current.orgId}/memories/${note.id}`, "DELETE");
    await memory.load(note.employeeId);
  },
};

const taskUrl = (taskId: ID) => `/orgs/${current!.orgId}/tasks/${taskId}`;

type TaskPatch = Parameters<typeof actions.updateTask>[1];

/** Task operations: simulated in the demo, saved through the API for real workspaces. */
/** Stops or releases every AI employee of the open project. */
export async function setKillSwitch(on: boolean) {
  if (!current) return actions.setKillSwitch(on);
  const { orgId, projectId } = current;
  await saved(() => api(`/orgs/${orgId}/projects/${projectId}/kill-switch`, "POST", { paused: on }));
  appStore.mutate((s) => { s.killSwitch = on; });
}

/** Saves the project brief. The demo keeps it in the store; a real project saves it on the server, for admins and owners. */
export async function saveBrief(brief: string) {
  if (!current) return actions.updateBrief(brief);
  const { orgId, projectId } = current;
  await saved(() => api(`/orgs/${orgId}/projects/${projectId}`, "PATCH", { brief }));
  actions.updateBrief(brief);
}

interface EmailSettings { approvalEmails: boolean; emailSetUp: boolean; canDecide: boolean }

/** What the signed-in person is emailed about in the current organization. */
export const notifications = {
  load: () => api<EmailSettings>(`/orgs/${current!.orgId}/me/notifications`),
  save: (approvalEmails: boolean) => api<EmailSettings>(`/orgs/${current!.orgId}/me/notifications`, "PUT", { approvalEmails }),
};

export const board = {
  async create(input: TaskInput) {
    if (!current) return actions.createTask(input);
    const { orgId, projectId } = current;
    let id = "";
    await saved(async () => {
      ({ id } = await api<{ id: string }>(`/orgs/${orgId}/projects/${projectId}/tasks`, "POST", {
        title: input.title.trim(), descriptionMd: input.description || null, priority: input.priority,
        assigneeEmployeeId: input.assigneeId ?? null, dueAt: input.dueAt ? new Date(input.dueAt).toISOString() : null,
        labels: input.labels ?? [], sprintId: input.sprintId ?? null,
      }));
      if (input.status && input.status !== "backlog") await api(`${taskUrl(id)}/move`, "POST", { status: input.status });
    });
    return id;
  },
  async move(taskId: ID, status: TaskStatus) {
    if (!current) return void actions.moveTask(taskId, status);
    if (appStore.get().tasks.find((t) => t.id === taskId)?.status === status) return;
    // Show the card in its new column at once; the reload afterwards corrects it if saving fails.
    appStore.mutate((s) => {
      const t = s.tasks.find((x) => x.id === taskId);
      if (t) { t.status = status; t.order = Number.MAX_SAFE_INTEGER; }
    });
    await saved(() => api(`${taskUrl(taskId)}/move`, "POST", { status }));
  },
  async update(taskId: ID, patch: TaskPatch) {
    if (!current) return actions.updateTask(taskId, patch);
    const body = {
      ...(patch.title === undefined ? {} : { title: patch.title }),
      ...(patch.description === undefined ? {} : { descriptionMd: patch.description }),
      ...(patch.priority === undefined ? {} : { priority: patch.priority }),
      ...(patch.labels === undefined ? {} : { labels: patch.labels }),
      ...("sprintId" in patch ? { sprintId: patch.sprintId ?? null } : {}),
      // A task has one assignee, so choosing an employee also clears a person assigned through the API.
      ...("assigneeId" in patch ? { assigneeEmployeeId: patch.assigneeId ?? null, assigneeUserId: null } : {}),
    };
    await saved(() => api(taskUrl(taskId), "PATCH", body));
  },
  async remove(taskId: ID) {
    if (!current) return actions.deleteTask(taskId);
    await saved(() => api(taskUrl(taskId), "DELETE"));
  },
  async loadComments(taskId: ID) {
    if (!current) return;
    const { orgId } = current;
    const [comments, members, me] = await Promise.all([
      api<{ data: { id: string; authorUserId: string | null; authorEmployeeId?: string | null; bodyMd: string; createdAt: string }[] }>(`${taskUrl(taskId)}/comments`),
      api<{ data: { userId: string; name: string }[] }>(`/orgs/${orgId}/members`),
      api<{ id: string }>("/me"),
    ]);
    appStore.mutate((s) => {
      const t = s.tasks.find((x) => x.id === taskId);
      if (!t) return;
      t.comments = comments.data.map((c) => ({
        id: c.id, author: c.authorEmployeeId ?? "user", body: c.bodyMd, at: Date.parse(c.createdAt),
        authorName: c.authorEmployeeId ? undefined : c.authorUserId === me.id ? undefined : members.data.find((m) => m.userId === c.authorUserId)?.name ?? "Former member",
      }));
    });
  },
  async comment(taskId: ID, body: string) {
    if (!current) return actions.addComment(taskId, body);
    await api(`${taskUrl(taskId)}/comments`, "POST", { bodyMd: body });
    await board.loadComments(taskId);
  },
};

interface ApiRun { id: string; status: "running" | "succeeded" | "failed" | "cancelled"; resultMd: string | null; error: string | null; startedAt: string; finishedAt: string | null; filesRead: { path: string; chars: number }[]; documents: string[]; notes: { given: number; total: number } | null; meaning: boolean; steps?: { at: string; kind: "context" | "lookup" | "request" | "refused" | "check"; tool?: string; detail: string }[] }

/** How a step of a run reads in the task's history. */
const STEP_LABEL = { context: "Was given", lookup: "Looked up with", request: "Asked with", refused: "Was refused by", check: "Checked its own answer" };

export const agent = {
  /** Reloads a task's runs and, once none is running, the tasks themselves. */
  async loadRuns(taskId: ID) {
    if (!current) return;
    const { data } = await api<{ data: ApiRun[] }>(`${taskUrl(taskId)}/runs`);
    const runs = data.map((r) => ({
      id: r.id, status: r.status, costCents: 0, startedAt: Date.parse(r.startedAt), finishedAt: r.finishedAt ? Date.parse(r.finishedAt) : undefined,
      steps: [...(r.status === "running" && !r.error ? [] : r.notes ? [{ id: `${r.id}:notes`, at: Date.parse(r.startedAt), type: "tool_call" as const, label: `Given ${r.notes.given} of ${r.notes.total} notes: the pinned ones and those that match the task${r.meaning ? " (by words and by meaning)" : ""}` }] : []), ...(r.status === "running" && !r.error ? [] : r.documents).map((title, i) => ({
        id: `${r.id}:document:${i}`, at: Date.parse(r.startedAt), type: "tool_call" as const, label: `Given the document ${title}${r.meaning && title.endsWith("(parts)") ? " (chosen by words and by meaning)" : ""}`,
      })), ...(r.status === "running" && !r.error ? [] : r.filesRead).map((f) => ({
        id: `${r.id}:${f.path}`, at: Date.parse(r.startedAt), type: "tool_call" as const,
        label: `Read ${f.path} (${f.chars ? `${f.chars} characters` : "empty"})`,
      })), ...(r.steps ?? []).map((s, i) => ({
        id: `${r.id}:step:${i}`, at: Date.parse(s.at), type: "tool_call" as const,
        label: s.tool ? `${STEP_LABEL[s.kind]} ${s.tool}` : STEP_LABEL[s.kind], detail: s.detail,
      })), ...(r.status === "running" && !r.error ? [] : [{
        id: r.id, at: Date.parse(r.finishedAt ?? r.startedAt),
        ...(r.status === "succeeded"
          ? { type: "result" as const, label: "Answer", detail: r.resultMd ?? "" }
          : {
              type: "error" as const,
              label: r.status === "cancelled" ? "Cancelled" : r.status === "running" ? `Trying again after: ${r.error}` : r.error ?? "The run failed",
            }),
      }])],
    }));
    const wasRunning = appStore.get().tasks.find((t) => t.id === taskId)?.runs.some((r) => r.status === "running");
    appStore.mutate((s) => {
      const t = s.tasks.find((x) => x.id === taskId);
      if (t) t.runs = runs;
    });
    if (wasRunning && !runs.some((r) => r.status === "running")) await saved(async () => {});
  },
  /** `carryOn`: continue after an approval, while the task waits for review. */
  async start(taskId: ID, carryOn = false) {
    await saved(() => api(`${taskUrl(taskId)}/runs`, "POST", carryOn ? { continue: true } : undefined));
    await agent.loadRuns(taskId);
  },
  async cancel(taskId: ID, runId: ID) {
    await saved(() => api(`/orgs/${current!.orgId}/runs/${runId}/cancel`, "POST"));
    await agent.loadRuns(taskId);
  },
  async review(taskId: ID, decision: "accept" | "changes", note: string) {
    await saved(() => api(`${taskUrl(taskId)}/review`, "POST", { decision, note: note.trim() || undefined }));
    await board.loadComments(taskId);
  },
};

/** Decisions on what employees ask to do. A string edit is one subtask title per line. */
export async function decideApproval(approvalId: ID, decision: "approve" | "reject", edited?: string | { title: string; body: string; to?: string; cc?: string; bcc?: string; start?: string; end?: string; location?: string; rows?: string[][]; imageUrl?: string }, kind: "question" | "issue" | "pull" | "memory" | "slack" | "linear" | "notion" | "email" | "calendar" | "sheet" | "gitlab" | "facebook" | "instagram" = "issue") {
  if (!current) return actions.decideApproval(approvalId, decision === "approve" ? "approved" : "rejected", edited as string | undefined);
  const { orgId } = current;
  const before = proposedSubtasks(approvalId);
  // A Slack message or a Facebook post has only its text to edit.
  const onlyText = kind === "slack" || kind === "facebook" || kind === "question";
  const text = kind === "question" && typeof edited === "string" ? { question: { answer: edited } } : kind === "slack" && typeof edited === "string" ? { slack: { text: edited } } : kind === "facebook" && typeof edited === "string" ? { facebook: { message: edited } } : typeof edited === "object" ? (kind === "instagram" ? { instagram: { imageUrl: edited.imageUrl, caption: edited.body } } : kind === "sheet" ? { sheet: { rows: edited.rows } } : kind === "gitlab" ? { gitlab: { title: edited.title, description: edited.body } } : kind === "linear" ? { linear: { title: edited.title, description: edited.body } } : kind === "notion" ? { notion: { title: edited.title, text: edited.body } } : kind === "email" ? { email: { to: edited.to, cc: edited.cc ?? "", bcc: edited.bcc ?? "", subject: edited.title, body: edited.body } } : kind === "calendar" ? { calendar: { title: edited.title, start: edited.start, end: edited.end, description: edited.body, location: edited.location ?? "" } } : { [kind]: edited }) : {};
  const lines = typeof edited === "string" && !onlyText ? edited.split("\n").map((line) => line.trim()).filter(Boolean) : undefined;
  const notes = suggested.get(approvalId) ?? [];
  const change = !lines ? {}
    : kind === "memory" ? { memories: lines.map((content, i) => ({ content, type: notes.find((n) => n.content === content)?.type ?? notes[i]?.type ?? "fact" })) }
    : { subtasks: lines.map((title) => { const old = before.find((s) => s.title === title); return { title, description: old?.description, assigneeEmployeeId: old?.assigneeEmployeeId, assigneeName: old?.assigneeName }; }) };
  await saved(() => api(`/orgs/${orgId}/approvals/${approvalId}/decide`, "POST", { decision, ...change, ...text }));
}

/** Brings the board and who is working up to date with the database, including other people's changes. */
export async function syncLive() {
  if (!current) return;
  const { orgId, projectId } = current;
  const before = changes;
  const [tasks, approvals, { data: active }, inboxItems] = await Promise.all([
    fetchTasks(orgId, projectId, appStore.get().tasks),
    fetchApprovals(orgId, projectId),
    api<{ data: { id: string; taskId: string; employeeId: string; startedAt: string }[] }>(`/orgs/${orgId}/projects/${projectId}/active-runs`),
    // The bell must never break the board: if it cannot be read, the old one stays.
    api<{ data: ApiInboxItem[] }>(`/orgs/${orgId}/me/inbox`).then((r) => r.data, () => undefined),
  ]);
  if (current?.projectId !== projectId || before !== changes) return;
  if (inboxItems) {
    const mapped: Notification[] = inboxItems.map((i) => ({ id: i.id, text: i.title, body: i.body ?? undefined, link: i.link ?? undefined, at: Date.parse(i.createdAt), read: i.read }));
    if (JSON.stringify(mapped) !== JSON.stringify(appStore.get().notifications)) appStore.mutate((s) => { s.notifications = mapped; });
  }

  const state = appStore.get();
  const finished: ID[] = [];
  for (const task of tasks) {
    const now = active.find((r) => r.taskId === task.id);
    task.runs = state.tasks.find((t) => t.id === task.id)?.runs ?? [];
    if (now && !task.runs.some((r) => r.id === now.id)) {
      task.runs = [...task.runs, { id: now.id, status: "running", startedAt: Date.parse(now.startedAt), steps: [], costCents: 0 }];
    }
    if (!now && task.runs.some((r) => r.status === "running")) finished.push(task.id);
  }
  const busy = new Set(active.map((r) => r.employeeId));
  const presence = (e: Employee): Employee["presence"] => (busy.has(e.id) ? "working" : "idle");
  // Only publish real changes, so open forms are not re-rendered every few seconds.
  if (JSON.stringify(tasks) !== JSON.stringify(state.tasks) || JSON.stringify(approvals) !== JSON.stringify(state.approvals) || state.employees.some((e) => e.presence !== presence(e))) {
    appStore.mutate((s) => {
      s.tasks = tasks;
      s.approvals = approvals;
      for (const e of s.employees) e.presence = presence(e);
    });
  }
  // Loads the answer, and reloads employees so their spending is current.
  for (const taskId of finished) await agent.loadRuns(taskId);
}

interface ApiInboxItem { id: string; kind: string; title: string; body: string | null; link: string | null; read: boolean; createdAt: string }

/** Marks the person's bell items read: on the server for a real project, in the store for the demo. */
export async function markNotificationsRead() {
  if (!current) return actions.markNotificationsRead();
  const { orgId } = current;
  await api(`/orgs/${orgId}/me/inbox/read`, "POST", {});
  appStore.mutate((s) => s.notifications.forEach((n) => (n.read = true)));
}

export interface ActivityEntry {
  id: string; type: string; at: string; employeeId: ID | null; taskId: ID | null; taskNumber: number | null;
  taskTitle: string | null; actor: string | null; text: string | null; url: string | null;
}

/** The open project's activity feed, newest first. Pass the previous page's `next` for older entries. */
export async function loadActivity({ employeeId, before, limit }: { employeeId?: ID; before?: string; limit?: number } = {}) {
  if (!current) return { data: [] as ActivityEntry[], next: null };
  const query = new URLSearchParams({ ...(employeeId ? { employeeId } : {}), ...(before ? { before } : {}), ...(limit ? { limit: String(limit) } : {}) });
  return api<{ data: ActivityEntry[]; next: string | null }>(`/orgs/${current.orgId}/projects/${current.projectId}/activity?${query}`);
}

export interface DocumentSummary { id: ID; title: string; chars: number; updatedAt: string }
export interface DocumentHit { id: ID; title: string; snippet: string }
export interface DocumentLimits { documents: number; documentChars: number; projectChars: number }

/** The open project's documents. Only real projects; the demo has its own knowledge list. */
export const documents = {
  async list() {
    if (!current) throw new Error("No project is open");
    return api<{ data: DocumentSummary[]; limits: DocumentLimits }>(`/orgs/${current.orgId}/projects/${current.projectId}/documents`);
  },
  get: (id: ID) => api<{ title: string; content: string }>(`/orgs/${current!.orgId}/documents/${id}`),
  save: (id: ID | undefined, document: { title: string; content: string }) =>
    id ? api(`/orgs/${current!.orgId}/documents/${id}`, "PATCH", document)
      : api(`/orgs/${current!.orgId}/projects/${current!.projectId}/documents`, "POST", document),
  remove: (id: ID) => api(`/orgs/${current!.orgId}/documents/${id}`, "DELETE"),
  /** The documents that match what was typed, each with the best passage; `terms` are the words to mark. */
  search: (q: string) => api<{ data: DocumentHit[]; terms: string[] }>(`/orgs/${current!.orgId}/projects/${current!.projectId}/documents/search?${new URLSearchParams({ q })}`),
  /** The text of a public web page, for the form. Nothing is saved. */
  fromUrl: (url: string) => api<{ title: string; content: string }>(`/orgs/${current!.orgId}/projects/${current!.projectId}/documents/from-url`, "POST", { url }),
};

export interface ChatMessage { id: ID; sender: "user" | "employee"; content: string; suggestion?: { title: string; description: string } | null; createdAt: string }
/** A conversation the person archived. */
export interface ArchivedChat { archivedAt: string; messages: ChatMessage[] }

/** The person's own chat with an employee, in a real project. */
export const chat = {
  load: async (employeeId: ID) => (await api<{ data: ChatMessage[] }>(`/orgs/${current!.orgId}/employees/${employeeId}/chat`)).data,
  /** Returns the saved message and its answer. */
  send: async (employeeId: ID, message: string) => (await api<{ data: ChatMessage[] }>(`/orgs/${current!.orgId}/employees/${employeeId}/chat`, "POST", { message })).data,
  /** Like `send`, but `onText` gets each piece of the answer as it is written. */
  sendStreaming: async (employeeId: ID, message: string, onText: (piece: string) => void) =>
    (await apiStream<{ data: ChatMessage[] }>(`/orgs/${current!.orgId}/employees/${employeeId}/chat?stream=1`, { message }, onText)).data,
  clear: (employeeId: ID) => api(`/orgs/${current!.orgId}/employees/${employeeId}/chat`, "DELETE"),
  /** Keeps the current conversation in the archive and empties the chat. */
  archive: (employeeId: ID) => api(`/orgs/${current!.orgId}/employees/${employeeId}/chat/archive`, "POST"),
  archived: async (employeeId: ID) => (await api<{ data: ArchivedChat[] }>(`/orgs/${current!.orgId}/employees/${employeeId}/chat/archive`)).data,
  deleteArchived: (employeeId: ID) => api(`/orgs/${current!.orgId}/employees/${employeeId}/chat/archive`, "DELETE"),
};

export interface RecurringTask {
  id: ID; title: string; descriptionMd: string; priority: string; assigneeEmployeeId: ID | null;
  frequency: "daily" | "weekly" | "monthly"; hour: number; minute: number; weekday: number | null; dayOfMonth: number | null;
  timezone: string; autoRun: boolean; enabled: boolean; nextRunAt: string; lastRunAt: string | null;
}
export type RecurringInput = Omit<RecurringTask, "id" | "nextRunAt" | "lastRunAt">;

/** The open project's recurring tasks. Only real projects. */
const here = () => {
  if (!current) throw new Error("This page lost track of its project. Reload the page and try again.");
  return current;
};
export const recurring = {
  async list() {
    const { orgId, projectId } = here();
    return (await api<{ data: RecurringTask[] }>(`/orgs/${orgId}/projects/${projectId}/recurring-tasks`)).data;
  },
  create(input: RecurringInput) {
    const { orgId, projectId } = here();
    return api<RecurringTask>(`/orgs/${orgId}/projects/${projectId}/recurring-tasks`, "POST", input);
  },
  update: (id: ID, changes: Partial<RecurringInput>) => api<RecurringTask>(`/orgs/${here().orgId}/recurring-tasks/${id}`, "PATCH", changes),
  remove: (id: ID) => api(`/orgs/${here().orgId}/recurring-tasks/${id}`, "DELETE"),
};
