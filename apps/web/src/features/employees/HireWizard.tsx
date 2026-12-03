"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { LuArrowLeft, LuArrowRight, LuCheck, LuPlus, LuTrash2 } from "react-icons/lu";
import { AppTile, Markdown, PageHeader, Switch, toast } from "@/components/ui";
import { jdMarkdown, ROLE_TEMPLATES } from "@/lib/seed";
import { routes } from "@/lib/routes";
import { useAppState } from "@/lib/store";
import { team } from "@/lib/workspace";
import type { Autonomy } from "@/lib/types";
import { AUTONOMY_HELP, AUTONOMY_LABEL } from "./shared";

const STEPS = ["Role", "Identity", "Job description", "Team & tools", "Autonomy & budget", "Review"] as const;

export function HireWizard({ projectId }: { projectId: string }) {
  const state = useAppState();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [roleId, setRoleId] = useState<string>("");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [mission, setMission] = useState("");
  const [resp, setResp] = useState<string[]>([""]);
  const [managerId, setManagerId] = useState(state.employees.find((e) => e.kind === "teammate" && e.status === "active" && !e.managerId)?.id ?? "");
  const [tools, setTools] = useState<string[]>([]);
  const [autonomy, setAutonomy] = useState<Autonomy>("ask_before_external");
  const [budget, setBudget] = useState("100");
  const [callable, setCallable] = useState(true);
  const [touched, setTouched] = useState(false);
  const [hiring, setHiring] = useState(false);

  const connected = state.integrations.filter((i) => i.status === "connected");
  const managers = state.employees.filter((e) => e.kind === "teammate" && e.status === "active");
  const nameTaken = state.employees.some((e) => e.name.toLowerCase() === name.trim().toLowerCase() && e.status !== "fired");
  const responsibilities = resp.map((r) => r.trim()).filter(Boolean);

  const errors: Record<number, string | undefined> = {
    0: roleId ? undefined : "Choose a role to start from.",
    1: !name.trim() ? "Give your teammate a name." : nameTaken ? "Someone on the team already has this name." : !title.trim() ? "Add a job title." : undefined,
    2: !mission.trim() ? "Describe the mission in one sentence." : responsibilities.length === 0 ? "Add at least one responsibility." : undefined,
    4: Number(budget) > 0 ? undefined : "Set a monthly budget above 0.",
  };
  const error = errors[step];

  const pickRole = (id: string) => {
    setRoleId(id);
    const t = ROLE_TEMPLATES.find((r) => r.id === id);
    if (t) {
      setTitle(t.title);
      setMission(t.mission);
      setResp([...t.responsibilities]);
      setTools(t.tools.filter((x) => connected.some((c) => c.id === x)));
    } else {
      setTitle(""); setMission(""); setResp([""]); setTools([]);
    }
  };
  const next = () => {
    setTouched(true);
    if (error) return;
    setTouched(false);
    setStep((s) => Math.min(s + 1, STEPS.length - 1));
  };
  const hire = async () => {
    if (hiring) return;
    setHiring(true);
    let id: string;
    try {
      id = await team.hire({ name: name.trim(), title: title.trim(), mission: mission.trim(), responsibilities, managerId: managerId || undefined, tools, autonomy, monthlyBudgetCents: Math.round(Number(budget) * 100), callable });
    } catch (e) {
      setHiring(false);
      return toast((e as Error).message);
    }
    toast(`${name.trim()} joined the team`);
    router.push(routes.employee(projectId, id));
  };

  return (
    <>
      <Link href={routes.employees(projectId)} className="btn btn-secondary" style={{ marginBottom: 24 }}><LuArrowLeft /> All employees</Link>
      <PageHeader crumb={`${state.project.name} / Hire`} title="Hire an AI employee" subtitle="Start from a role, make it yours, and approve the job description to bring them onto the team." />
      <ol className="wizard-steps" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className={clsx("wizard-step", i === step && "current", i < step && "done")} aria-current={i === step ? "step" : undefined}>
            <span className="num">{i < step ? <LuCheck size={13} /> : i + 1}</span>{s}
          </li>
        ))}
      </ol>

      <div className="card card-pad" style={{ maxWidth: 920 }}>
        {step === 0 && (
          <div className="grid grid-3" role="radiogroup" aria-label="Role template">
            {[...ROLE_TEMPLATES, { id: "custom", title: "Custom role", mission: "Start from a blank job description.", responsibilities: [], tools: [] }].map((r) => (
              <button key={r.id} role="radio" aria-checked={roleId === r.id} className={clsx("tool-card", roleId === r.id && "on")} style={{ textAlign: "left" }} onClick={() => pickRole(r.id)}>
                <span className="tool-name">{r.title}</span>
                <span className="small muted">{r.mission}</span>
              </button>
            ))}
          </div>
        )}

        {step === 1 && (
          <div className="grid grid-2">
            <div className="field"><label htmlFor="hire-name">Name</label><input id="hire-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mila" /></div>
            <div className="field"><label htmlFor="hire-title">Job title</label><input id="hire-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
          </div>
        )}

        {step === 2 && (
          <div className="stack">
            <div className="field"><label htmlFor="hire-mission">Mission</label><input id="hire-mission" className="input" value={mission} onChange={(e) => setMission(e.target.value)} /></div>
            <div className="label">Responsibilities</div>
            {resp.map((r, i) => (
              <div key={i} className="row">
                <input aria-label={`Responsibility ${i + 1}`} className="input" value={r} onChange={(e) => setResp(resp.map((x, j) => (j === i ? e.target.value : x)))} />
                <button className="btn btn-ghost btn-sm" aria-label={`Remove responsibility ${i + 1}`} disabled={resp.length === 1} onClick={() => setResp(resp.filter((_, j) => j !== i))}><LuTrash2 /></button>
              </div>
            ))}
            <div><button className="btn btn-ghost btn-sm" onClick={() => setResp([...resp, ""])}><LuPlus /> Add responsibility</button></div>
          </div>
        )}

        {step === 3 && (
          <div className="stack">
            <div className="field" style={{ maxWidth: 420 }}>
              <label htmlFor="hire-manager">Reports to</label>
              <select id="hire-manager" className="select" value={managerId} onChange={(e) => setManagerId(e.target.value)}>
                <option value="">Nobody (top of the org chart)</option>
                {managers.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.title}</option>)}
              </select>
            </div>
            <div className="label">Tools</div>
            {connected.length === 0 && <p className="small muted">No apps are connected yet. You can grant tools later.</p>}
            <div className="tool-grid">
              {connected.map((i) => {
                const on = tools.includes(i.id);
                return (
                  <div key={i.id} className={clsx("tool-card", on && "on")}>
                    <div className="row" style={{ gap: 12 }}>
                      <AppTile integration={i} />
                      <span className="tool-name" style={{ flex: 1 }}>{i.name}</span>
                      <Switch checked={on} label={`Grant ${i.name}`} onChange={(v) => setTools(v ? [...tools, i.id] : tools.filter((t) => t !== i.id))} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="grid grid-2">
            <div className="stack" role="radiogroup" aria-label="Autonomy">
              <div className="label">Autonomy</div>
              {(Object.keys(AUTONOMY_LABEL) as Autonomy[]).map((a) => (
                <label key={a} className="row" style={{ alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
                  <input type="radio" name="hire-autonomy" checked={autonomy === a} onChange={() => setAutonomy(a)} style={{ marginTop: 4 }} />
                  <span><strong>{AUTONOMY_LABEL[a]}</strong><br /><span className="small muted">{AUTONOMY_HELP[a]}</span></span>
                </label>
              ))}
            </div>
            <div className="stack">
              <div className="field"><label htmlFor="hire-budget">Monthly budget (USD)</label><input id="hire-budget" className="input" type="number" min={1} value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
              <div className="row"><span style={{ flex: 1 }}>Can be called and chatted with</span><Switch checked={callable} label="Callable" onChange={setCallable} /></div>
            </div>
          </div>
        )}

        {step === 5 && (
          <div className="grid" style={{ gridTemplateColumns: "minmax(0,1fr) 260px", alignItems: "start" }}>
            <div className="card card-pad" style={{ boxShadow: "none", background: "var(--bg-canvas)" }}>
              <Markdown source={jdMarkdown(title.trim(), mission.trim(), responsibilities)} />
            </div>
            <dl className="stack small" style={{ margin: 0 }}>
              <div><dt className="muted">Name</dt><dd style={{ margin: 0, fontWeight: 600 }}>{name}</dd></div>
              <div><dt className="muted">Reports to</dt><dd style={{ margin: 0 }}>{managers.find((m) => m.id === managerId)?.name ?? "Nobody"}</dd></div>
              <div><dt className="muted">Tools</dt><dd style={{ margin: 0 }}>{tools.map((t) => state.integrations.find((i) => i.id === t)?.name).join(", ") || "None"}</dd></div>
              <div><dt className="muted">Autonomy</dt><dd style={{ margin: 0 }}>{AUTONOMY_LABEL[autonomy]}</dd></div>
              <div><dt className="muted">Budget</dt><dd style={{ margin: 0 }}>${budget}/month</dd></div>
            </dl>
          </div>
        )}

        {touched && error && <p className="error-text" role="alert">{error}</p>}
        <div className="row" style={{ marginTop: 24 }}>
          {step > 0 && <button className="btn btn-ghost" onClick={() => setStep(step - 1)}><LuArrowLeft /> Back</button>}
          <div className="spacer" />
          {step < STEPS.length - 1
            ? <button className="btn btn-primary" onClick={next}>Continue <LuArrowRight /></button>
            : <button className="btn btn-primary" onClick={hire}><LuCheck /> Approve job description &amp; hire</button>}
        </div>
      </div>
    </>
  );
}
