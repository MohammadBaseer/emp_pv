"use client";

import clsx from "clsx";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { LuClipboardCopy, LuFileText } from "react-icons/lu";
import { EmptyState, PageHeader, toast } from "@/components/ui";
import { asText, dollars, periodLabel, reports, stateLabel, type Report, type ReportKind, type ReportSummary } from "@/lib/reports";
import { useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";

const NAMES: Record<ReportKind, string> = { daily: "Daily", weekly: "Weekly" };

function Section({ title, empty, children }: { title: string; empty?: string; children?: ReactNode[] }) {
  const items = children ?? [];
  return (
    <section className="rp-section">
      <h3>{title}</h3>
      {items.length ? <ul>{items}</ul> : <p className="small muted">{empty ?? "Nothing."}</p>}
    </section>
  );
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: "danger" | "success" }) {
  return <div className={clsx("rp-stat", tone)}><span className="small muted">{label}</span><strong>{value}</strong></div>;
}

/** One report. All text in it comes from tasks and requests, and is shown only as text. */
function ReportView({ report, project }: { report: Report; project: string }) {
  const d = report.data;
  const c = d.counts;
  return (
    <div className="card rp-view" data-testid="report">
      <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <h2 style={{ margin: 0 }}>{NAMES[report.kind]} report · <span suppressHydrationWarning>{periodLabel(report)}</span></h2>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            {report.final ? "Complete." : "The period is not over: this is what happened so far."} {report.automatic ? "Made by itself when the period ended." : "Made on request."}
          </p>
        </div>
        <button className="btn btn-secondary btn-sm" onClick={() => void navigator.clipboard.writeText(asText(report, project)).then(() => toast("Report copied"), () => toast("Could not copy", "error"))}>
          <LuClipboardCopy aria-hidden /> Copy as text
        </button>
      </div>
      <p className="rp-headline">{d.headline}</p>
      <div className="rp-stats">
        <Stat label="Tasks finished" value={c.completed} tone={c.completed ? "success" : undefined} />
        <Stat label="Tasks added" value={c.created} />
        <Stat label="Runs" value={c.runs} />
        <Stat label="Failed runs" value={c.runsFailed} tone={c.runsFailed ? "danger" : undefined} />
        <Stat label="Requests asked" value={c.approvalsAsked} />
        <Stat label="Requests decided" value={c.approvalsDecided} />
        <Stat label="Cost" value={dollars(c.costMicroUsd)} />
      </div>

      <div className="rp-columns">
        <Section title="Finished" empty="No task was finished in this period.">
          {d.completed.map((t, i) => <li key={`${t.key}-${i}`}><strong>{t.key}</strong> {t.title}{t.assignee && <span className="muted"> · {t.assignee}</span>}</li>)}
        </Section>
        <div>
          <Section title="Needs attention" empty="Nothing is overdue, waiting or failing.">
            {[
              ...d.overdue.map((t, i) => <li key={`o${i}`}><span className="badge danger">Overdue</span> <strong>{t.key}</strong> {t.title}</li>),
              ...d.pendingApprovals.map((p, i) => <li key={`p${i}`}><span className="badge warning">Waiting {p.waitingDays ? `${p.waitingDays} d` : "today"}</span> {p.summary}{p.employee && <span className="muted"> · {p.employee}</span>}</li>),
              ...d.failedRuns.map((f, i) => <li key={`f${i}`}><span className="badge danger">Run failed</span> <strong>{f.key}</strong> {f.title}{f.employee && <span className="muted"> · {f.employee}</span>}</li>),
            ]}
          </Section>
          <Section title="Due in the next 7 days" empty="Nothing is due.">
            {d.dueSoon.map((t, i) => <li key={`${t.key}-${i}`}><strong>{t.key}</strong> {t.title}{t.due && <span className="muted" suppressHydrationWarning> · {new Date(t.due).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span>}</li>)}
          </Section>
          <Section title="On the calendar next" empty="No team events in the next 7 days.">
            {d.upcomingEvents.map((e, i) => <li key={`${e.title}-${i}`}>{e.title}<span className="muted" suppressHydrationWarning> · {new Date(`${e.day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</span></li>)}
          </Section>
        </div>
      </div>

      <h3 style={{ marginTop: 18 }}>Team</h3>
      {d.employees.length === 0 ? <p className="small muted">No AI employees in this project yet.</p> : (
        <table className="table rp-team">
          <thead><tr><th>Employee</th><th>Finished</th><th>Runs</th><th>Failed</th><th>Cost</th></tr></thead>
          <tbody>
            {d.employees.map((e) => <tr key={e.id}><td><strong>{e.name}</strong><div className="small muted">{e.title}</div></td><td>{e.completed}</td><td>{e.runs}</td><td>{e.failed}</td><td>{dollars(e.costMicroUsd)}</td></tr>)}
          </tbody>
        </table>
      )}

      <h3 style={{ marginTop: 18 }}>Where all tasks are now</h3>
      <div className="rp-states">
        {Object.entries(d.statusNow).map(([status, n]) => <span key={status} className="badge">{stateLabel(status)}: {n}</span>)}
        {Object.keys(d.statusNow).length === 0 && <span className="small muted">No tasks yet.</span>}
      </div>
      {d.cut && <p className="small muted" style={{ marginTop: 10 }}>Some lists are cut to the first entries.</p>}
    </div>
  );
}

export function ReportsPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const real = !isDemo(projectId);
  const [kind, setKind] = useState<ReportKind>("daily");
  const [list, setList] = useState<ReportSummary[]>();
  const [picked, setPicked] = useState<string>();
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!real) return;
    reports.list(kind).then((l) => { setList(l); setPicked((p) => (p && l.some((r) => r.id === p) ? p : l[0]?.id)); }, (e: Error) => toast(e.message, "error"));
  }, [real, kind]);
  useEffect(load, [load, projectId]);
  useEffect(() => {
    setReport(undefined);
    if (!real || !picked) return;
    let current = true;
    reports.get(picked).then((r) => { if (current) setReport(r); }, (e: Error) => toast(e.message, "error"));
    return () => { current = false; };
  }, [real, picked]);

  const make = async (which: ReportKind) => {
    setBusy(true);
    try {
      const made = await reports.make(which);
      toast(`${NAMES[which]} report made`);
      if (which !== kind) setKind(which);
      setPicked(made.id);
      // The list is read again, so that the new report is in it.
      const l = await reports.list(which);
      setList(l);
      setReport(await reports.get(made.id));
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Reports`} title="Reports" subtitle="What the team did: a daily summary and a weekly report, counted from the project's tasks, runs and requests."
        actions={real ? (
          <div className="row" style={{ gap: 8 }}>
            <button className="btn btn-secondary" disabled={busy} onClick={() => void make("daily")}>Make today&apos;s report</button>
            <button className="btn btn-primary" disabled={busy} onClick={() => void make("weekly")}>Make this week&apos;s report</button>
          </div>
        ) : undefined} />
      {!real ? (
        <div className="card"><EmptyState icon={<LuFileText />} title="Reports belong to a real workspace" body="The demo project keeps no history to count. Open your own workspace to see daily and weekly reports." /></div>
      ) : (
        <div className="rp">
          <aside>
            <div className="tc-tabs" role="tablist" aria-label="Kind of report" style={{ marginBottom: 12 }}>
              {(["daily", "weekly"] as const).map((k) => <button key={k} role="tab" aria-selected={kind === k} className={clsx(kind === k && "on")} onClick={() => setKind(k)}>{NAMES[k]}</button>)}
            </div>
            <div className="card rp-list">
              {list === undefined && <p className="small muted" style={{ padding: 16 }}>Loading…</p>}
              {list?.length === 0 && <p className="small muted" style={{ padding: 16 }}>No {kind} report yet. One is made by itself when a day or week with activity ends, or make one now.</p>}
              {list?.map((r) => (
                <button key={r.id} className={clsx("rp-item", picked === r.id && "on")} onClick={() => setPicked(r.id)} aria-current={picked === r.id}>
                  <strong suppressHydrationWarning>{periodLabel(r)}</strong>
                  <span className="small muted">{r.headline}</span>
                  {!r.final && <span className="badge">So far</span>}
                </button>
              ))}
            </div>
          </aside>
          <main>{report ? <ReportView report={report} project={state.project.name} /> : list?.length ? <p className="muted">Loading…</p> : null}</main>
        </div>
      )}
    </>
  );
}
