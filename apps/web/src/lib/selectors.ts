import type { AppState, Employee, ID, JDVersion, Task, TaskStatus } from "./types";

export const byId = (s: AppState, id: ID | undefined) => (id ? s.employees.find((e) => e.id === id) : undefined);

export const teammates = (s: AppState) => s.employees.filter((e) => e.kind === "teammate");
export const activeTeammates = (s: AppState) => teammates(s).filter((e) => e.status !== "fired");
export const subagentsOf = (s: AppState, id: ID) => s.employees.filter((e) => e.parentId === id && e.status !== "fired");
export const reportsOf = (s: AppState, id: ID) => s.employees.filter((e) => e.kind === "teammate" && e.managerId === id && e.status !== "fired");

/** Teammates without an active manager are roots of the org chart. */
export function orgRoots(s: AppState): Employee[] {
  return activeTeammates(s).filter((e) => !e.managerId || !activeTeammates(s).some((m) => m.id === e.managerId));
}

export const recentActivities = (s: AppState) => [...s.activities].sort((a, b) => b.at - a.at);

export const pendingApprovals = (s: AppState) => s.approvals.filter((a) => a.status === "pending");

export function latestVersion(s: AppState, jdId: ID): JDVersion | undefined {
  const jd = s.jobDescriptions.find((j) => j.id === jdId);
  return jd?.versions[jd.versions.length - 1];
}
export function approvedVersion(s: AppState, jdId: ID): JDVersion | undefined {
  const jd = s.jobDescriptions.find((j) => j.id === jdId);
  return jd ? [...jd.versions].reverse().find((v) => v.status === "approved") : undefined;
}

export function grantsFor(s: AppState, eid: ID) {
  return s.grants.filter((g) => g.employeeId === eid && g.enabled && s.integrations.find((i) => i.id === g.integrationId)?.status === "connected");
}

export function tasksByStatus(s: AppState, status: TaskStatus): Task[] {
  return s.tasks.filter((t) => t.status === status).sort((a, b) => a.order - b.order);
}

export function taskKey(s: AppState, t: Pick<Task, "number">) {
  return `${s.project.key}-${t.number}`;
}

export function activeRun(t: Task) {
  return t.runs.find((r) => r.status === "running" || r.status === "waiting_approval");
}

export function conversationsWith(s: AppState, eid: ID) {
  return s.conversations.filter((c) => c.participantIds.includes(eid)).sort((a, b) => b.startedAt - a.startedAt);
}

export const presenceLabel: Record<Employee["presence"], string> = {
  idle: "Idle",
  working: "Working",
  coordinating: "Coordinating",
  waiting: "Waiting for approval",
};

export function statusLabel(e: Employee): string {
  if (e.status === "fired") return "Disabled";
  if (e.status === "paused") return "Paused";
  return presenceLabel[e.presence];
}

export const TASK_COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: "backlog", label: "Backlog" },
  { status: "todo", label: "To do" },
  { status: "in_progress", label: "In progress" },
  { status: "waiting_approval", label: "Needs approval" },
  { status: "needs_review", label: "Needs review" },
  { status: "done", label: "Done" },
];

export const STATUS_LABEL: Record<TaskStatus, string> = {
  backlog: "Backlog", todo: "To do", in_progress: "In progress", waiting_approval: "Needs approval",
  needs_review: "Needs review", done: "Done", failed: "Failed",
};
