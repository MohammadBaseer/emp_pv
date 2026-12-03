"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";
import { LuCpu } from "react-icons/lu";
import { EmptyState, PageHeader, toast } from "@/components/ui";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { money } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";

interface Model { id: string; name: string; tier: "free" | "paid"; input: number; output: number; note: string }
interface Settings { models: Model[]; selected: string | null; default: string; configured: boolean; pricesAsOf: string }
type Filter = "all" | Model["tier"];

/** Which AI model this project's employees use. */
export function ModelPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/model`;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [canChange, setCanChange] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [saving, setSaving] = useState(false);
  const [usage, setUsage] = useState<{ runsToday: number; dailyRunLimit: number } | null>(null);
  const [loadError, setLoadError] = useState("");
  const demo = isDemo(projectId);

  useEffect(() => {
    if (demo || !orgId) return;
    Promise.all([api<Settings>(url), api<Me>("/me"), api<{ runsToday: number; dailyRunLimit: number }>(`/orgs/${orgId}/projects/${projectId}/usage`)]).then(([loaded, me, used]) => {
      setSettings(loaded);
      setUsage(used);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setLoadError(e.message));
  }, [demo, orgId, url, projectId]);

  const choose = async (model: string | null) => {
    setSaving(true);
    try {
      setSettings(await api<Settings>(url, "PUT", { model }));
      toast("Model saved");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setSaving(false);
  };

  const header = <PageHeader crumb={`${state.project.name} / AI model`} title="AI model" subtitle="The model your AI employees use when they work on a task in this project." />;
  if (demo) return <>{header}<div className="card"><EmptyState icon={<LuCpu />} title="The demo uses simulated runs. Open your own project to choose a model." /></div></>;
  if (loadError) return <>{header}<p className="error-text" role="alert">{loadError}</p></>;
  if (!settings) return <>{header}<p className="muted">Loading models…</p></>;

  const active = settings.selected ?? settings.default;
  const shown = settings.models.filter((m) => filter === "all" || m.tier === filter);
  return (
    <>
      {header}
      {!settings.configured && <p className="error-text" role="alert">No API key is set, so employees can&apos;t run yet. Add GEMINI_API_KEY to the API settings.</p>}
      <div className="card card-pad row" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        <div>
          <div className="small muted">In use</div>
          <strong data-testid="active-model">{settings.models.find((m) => m.id === active)?.name ?? active}</strong>
          {!settings.selected && <span className="small muted"> · server default</span>}
        </div>
        <span className="spacer" />
        {settings.selected && canChange && <button className="btn btn-ghost btn-sm" disabled={saving} onClick={() => choose(null)}>Use server default</button>}
        {(["all", "free", "paid"] as const).map((f) => (
          <button key={f} className={clsx("btn btn-sm", filter === f ? "btn-primary" : "btn-ghost")} aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {f === "all" ? "All" : f === "free" ? "Free" : "Paid"}
          </button>
        ))}
      </div>
      {usage && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <strong data-testid="runs-today">{usage.runsToday} of {usage.dailyRunLimit} runs used today</strong>
          <p className="small muted" style={{ margin: "4px 0 12px" }}>Shared by the whole organization; resets at midnight UTC.</p>
          {state.employees.filter((e) => e.status !== "fired").map((e) => (
            <div key={e.id} className="row small" style={{ padding: "4px 0" }}>
              <span>{e.name}</span>
              <span className="spacer" />
              <span>{money(e.spentCents)} {e.monthlyBudgetCents ? `of ${money(e.monthlyBudgetCents)}` : "(no budget limit)"} this month</span>
            </div>
          ))}
          <p className="small faint" style={{ marginBottom: 0 }}>Estimated from list prices, even on the free tier. Set budgets on each employee&apos;s settings tab; $0 means no limit.</p>
        </div>
      )}

      <div className="grid grid-3" role="radiogroup" aria-label="AI model">
        {shown.map((m) => (
          <label key={m.id} className={clsx("tool-card", m.id === active && "on")} data-testid={`model-${m.id}`} style={{ cursor: canChange ? "pointer" : "default" }}>
            <div className="row">
              <input type="radio" name="model" aria-label={m.name} checked={m.id === active} disabled={!canChange || saving} onChange={() => choose(m.id)} />
              <span className="tool-name">{m.name}</span>
              <span className="spacer" />
              <span className={clsx("badge", m.tier === "free" ? "success" : "warning")}>{m.tier === "free" ? "Free" : "Paid"}</span>
            </div>
            <div className="small muted">{m.note}</div>
            <div className="small">{m.tier === "free" ? "Free within Google's limits. When billed: " : "Billed: "}${m.input} in / ${m.output} out per million tokens</div>
            <div className="small faint mono">{m.id}</div>
          </label>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 16 }}>
        Prices checked {settings.pricesAsOf}; confirm them with Google. On the free tier Google may use your content to improve its products, depending on your region.
        {!canChange && " Only admins and owners can change the model."}
      </p>
    </>
  );
}
