// Daily and weekly reports: counted from the data, in UTC. No model writes them, so they cost nothing and nothing in a task can steer them.
import { type Tx } from "../tools/types.js";
import * as model from "../models/reports.model.js";

const DAY_MS = 86_400_000;
export type ReportKind = "daily" | "weekly";
export const REPORT_KINDS: ReportKind[] = ["daily", "weekly"];

export interface Period {
  kind: ReportKind;
  /** First and last day, YYYY-MM-DD. */
  start: string;
  end: string;
  /** The same as moments: `from` is included, `to` (the start of the day after) is not. */
  from: Date;
  to: Date;
}

const dayOf = (d: Date) => d.toISOString().slice(0, 10);
const midnight = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** The period that holds `day`: that day, or the Monday to Sunday week it is in. */
export function periodFor(kind: ReportKind, day: string): Period {
  const d = midnight(day);
  const first = kind === "daily" ? d : new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY_MS);
  const last = kind === "daily" ? d : new Date(first.getTime() + 6 * DAY_MS);
  return { kind, start: dayOf(first), end: dayOf(last), from: first, to: new Date(last.getTime() + DAY_MS) };
}

/** The latest period that is over at `now`: yesterday, or last week. */
export function lastCompletePeriod(kind: ReportKind, now: Date): Period {
  const today = midnight(dayOf(now));
  return periodFor(kind, dayOf(new Date((kind === "daily" ? today.getTime() : today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY_MS) - DAY_MS)));
}

export const isOver = (period: Period, now: Date) => now.getTime() >= period.to.getTime();

interface TaskLine { key: string; title: string; assignee: string | null; due?: string | null }
export interface ReportData {
  v: 1;
  headline: string;
  counts: { created: number; completed: number; runs: number; runsFailed: number; approvalsAsked: number; approvalsDecided: number; costMicroUsd: number };
  /** How many tasks are in each state when the report was made. */
  statusNow: Record<string, number>;
  completed: TaskLine[];
  overdue: TaskLine[];
  dueSoon: TaskLine[];
  pendingApprovals: { summary: string; employee: string | null; waitingDays: number }[];
  failedRuns: { key: string; title: string; employee: string | null }[];
  employees: { id: string; name: string; title: string; completed: number; runs: number; failed: number; costMicroUsd: number }[];
  upcomingEvents: { title: string; day: string; at: string | null; kind: string }[];
  /** True when some lists were cut. */
  cut: boolean;
}

const LIST = 20;
const SHORT = 10;

