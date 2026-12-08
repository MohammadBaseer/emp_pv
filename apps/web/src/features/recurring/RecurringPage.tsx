"use client";

import { useCallback, useEffect, useState } from "react";
import { LuPencil, LuPlus, LuRepeat, LuTrash2 } from "react-icons/lu";
import { ConfirmDialog, EmptyState, Modal, PageHeader, Switch, toast } from "@/components/ui";
import { useAppState } from "@/lib/store";
import { isDemo, recurring, type RecurringInput, type RecurringTask } from "@/lib/workspace";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const two = (n: number) => String(n).padStart(2, "0");
const zones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? ["UTC"];
  } catch {
    return ["UTC"];
  }
};
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

const blank = (): RecurringInput => ({
  title: "", descriptionMd: "", priority: "medium", assigneeEmployeeId: null, frequency: "weekly", hour: 9, minute: 0, weekday: 0, dayOfMonth: 1,
  timezone: browserZone(), autoRun: false, enabled: true,
});

function describe(r: RecurringInput) {
  const at = `${two(r.hour)}:${two(r.minute)}`;
  const when = r.frequency === "daily" ? "Every day" : r.frequency === "weekly" ? `Every ${DAYS[r.weekday ?? 0]}` : `On day ${r.dayOfMonth} of every month`;
  return `${when} at ${at} (${r.timezone})`;
}

