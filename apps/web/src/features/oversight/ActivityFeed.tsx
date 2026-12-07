"use client";

// The activity feed of a real project. The demo project has its own page with rollback.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { LuActivity, LuRefreshCw } from "react-icons/lu";
import { EmptyState, PageHeader, TimeAgo } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { routes } from "@/lib/routes";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import { loadActivity, type ActivityEntry } from "@/lib/workspace";

/** What happened, and whether a person or the employee is named first. */
const WHAT: Record<string, [string, "person" | "employee"]> = {
  run_started: ["started work on", "employee"],
  run_succeeded: ["finished work on", "employee"],
  run_failed: ["could not finish", "employee"],
  run_cancelled: ["stopped (run cancelled) work on", "employee"],
  approval_requested: ["asked for approval on", "employee"],
  approval_approved: ["approved a request on", "person"],
  approval_automatic: ["saved without asking on", "employee"],
  approval_rejected: ["rejected a request on", "person"],
  approval_expired: ["had a request expire (nobody decided) on", "employee"],
  task_created: ["created", "person"],
  task_done: ["moved to Done:", "person"],
  comment: ["commented on", "person"],
  employee_hired: ["was hired", "employee"],
  employee_fired: ["was let go", "employee"],
};

export function ActivityRow({ entry, projectId }: { entry: ActivityEntry; projectId: string }) {
  const state = useAppState();
  const employee = entry.employeeId ? byId(state, entry.employeeId)?.name : undefined;
  const [what, who] = WHAT[entry.type] ?? [entry.type, "person"];
  // Who moved a card to Done is not recorded.
  const subject = entry.type === "task_done" ? "" : who === "employee" ? (employee ?? "An employee") : (entry.actor ?? "Someone");
  return (
    <div className="list-row" data-testid="activity-row">
      <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
        {subject && <><strong>{subject}</strong> </>}{subject ? what : "Moved to Done:"}
        {entry.taskId && <> <Link className="link-btn" href={`${routes.kanban(projectId)}?task=${entry.taskId}`}>{taskKey(state, { number: entry.taskNumber! })} {entry.taskTitle}</Link></>}
        {entry.type === "run_started" && entry.actor && <span className="muted"> · asked by {entry.actor}</span>}
        {entry.text && <span className="small muted" style={{ display: "block" }}>{entry.text}</span>}
        {entry.url && <a className="link-btn small" href={entry.url} target="_blank" rel="noreferrer">{entry.url.includes("slack.com") ? "Open in Slack" : entry.url.includes("linear.app") ? "Open in Linear" : entry.url.includes("notion.so") ? "Open in Notion" : entry.url.includes("mail.google.com") ? "Open in Gmail" : entry.url.includes("google.com/calendar") ? "Open in Calendar" : "Open on GitHub"}</a>}
      </span>
      <span className="small faint" title={formatDateTime(Date.parse(entry.at))}><TimeAgo at={Date.parse(entry.at)} /></span>
    </div>
  );
}

export function ActivityFeed() {
  const state = useAppState();
  const [employeeId, setEmployeeId] = useState("");
  const [entries, setEntries] = useState<ActivityEntry[]>();
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Only the answer to the latest request is shown, so a slow one cannot overwrite a newer filter.
  const latest = useRef(0);

  const load = useCallback(async (before?: string) => {
    const request = ++latest.current;
    setLoading(true);
    setError("");
    try {
      const page = await loadActivity({ employeeId, before });
      if (request !== latest.current) return;
      setEntries((old) => (before ? [...(old ?? []), ...page.data] : page.data));
      setNext(page.next);
    } catch (e) {
      if (request === latest.current) setError((e as Error).message);
    } finally {
      if (request === latest.current) setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    setEntries(undefined);
    setNext(null);
    void load();
  }, [load]);

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Activity`} title="Activity" subtitle="What your employees and your team did in this project, newest first."
        actions={
          <div className="row">
            <button className="btn btn-ghost" onClick={() => void load()} disabled={loading}><LuRefreshCw /> Refresh</button>
            <select className="select" aria-label="Filter by employee" style={{ width: 220 }} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              <option value="">Everyone</option>
              {state.employees.filter((e) => e.kind === "teammate").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
        } />
      {error && <p role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
      <div className="card">
        {!entries ? !error && <p className="muted" style={{ padding: 16 }}>Loading…</p>
          : entries.length === 0 ? <EmptyState icon={<LuActivity />} title="No activity yet" body="Tasks, runs, approvals, comments and hires appear here." />
          : entries.map((entry) => <ActivityRow key={entry.id} entry={entry} projectId={state.project.id} />)}
      </div>
      {next && <button className="btn" style={{ marginTop: 12 }} onClick={() => void load(next)} disabled={loading}>Show older</button>}
    </>
  );
}

/** The newest entries, for the dashboard. */
export function RecentActivity() {
  const projectId = useAppState().project.id;
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  useEffect(() => {
    let stale = false;
    // The dashboard works without this list; the Activity page shows the error.
    loadActivity({ limit: 5 }).then((page) => { if (!stale) setEntries(page.data); }, () => {});
    return () => { stale = true; };
  }, [projectId]);
  return entries.length === 0 ? <p className="muted">Nothing yet.</p> : entries.map((entry) => <ActivityRow key={entry.id} entry={entry} projectId={projectId} />);
}
