"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { openWorkspace, syncLive } from "@/lib/workspace";

const POLL_MS = 3000;

/** Renders the project only once its data is in the store, so demo and real data never mix on screen. */
export function WorkspaceGate({ projectId, children }: { projectId: string; children: ReactNode }) {
  const [result, setResult] = useState<{ projectId: string; status: "ready" | "missing" | "failed"; message?: string }>();

  useEffect(() => {
    let cancelled = false;
    openWorkspace(projectId).then(
      (found) => !cancelled && setResult({ projectId, status: found ? "ready" : "missing" }),
      (error: Error) => !cancelled && setResult({ projectId, status: "failed", message: error.message }),
    );
    return () => { cancelled = true; };
  }, [projectId]);

  const ready = result?.projectId === projectId && result.status === "ready";
  useEffect(() => {
    if (!ready) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    // The next check is scheduled after the last one ends, and hidden tabs do not ask.
    const tick = async () => {
      if (document.visibilityState === "visible") await syncLive().catch(() => {});
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [ready, projectId]);

  if (ready) return children;
  return (
    <div className="auth-wrap">
      {result?.projectId !== projectId ? <p className="muted">Loading your workspace…</p> : (
        <div className="stack">
          <p className="error-text" role="alert">{result.status === "missing" ? "Project not found." : `Could not load the workspace: ${result.message}`}</p>
          <Link className="btn btn-primary" href="/start">Go to your workspace</Link>
        </div>
      )}
    </div>
  );
}
