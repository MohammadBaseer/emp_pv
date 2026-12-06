"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { SlackLevel, SlackState } from "./useSlack";

/** What one employee may do with the project's Slack channels. */
export function SlackAccess({ employee, slack }: { employee: Employee; slack: SlackState }) {
  const { url, connection, canChange, reload } = slack;
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);
  const names = (connection?.channels ?? []).map((c) => `#${c.name}`).join(", ");

  const save = async (level: SlackLevel) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level });
      reload();
      toast(`Slack access saved for ${employee.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`slack-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "post" ? `Reads and drafts messages in ${names}` : `Reads recent messages in ${names}`}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`Slack access for ${employee.name}`} value={granted?.level ?? "none"}
          disabled={!canChange || busy || employee.status === "fired"} onChange={(e) => void save(e.target.value as SlackLevel)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="post">Read and draft messages</option>
        </select>
      </div>
    </div>
  );
}
