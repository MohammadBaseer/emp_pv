"use client";

import { useEffect, useState } from "react";
import { SiGmail } from "react-icons/si";
import { useAppState } from "@/lib/store";
import { GmailAccess } from "./GmailAccess";
import { useGmail } from "./useGmail";

/** What the API's callback reports after the visit to Google. */
const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Gmail connected." },
  cancelled: { ok: false, text: "The sign-in was cancelled on Google. Nothing changed." },
  scopes: { ok: false, text: "Both permissions (read and send email) must be allowed. Please try again and leave both ticked." },
  error: { ok: false, text: "Google did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That sign-in link was invalid or too old. Please start again." },
};

/** Gmail: every employee has an account of their own, which an admin signs in with Google for. */
export function GmailTool() {
  const state = useAppState();
  const gmail = useGmail();
  const { connection, canChange, error } = gmail;
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }>();

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const query = new URLSearchParams(window.location.search);
    const result = OUTCOMES[query.get("gmail") ?? ""];
    if (!result) return;
    query.delete("gmail");
    const rest = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    setOutcome(result);
  }, []);

  const people = state.employees.filter((e) => e.status !== "fired");
  return (
    <div className="stack" style={{ maxWidth: 860, marginTop: 24 }}>
      <div className="card card-pad stack" data-testid="gmail-tool">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <SiGmail size={22} aria-hidden />
          <strong>Gmail</strong>
          <span className="spacer" />
          {connection && <span className={connection.accounts.length ? "badge success" : "badge"}>{connection.accounts.length} of {people.length} employees connected</span>}
        </div>
        <p className="small muted" style={{ margin: 0 }}>Every employee has a Gmail account of their own: an admin signs in with Google for each one. Admins choose which emails an employee may read and whether it may draft emails. An email is sent only after an admin or owner approves it.</p>
        {outcome && <p className={outcome.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{outcome.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}
        {connection && !connection.available && <p className="small muted" style={{ margin: 0 }}>Google sign-in is not set up on this server yet. A super admin sets it up on the admin page, under Sign-in apps.</p>}
        {connection && !canChange && <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect Gmail accounts.</p>}
      </div>
      {connection && (people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
        <div className="tool-grid">{people.map((e) => <GmailAccess key={e.id} employee={e} gmail={gmail} />)}</div>
      ))}
    </div>
  );
}
