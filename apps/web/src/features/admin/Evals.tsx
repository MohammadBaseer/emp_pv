"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type Me } from "@/lib/api";
import { formatDate } from "@/lib/format";

interface Result { name: string; expects: string; problem?: string; answer: string; seconds: number; tokens: number }
interface Run { id: string; model: string; status: "running" | "finished" | "failed"; cases: string[]; results: Result[]; error: string | null; createdAt: string }
interface Evals { available: boolean; model: string | null; cases: { name: string; expects: string }[]; runs: Run[] }

const when = (iso: string) => `${formatDate(new Date(iso).getTime())}, ${new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
/** The model gave no answer to judge, for example because the quota was used up. */
const notRun = (r: Result) => !!r.problem?.startsWith("the run did not succeed");
const score = (run: Run) => {
  const judged = run.results.filter((r) => !notRun(r));
  const skipped = run.results.length - judged.length;
  return `${judged.filter((r) => !r.problem).length} of ${judged.length} passed${skipped ? `, ${skipped} not run` : ""}`;
};

/** Tests of how the AI model behaves. Only a super admin starts them. */
export function Evals({ me }: { me: Me }) {
  const [data, setData] = useState<Evals>();
  const [unchecked, setUnchecked] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mayRun = me.platformRole === "super_admin";

  const load = useCallback(() => api<Evals>("/admin/evals").then(setData, (e: Error) => setError(e.message)), []);
  const running = data?.runs.some((r) => r.status === "running");
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 3000);
    return () => clearInterval(timer);
  }, [running, load]);

  if (!data) return error ? <p className="error-text" role="alert">{error}</p> : <p className="muted">Loading…</p>;
  const chosen = data.cases.map((c) => c.name).filter((name) => !unchecked.includes(name));

  async function run() {
    setBusy(true);
    setError("");
    try {
      await api("/admin/evals", "POST", { cases: chosen });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card card-pad stack" aria-label="Eval cases">
        <div className="card-title">Cases</div>
        <p className="muted small" style={{ margin: 0 }}>
          {data.available ? <>Model: <strong>{data.model}</strong>. Each case uses at least one model request from this server&apos;s quota, and can take a few minutes. The data is made up; no customer&apos;s work is used.</> : "No AI model is configured on this server."}
        </p>
        {data.cases.map((c) => (
          <label key={c.name} className="row" style={{ gap: 8 }}>
            {mayRun && <input type="checkbox" checked={!unchecked.includes(c.name)} onChange={(e) => setUnchecked((old) => (e.target.checked ? old.filter((n) => n !== c.name) : [...old, c.name]))} />}
            <span><strong>{c.name}</strong> <span className="muted small">passes when {c.expects}</span></span>
          </label>
        ))}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {mayRun
          ? <div><button className="btn btn-primary" disabled={!data.available || busy || running || !chosen.length} onClick={() => void run()}>{running ? "Running…" : `Run ${chosen.length} eval${chosen.length === 1 ? "" : "s"}`}</button></div>
          : <p className="muted small" style={{ margin: 0 }}>Only a super admin can run them.</p>}
      </section>

      {data.runs.length === 0 && <p className="muted">No evals have been run yet.</p>}
      {data.runs.map((r, i) => (
        <details key={r.id} className="card card-pad" open={i === 0} data-testid="eval-run">
          <summary>
            <strong suppressHydrationWarning>{when(r.createdAt)}</strong> · {r.model} ·{" "}
            {r.status === "running" ? `Running: ${r.results.length} of ${r.cases.length} done` : r.status === "failed" ? "Did not finish" : score(r)}
          </summary>
          {r.error && <p className="error-text">{r.error}</p>}
          {r.results.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead><tr><th>Case</th><th>Result</th><th>Time</th><th>Tokens</th></tr></thead>
                <tbody>
                  {r.results.map((result) => (
                    <tr key={result.name}>
                      <td>{result.name}</td>
                      <td style={{ overflowWrap: "anywhere" }}>
                        <span className="badge">{notRun(result) ? "Not run" : result.problem ? "Failed" : "Passed"}</span>
                        {result.problem && <div className="small" style={{ color: notRun(result) ? "var(--text-muted)" : "var(--danger)" }}>{result.problem}</div>}
                        {result.answer && <details><summary className="small">Answer</summary><div className="small" style={{ whiteSpace: "pre-wrap" }}>{result.answer}</div></details>}
                      </td>
                      <td className="small">{result.seconds}s</td>
                      <td className="small">{result.tokens}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
      ))}
    </div>
  );
}