export function RecurringPage() {
  const state = useAppState();
  const projectId = state.project.id;
  const [rules, setRules] = useState<RecurringTask[] | undefined>();
  const [draft, setDraft] = useState<(RecurringInput & { id?: string }) | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<RecurringTask | undefined>();
  const employees = state.employees.filter((e) => e.status !== "fired");
  const nameOf = (id: string | null) => state.employees.find((e) => e.id === id)?.name;

  const load = useCallback(async () => {
    try {
      setRules(await recurring.list());
    } catch (e) {
      setRules([]);
      toast((e as Error).message, "error");
    }
  }, []);
  useEffect(() => {
    if (!isDemo(projectId)) void load();
  }, [projectId, load]);

  if (isDemo(projectId)) {
    return (
      <>
        <PageHeader crumb={`${state.project.name} / Recurring tasks`} title="Recurring tasks" subtitle="Tasks that are made on a schedule." />
        <EmptyState icon={<LuRepeat />} title="Not in the demo" body="Open a real project to set up tasks that repeat." />
      </>
    );
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(undefined);
    const { id, ...input } = draft;
    try {
      if (id) await recurring.update(id, input);
      else await recurring.create(input);
      setDraft(undefined);
      toast(id ? "Recurring task saved" : "Recurring task added");
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(rule: RecurringTask, enabled: boolean) {
    try {
      await recurring.update(rule.id, { enabled });
      await load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  }

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Recurring tasks`} title="Recurring tasks"
        subtitle="A task is made on a schedule, such as a weekly report. The employee can start on it by itself."
        actions={<button className="btn btn-primary" onClick={() => { setError(undefined); setDraft(blank()); }}><LuPlus /> New recurring task</button>} />
      <div className="card">
        {rules === undefined ? <p className="muted" style={{ padding: 16 }}>Loading…</p> : rules.length === 0 ? (
          <EmptyState icon={<LuRepeat />} title="No recurring tasks yet" body="Add one, for example a weekly summary for an employee." />
        ) : rules.map((r) => (
          <div key={r.id} className="list-row" data-testid="recurring-row">
            <LuRepeat />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{r.title}</div>
              <div className="small muted">{describe(r)}{nameOf(r.assigneeEmployeeId) ? ` · ${nameOf(r.assigneeEmployeeId)}${r.autoRun ? " starts it by itself" : ""}` : ""}</div>
              <div className="small faint">{r.enabled ? `Next: ${new Date(r.nextRunAt).toLocaleString()}` : "Paused"}{r.lastRunAt ? ` · Last: ${new Date(r.lastRunAt).toLocaleString()}` : ""}</div>
            </div>
            <Switch checked={r.enabled} label={`${r.title} is on`} onChange={(v) => void toggle(r, v)} />
            <button className="btn btn-ghost btn-sm" aria-label={`Edit ${r.title}`} onClick={() => { setError(undefined); setDraft({ ...r }); }}><LuPencil /></button>
            <button className="btn btn-ghost btn-sm" aria-label={`Delete ${r.title}`} onClick={() => setRemoving(r)}><LuTrash2 /></button>
          </div>
        ))}
      </div>

      {draft && (
        <Modal wide title={draft.id ? "Edit recurring task" : "New recurring task"} onClose={() => setDraft(undefined)}
          footer={<>
            <button className="btn btn-ghost" onClick={() => setDraft(undefined)}>Cancel</button>
            <button className="btn btn-primary" disabled={saving || !draft.title.trim()} onClick={() => void save()}>Save</button>
          </>}>
          <label className="small muted" htmlFor="rec-title">Title</label>
          <input id="rec-title" className="input" style={{ width: "100%", marginBottom: 12 }} maxLength={200} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <label className="small muted" htmlFor="rec-text">What to do</label>
          <textarea id="rec-text" className="input" style={{ width: "100%", minHeight: 100, marginBottom: 12, resize: "vertical" }} value={draft.descriptionMd} onChange={(e) => setDraft({ ...draft, descriptionMd: e.target.value })} />
          <div className="row" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <div>
              <label className="small muted" htmlFor="rec-frequency">Repeats</label><br />
              <select id="rec-frequency" className="input" value={draft.frequency} onChange={(e) => setDraft({ ...draft, frequency: e.target.value as RecurringInput["frequency"] })}>
                <option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option>
              </select>
            </div>
            {draft.frequency === "weekly" && (
              <div>
                <label className="small muted" htmlFor="rec-weekday">Day</label><br />
                <select id="rec-weekday" className="input" value={draft.weekday ?? 0} onChange={(e) => setDraft({ ...draft, weekday: Number(e.target.value) })}>
                  {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                </select>
              </div>
            )}
            {draft.frequency === "monthly" && (
              <div>
                <label className="small muted" htmlFor="rec-day">Day of the month</label><br />
                <select id="rec-day" className="input" value={draft.dayOfMonth ?? 1} onChange={(e) => setDraft({ ...draft, dayOfMonth: Number(e.target.value) })}>
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="small muted" htmlFor="rec-time">Time</label><br />
              <input id="rec-time" className="input" type="time" value={`${two(draft.hour)}:${two(draft.minute)}`}
                onChange={(e) => { const [h, m] = e.target.value.split(":").map(Number); if (!Number.isNaN(h) && !Number.isNaN(m)) setDraft({ ...draft, hour: h!, minute: m! }); }} />
            </div>
            <div>
              <label className="small muted" htmlFor="rec-zone">Time zone</label><br />
              <select id="rec-zone" className="input" value={draft.timezone} onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}>
                {[...new Set(["UTC", draft.timezone, ...zones()])].map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </div>
          </div>
          <div className="row" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
            <div>
              <label className="small muted" htmlFor="rec-employee">Assigned to</label><br />
              <select id="rec-employee" className="input" value={draft.assigneeEmployeeId ?? ""}
                onChange={(e) => setDraft({ ...draft, assigneeEmployeeId: e.target.value || null, autoRun: e.target.value ? draft.autoRun : false })}>
                <option value="">Nobody</option>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
            <div>
              <label className="small muted" htmlFor="rec-priority">Priority</label><br />
              <select id="rec-priority" className="input" value={draft.priority} onChange={(e) => setDraft({ ...draft, priority: e.target.value })}>
                {["none", "low", "medium", "high", "urgent"].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
          </div>
          <label className="row" style={{ gap: 8 }}>
            <input type="checkbox" checked={draft.autoRun} disabled={!draft.assigneeEmployeeId} onChange={(e) => setDraft({ ...draft, autoRun: e.target.checked })} />
            <span>The employee starts working on it by itself (counts towards the daily limit and the budget)</span>
          </label>
          {error && <p role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
        </Modal>
      )}
      {removing && (
        <ConfirmDialog title="Delete recurring task" body="No more tasks will be made from it. Tasks already made stay." detail={<div>{removing.title}</div>} confirmLabel="Delete" danger
          onCancel={() => setRemoving(undefined)}
          onConfirm={async () => {
            try {
              await recurring.remove(removing.id);
              toast("Recurring task deleted");
              await load();
            } catch (e) {
              toast((e as Error).message, "error");
            }
            setRemoving(undefined);
          }} />
      )}
    </>
  );
}
