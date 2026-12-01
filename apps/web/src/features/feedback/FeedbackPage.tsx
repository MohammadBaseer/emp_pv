"use client";

import Link from "next/link";
import { useState } from "react";
import { LuInbox } from "react-icons/lu";
import { EmptyState, PageHeader, TimeAgo, toast } from "@/components/ui";
import { routes } from "@/lib/routes";
import { taskKey } from "@/lib/selectors";
import { actions, useAppState } from "@/lib/store";

export function FeedbackPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const [selected, setSelected] = useState<string | undefined>(state.feedback[0]?.id);
  const [assignee, setAssignee] = useState("");
  const item = state.feedback.find((f) => f.id === selected);
  const task = item?.taskId ? state.tasks.find((t) => t.id === item.taskId) : undefined;
  const sentimentCls = { positive: "success", neutral: "", negative: "danger" } as const;
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Feedback`} title="Feedback" subtitle="What customers and colleagues say. Turn it into work for the team." />
      {state.feedback.length === 0 ? <div className="card"><EmptyState icon={<LuInbox />} title="No feedback yet" /></div> : (
        <div className="grid" style={{ gridTemplateColumns: "minmax(260px, 380px) minmax(0, 1fr)", alignItems: "start" }}>
          <div className="card" role="listbox" aria-label="Feedback">
            {state.feedback.map((f) => (
              <button key={f.id} role="option" aria-selected={f.id === selected} className="list-row" style={{ width: "100%", textAlign: "left", border: 0, background: f.id === selected ? "var(--primary-50)" : "transparent", flexDirection: "column", alignItems: "flex-start", gap: 6 }} onClick={() => setSelected(f.id)}>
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
                  <button className="btn btn-primary" onClick={() => { actions.convertFeedback(item.id, assignee || undefined); toast("Task created in Backlog"); }}>Convert to task</button>
                  <button className="btn btn-ghost" onClick={() => actions.dismissFeedback(item.id)}>Dismiss</button>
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
