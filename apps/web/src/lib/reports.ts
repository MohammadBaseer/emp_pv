// Daily and weekly reports of a project. They are counted by the server from the project's data; nothing here is written by a model.
import { api } from "./api";
import { currentProject } from "./workspace";

export type ReportKind = "daily" | "weekly";

export interface ReportSummary {
  id: string;
  kind: ReportKind;
  periodStart: string;
  periodEnd: string;
  /** False while the period is not over: the report holds what happened so far. */
  final: boolean;
  createdAt: string;
  /** Made by itself at the end of the period, not asked for by a person. */
  automatic: boolean;
  headline: string;
}

interface TaskLine { key: string; title: string; assignee: string | null; due?: string | null }
export interface ReportData {
  v: 1;
  headline: string;
  counts: { created: number; completed: number; runs: number; runsFailed: number; approvalsAsked: number; approvalsDecided: number; costMicroUsd: number };
  statusNow: Record<string, number>;
  completed: TaskLine[];
  overdue: TaskLine[];
  dueSoon: TaskLine[];
  pendingApprovals: { summary: string; employee: string | null; waitingDays: number }[];
  failedRuns: { key: string; title: string; employee: string | null }[];
  employees: { id: string; name: string; title: string; completed: number; runs: number; failed: number; costMicroUsd: number }[];
  upcomingEvents: { title: string; day: string; at: string | null; kind: string }[];
  cut: boolean;
}
export type Report = Omit<ReportSummary, "headline"> & { id: string; projectId: string; data: ReportData };

export const reports = {
  async list(kind?: ReportKind): Promise<ReportSummary[]> {
    const project = currentProject();
    if (!project) return [];
    const { data } = await api<{ data: ReportSummary[] }>(`/orgs/${project.orgId}/projects/${project.projectId}/reports${kind ? `?kind=${kind}` : ""}`);
    return data;
  },
  async get(id: string) {
    return api<Report>(`/orgs/${currentProject()!.orgId}/reports/${id}`);
  },
  /** Counts what happened in the period that holds `day` (today when left out). */
  async make(kind: ReportKind, day?: string) {
    const { orgId, projectId } = currentProject()!;
    return api<{ id: string }>(`/orgs/${orgId}/projects/${projectId}/reports`, "POST", day ? { kind, day } : { kind });
  },
};

export const dollars = (micro: number) => (micro === 0 ? "$0" : micro < 10_000 ? `$${(micro / 1_000_000).toFixed(4)}` : `$${(micro / 1_000_000).toFixed(2)}`);

const STATES: Record<string, string> = { backlog: "Backlog", todo: "To do", in_progress: "In progress", waiting_approval: "Waiting for approval", needs_review: "Needs review", done: "Done", failed: "Failed" };
export const stateLabel = (status: string) => STATES[status] ?? status;

/** The period as words: "Wed 9 Dec 2026", or "7 – 13 Dec 2026". */
export function periodLabel(r: Pick<ReportSummary, "kind" | "periodStart" | "periodEnd">) {
  const fmt = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
  return r.kind === "daily"
    ? fmt(r.periodStart, { weekday: "short", day: "numeric", month: "short", year: "numeric" })
    : `${fmt(r.periodStart, { day: "numeric", month: "short" })} – ${fmt(r.periodEnd, { day: "numeric", month: "short", year: "numeric" })}`;
}

/** The report as plain text, to paste into a chat or an email. */
export function asText(report: Report, project: string): string {
  const d = report.data;
  const lines = [`${report.kind === "daily" ? "Daily" : "Weekly"} report, ${project}, ${periodLabel(report)}${report.final ? "" : " (so far)"}`, d.headline, ""];
  const list = (title: string, items: string[]) => { if (items.length) lines.push(`${title}:`, ...items.map((i) => `- ${i}`), ""); };
  list("Finished", d.completed.map((t) => `${t.key} ${t.title}${t.assignee ? ` (${t.assignee})` : ""}`));
  list("Overdue", d.overdue.map((t) => `${t.key} ${t.title}`));
  list("Waiting for approval", d.pendingApprovals.map((p) => `${p.summary}${p.employee ? ` (${p.employee})` : ""}`));
  list("Failed runs", d.failedRuns.map((f) => `${f.key} ${f.title}${f.employee ? ` (${f.employee})` : ""}`));
  list("Due next week", d.dueSoon.map((t) => `${t.key} ${t.title}`));
  list("Team", d.employees.filter((e) => e.completed || e.runs).map((e) => `${e.name}: ${e.completed} finished, ${e.runs} runs, ${dollars(e.costMicroUsd)}`));
  lines.push(`Cost: ${dollars(d.counts.costMicroUsd)}`);
  return lines.join("\n");
}
