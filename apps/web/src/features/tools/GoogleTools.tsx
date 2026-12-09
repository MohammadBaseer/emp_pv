"use client";

import { useEffect, useState } from "react";
import { SiGooglecalendar, SiGoogledrive } from "react-icons/si";
import { useAppState } from "@/lib/store";
import { CalendarAccess } from "./CalendarAccess";
import { DriveAccess } from "./DriveAccess";
import { useGoogleAccounts, type GoogleService } from "./useGoogleAccounts";

/** What the API's callback reports after the visit to Google (`?calendar=` or `?drive=`). */
const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "connected." },
  cancelled: { ok: false, text: "The sign-in was cancelled on Google. Nothing changed." },
  scopes: { ok: false, text: "Every permission Google asked for must be allowed. Please try again and leave them all ticked." },
  error: { ok: false, text: "Google did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That sign-in link was invalid or too old. Please start again." },
};

const TEXT: Record<GoogleService, { label: string; testId: string; about: string }> = {
  calendar: { label: "Google Calendar", testId: "calendar-tool", about: "Every employee has a calendar of their own: an admin signs in with Google for each one. An employee can read the next two weeks and, if allowed, draft an event. An event is created only after an admin or owner approves it, and nobody is invited." },
  drive: { label: "Google Drive", testId: "drive-tool", about: "Every employee has a Drive of their own: an admin signs in with Google for each one and chooses one folder. The employee can read the Docs, Sheets, Slides, Word (.docx), PDF and text files in that folder. Nothing in Drive is ever changed." },
};

/** Calendar or Drive: every employee has an account of their own, which an admin signs in with Google for. */
export function GoogleTool({ service }: { service: GoogleService }) {
  const state = useAppState();
  const google = useGoogleAccounts();
  const { connection, canChange, error } = google;
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }>();
  const { label, testId, about } = TEXT[service];

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const query = new URLSearchParams(window.location.search);
    const result = OUTCOMES[query.get(service) ?? ""];
    if (!result) return;
    query.delete(service);
    const rest = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    setOutcome(result.text === "connected." ? { ok: true, text: `${label} connected.` } : result);
  }, [service, label]);

  const people = state.employees.filter((e) => e.status !== "fired");
  const mine = connection?.accounts.filter((a) => a.service === service).length ?? 0;
  const Icon = service === "calendar" ? SiGooglecalendar : SiGoogledrive;
  return (
    <div className="stack" style={{ maxWidth: 860, marginTop: 24 }}>
      <div className="card card-pad stack" data-testid={testId}>
        <div className="row" style={{ flexWrap: "wrap" }}>
          <Icon size={22} aria-hidden />
          <strong>{label}</strong>
          <span className="spacer" />
          {connection && <span className={mine ? "badge success" : "badge"}>{mine} of {people.length} employees connected</span>}
        </div>
        <p className="small muted" style={{ margin: 0 }}>{about}</p>
        {outcome && <p className={outcome.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{outcome.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}
        {connection && !connection.available && <p className="small muted" style={{ margin: 0 }}>Google sign-in is not set up on this server yet. A super admin sets it up on the admin page, under Sign-in apps.</p>}
        {connection && !canChange && <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect {label} accounts.</p>}
      </div>
      {connection && (people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
        <div className="tool-grid">
          {people.map((e) => (service === "calendar" ? <CalendarAccess key={e.id} employee={e} google={google} /> : <DriveAccess key={e.id} employee={e} google={google} />))}
        </div>
      ))}
    </div>
  );
}
