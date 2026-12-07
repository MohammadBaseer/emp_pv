"use client";

import { SiGooglecalendar } from "react-icons/si";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import { GoogleAccountCard } from "./GoogleAccountCard";
import type { GoogleAccountsState } from "./useGoogleAccounts";

/** One employee's own Google Calendar: what it may do with it. */
export function CalendarAccess({ employee, google }: { employee: Employee; google: GoogleAccountsState }) {
  return (
    <GoogleAccountCard service="calendar" employee={employee} google={google} icon={<SiGooglecalendar aria-hidden />}
      summary={(a) => (a.level === "write" ? "reads events and drafts events" : "reads events")}
      extra={(account, run, mine) => (
        <select className="select" style={{ width: "auto" }} aria-label={`Calendar access for ${employee.name}`} value={account.level} disabled={!google.canChange || employee.status === "fired"}
          onChange={(e) => void run(() => api(mine, "PUT", { level: e.target.value }))}>
          <option value="read">Read events</option>
          <option value="write">Read events and draft events</option>
        </select>
      )} />
  );
}
