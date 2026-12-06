"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";

/** What the API's callback reports after the visit to the service (`?<service>=`). Read once, then removed. */
export function useSignInOutcome(service: string, label: string) {
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }>();
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const result = query.get(service);
    if (!result) return;
    const texts: Record<string, { ok: boolean; text: string }> = {
      connected: { ok: true, text: `${label} connected.` },
      cancelled: { ok: false, text: `The sign-in was cancelled on ${label}. Nothing changed.` },
      error: { ok: false, text: `${label} did not complete the sign-in. Please try again.` },
      invalid: { ok: false, text: "That sign-in link was invalid or too old. Please start again." },
    };
    if (!texts[result]) return;
    query.delete(service);
    const rest = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    setOutcome(texts[result]);
  }, [service, label]);
  return outcome;
}

/** "Sign in with <service>": the window opens on the service, which sends the browser back to the Tools page. */
export function SignInButton({ url, label, icon, busy, run }: { url: string; label: string; icon: ReactNode; busy: boolean; run: (work: () => Promise<unknown>) => Promise<void> }) {
  return (
    <button className="btn btn-primary" type="button" style={{ alignSelf: "flex-start" }} disabled={busy}
      onClick={() => run(async () => { window.location.assign((await api<{ url: string }>(`${url}/authorize`, "POST")).url); })}>
      {icon} Sign in with {label}
    </button>
  );
}
