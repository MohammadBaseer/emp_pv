"use client";

import { useState } from "react";
import { LuActivity, LuUndo2 } from "react-icons/lu";
import { AppTile, ConfirmDialog, EmptyState, PageHeader, TimeAgo, toast } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { byId, recentActivities } from "@/lib/selectors";
import { actions, useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";
import { ActivityFeed } from "./ActivityFeed";

export function ActivityPage() {
  const projectId = useAppState().project.id;
  return isDemo(projectId) ? <DemoActivity /> : <ActivityFeed />;
}

function DemoActivity() {
  const state = useAppState();
  const [employee, setEmployee] = useState("");
  const [rollbackId, setRollbackId] = useState<string | null>(null);
  const rows = recentActivities(state).filter((a) => !employee || a.employeeId === employee);
  const target = state.activities.find((a) => a.id === rollbackId);
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Activity`} title="Activity" subtitle="Every action your employees took in your apps. Roll back the ones you don't want."
        actions={
          <select className="select" aria-label="Filter by employee" style={{ width: 220 }} value={employee} onChange={(e) => setEmployee(e.target.value)}>
            <option value="">All employees</option>
            {state.employees.filter((e) => e.kind === "teammate").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        } />
      <div className="card">
        {rows.length === 0 ? <EmptyState icon={<LuActivity />} title="No activity yet" /> : rows.map((a) => {
          const i = state.integrations.find((x) => x.id === a.integrationId);
          return (
            <div key={a.id} className="list-row" data-testid="activity-row">
              {i ? <AppTile integration={i} size="sm" /> : <LuActivity />}
              <span style={{ flex: 1 }}><strong>{byId(state, a.employeeId)?.name ?? "System"}</strong> · {a.summary}</span>
              <span className="small faint" style={{ width: 90 }}><TimeAgo at={a.at} /></span>
              {a.rollback === "available" && <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => setRollbackId(a.id)}><LuUndo2 /> Rollback</button>}
              {a.rollback === "rolled_back" && <span className="badge">Rolled back</span>}
              {a.rollback === "none" && <span className="small faint" title="This action has no undo">Not reversible</span>}
            </div>
          );
        })}
      </div>
      {target && (
        <ConfirmDialog
          title="Confirm rollback"
          body="Are you sure you want to roll back this activity? This reverts the changes made during it."
          detail={<><div>{target.summary}</div><div className="small muted" suppressHydrationWarning>{formatDateTime(target.at)}</div></>}
          confirmLabel="Confirm rollback"
          danger
          onCancel={() => setRollbackId(null)}
          onConfirm={() => { actions.rollbackActivity(target.id); setRollbackId(null); toast("Activity rolled back"); }}
        />
      )}
    </>
  );
}
