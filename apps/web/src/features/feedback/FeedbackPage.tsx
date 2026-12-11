"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LuInbox } from "react-icons/lu";
import { EmptyState, PageHeader, TimeAgo, toast } from "@/components/ui";
import { routes } from "@/lib/routes";
import { taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import { feedbackInbox, type NewFeedback } from "@/lib/inbox-calendar";
import { isDemo } from "@/lib/workspace";

export function FeedbackPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const [selected, setSelected] = useState<string | undefined>(state.feedback[0]?.id);
  const [assignee, setAssignee] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const real = !isDemo(projectId);
  useEffect(() => {
    if (real) feedbackInbox.load().catch((e: Error) => toast(e.message, "error"));
  }, [real, projectId]);
  const run = async (work: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    try {
      await work();
      if (done) toast(done);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };
  // The first item is opened until another is picked.
  const item = state.feedback.find((f) => f.id === selected) ?? state.feedback[0];
  const task = item?.taskId ? state.tasks.find((t) => t.id === item.taskId) : undefined;
  const sentimentCls = { positive: "success", neutral: "", negative: "danger" } as const;
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Feedback`} title="Feedback" subtitle="What customers and colleagues say. Turn it into work for the team."
        actions={real && !adding ? <button className="btn btn-primary" onClick={() => setAdding(true)}>Add feedback</button> : undefined} />
      {adding && <NewItem onClose={() => setAdding(false)} />}
      {state.feedback.length === 0 ? <div className="card"><EmptyState icon={<LuInbox />} title="No feedback yet" /></div> : (
        <div className="grid" style={{ gridTemplateColumns: "minmax(260px, 380px) minmax(0, 1fr)", alignItems: "start" }}>
          <div className="card" role="listbox" aria-label="Feedback">
            {state.feedback.map((f) => (
              <button key={f.id} role="option" aria-selected={f.id === item?.id} className="list-row" style={{ width: "100%", textAlign: "left", border: 0, background: f.id === item?.id ? "var(--primary-50)" : "transparent", flexDirection: "column", alignItems: "flex-start", gap: 6 }} onClick={() => setSelected(f.id)}>
                <div className="row small" style={{ width: "100%" }}>
                  <span className="badge">{f.source}</span>
                  <span className={`badge ${sentimentCls[f.sentiment]}`}>{f.sentiment}</span>
                  {f.status !== "new" && <span className="badge primary">{f.status}</span>}
                  <span className="spacer" />
                  <span className="faint"><TimeAgo at={f.at} /></span>
                </div>
                <span style={{ color: "var(--text-strong)" }}>{f.body}</span>
              </button>
            ))}
          </div>
          {item && (
            <div className="card card-pad">
              <div className="small muted">From {item.author} via {item.source}</div>
              <p style={{ fontSize: 18, color: "var(--text-strong)" }}>{item.body}</p>
              {item.status === "new" && (
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <select className="select" aria-label="Assign to" style={{ width: 220 }} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                    <option value="">Unassigned</option>
                    {state.employees.filter((e) => e.status === "active").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                  </select>
                  <button className="btn btn-primary" disabled={busy} onClick={() => void run(() => feedbackInbox.convert(item.id, assignee || undefined), "Task created in Backlog")}>Convert to task</button>
                  <button className="btn btn-ghost" disabled={busy} onClick={() => void run(() => feedbackInbox.dismiss(item.id))}>Dismiss</button>
                </div>
              )}
              {task && <p>Converted to <Link className="link-btn" href={`${routes.kanban(projectId)}?task=${task.id}`}>{taskKey(state, task)}</Link>.</p>}
              {item.status === "dismissed" && <p className="muted">Dismissed.</p>}
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** Writing down what someone said. */
function NewItem({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState<NewFeedback>({ source: "other", author: "", body: "", sentiment: "neutral" });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await feedbackInbox.add({ ...form, author: form.author.trim(), body: form.body.trim() });
      toast("Feedback added");
      onClose();
    } catch (e) {
      toast((e as Error).message, "error");
      setBusy(false);
    }
  };
  return (
    <form className="card card-pad stack" aria-label="New feedback" style={{ marginBottom: 20 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <div className="field" style={{ flex: "1 1 200px" }}>
          <label htmlFor="feedback-author">Who said it</label>
          <input id="feedback-author" className="input" maxLength={100} value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="feedback-source">How it came in</label>
          <select id="feedback-source" className="select" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value as NewFeedback["source"] })}>
            <option value="email">Email</option>
            <option value="slack">Slack</option>
            <option value="form">Form</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="feedback-mood">Mood</label>
          <select id="feedback-mood" className="select" value={form.sentiment} onChange={(e) => setForm({ ...form, sentiment: e.target.value as NewFeedback["sentiment"] })}>
            <option value="positive">Positive</option>
            <option value="neutral">Neutral</option>
            <option value="negative">Negative</option>
          </select>
        </div>
      </div>
      <div className="field">
        <label htmlFor="feedback-body">What they said</label>
        <textarea id="feedback-body" className="textarea" maxLength={5000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
      </div>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !form.author.trim() || !form.body.trim()}>Save feedback</button>
      </div>
    </form>
  );
}
