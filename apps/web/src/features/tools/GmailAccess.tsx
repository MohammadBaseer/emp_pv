"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { GmailLevel, GmailState } from "./useGmail";

/** What one employee may do with the project's Gmail account. */
export function GmailAccess({ employee, gmail }: { employee: Employee; gmail: GmailState }) {
  const { url, connection, canChange, reload } = gmail;
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);

  const save = async (level: GmailLevel) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level });
      reload();
      toast(`Gmail access saved for ${employee.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`gmail-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "send" ? "Reads recent emails and drafts emails" : "Reads recent emails"}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`Gmail access for ${employee.name}`} value={granted?.level ?? "none"}
          disabled={!canChange || busy || employee.status === "fired"} onChange={(e) => void save(e.target.value as GmailLevel)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="send">Read and draft emails</option>
        </select>
      </div>
    </div>
  );
}