/** Counts what happened in the period. `now` is when it is made (the "now" of the open items). */
export async function buildReport(tx: Tx, orgId: string, projectId: string, projectKey: string, period: Period, now: Date): Promise<ReportData> {
  const [tasksCount, done, overdue, dueSoon, runRows, failed, costRows, asked, decided, pending, staff, events] = await Promise.all([
    model.countTasks(tx, orgId, projectId, period.from, period.to),
    model.completedTasks(tx, orgId, projectId, period.from, period.to, LIST + 1),
    model.overdueTasks(tx, orgId, projectId, period.to, SHORT + 1),
    model.dueSoonTasks(tx, orgId, projectId, period.to, new Date(period.to.getTime() + 7 * DAY_MS), SHORT + 1),
    model.runsByEmployee(tx, orgId, projectId, period.from, period.to),
    model.failedRuns(tx, orgId, projectId, period.from, period.to, SHORT + 1),
    model.costByEmployee(tx, orgId, projectId, period.from, period.to),
    model.approvalsMade(tx, orgId, projectId, period.from, period.to),
    model.approvalsDecided(tx, orgId, projectId, period.from, period.to),
    model.pendingApprovals(tx, orgId, projectId, SHORT + 1),
    model.activeEmployees(tx, orgId, projectId),
    model.upcomingEvents(tx, orgId, projectId, dayOf(period.to), dayOf(new Date(period.to.getTime() + 7 * DAY_MS)), SHORT + 1),
  ]);
  const named = new Map((await model.employeeNames(tx, orgId, [...new Set([
    ...staff.map((s) => s.id), ...runRows.map((r) => r.employeeId), ...costRows.map((c) => c.employeeId), ...pending.map((p) => p.employeeId), ...failed.map((f) => f.employeeId),
    ...[...done, ...overdue, ...dueSoon].flatMap((t) => (t.assigneeEmployeeId ? [t.assigneeEmployeeId] : [])),
  ])])).map((e) => [e.id, e]));
  const who = (id: string | null) => (id ? named.get(id)?.name ?? null : null);
  const line = (t: { number: number; title: string; assigneeEmployeeId: string | null; dueAt: Date | null }): TaskLine => ({ key: `${projectKey}-${t.number}`, title: t.title.slice(0, 200), assignee: who(t.assigneeEmployeeId), due: t.dueAt?.toISOString() ?? null });

  const perEmployee = new Map<string, ReportData["employees"][number]>();
  const row = (id: string) => {
    let r = perEmployee.get(id);
    if (!r) perEmployee.set(id, r = { id, name: named.get(id)?.name ?? "Former employee", title: named.get(id)?.title ?? "", completed: 0, runs: 0, failed: 0, costMicroUsd: 0 });
    return r;
  };
  for (const s of staff) row(s.id);
  for (const r of runRows) { const e = row(r.employeeId); e.runs += r.n; if (r.status === "failed") e.failed += r.n; }
  for (const c of costRows) row(c.employeeId).costMicroUsd += c.micro ?? 0;
  for (const t of done) if (t.assigneeEmployeeId) row(t.assigneeEmployeeId).completed += 1;

  const sum = (rows: { n: number }[]) => rows.reduce((a, r) => a + r.n, 0);
  const counts = {
    created: tasksCount.created, completed: tasksCount.completed,
    runs: sum(runRows), runsFailed: sum(runRows.filter((r) => r.status === "failed")),
    approvalsAsked: sum(asked), approvalsDecided: sum(decided),
    costMicroUsd: costRows.reduce((a, c) => a + (c.micro ?? 0), 0),
  };
  const data: ReportData = {
    v: 1, headline: "", counts, statusNow: tasksCount.byStatus,
    completed: done.slice(0, LIST).map(line), overdue: overdue.slice(0, SHORT).map(line), dueSoon: dueSoon.slice(0, SHORT).map(line),
    pendingApprovals: pending.slice(0, SHORT).map((p) => ({ summary: p.summary.slice(0, 200), employee: who(p.employeeId), waitingDays: Math.max(0, Math.floor((now.getTime() - p.createdAt.getTime()) / DAY_MS)) })),
    failedRuns: failed.slice(0, SHORT).map((f) => ({ key: `${projectKey}-${f.number}`, title: f.title.slice(0, 200), employee: who(f.employeeId) })),
    employees: [...perEmployee.values()].sort((a, b) => b.completed - a.completed || b.runs - a.runs || a.name.localeCompare(b.name)),
    upcomingEvents: events.slice(0, SHORT).map((e) => ({ title: e.title.slice(0, 200), day: e.day, at: e.startsAt?.toISOString() ?? null, kind: e.kind })),
    cut: done.length > LIST || overdue.length > SHORT || dueSoon.length > SHORT || pending.length > SHORT || failed.length > SHORT || events.length > SHORT,
  };
  data.headline = headline(data);
  return data;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One sentence for the list of reports. */
export function headline(data: Pick<ReportData, "counts" | "overdue" | "pendingApprovals">): string {
  const { counts: c } = data;
  const parts = [`${plural(c.completed, "task")} finished`, `${plural(c.created, "task")} added`];
  if (c.runs) parts.push(`${plural(c.runs, "run")}${c.runsFailed ? `, ${c.runsFailed} failed` : ""}`);
  if (data.pendingApprovals.length) parts.push(`${plural(data.pendingApprovals.length, "request")} waiting for approval`);
  if (data.overdue.length) parts.push(`${data.overdue.length} overdue`);
  return `${parts.join(" · ")}.`;
}

/** Whether anything happened: an empty day or week is not worth a report of its own. */
export const hadActivity = (data: ReportData) => data.counts.created + data.counts.completed + data.counts.runs + data.counts.approvalsAsked + data.counts.approvalsDecided > 0;
