"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { NotionLevel, NotionState } from "./useNotion";

/** What one employee may do with the project's Notion items. */
export function NotionAccess({ employee, notion }: { employee: Employee; notion: NotionState }) {
  const { url, connection, canChange, reload } = notion;
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);
  const names = (connection?.items ?? []).map((c) => c.title).join(", ");

  const save = async (level: NotionLevel) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level });
      reload();
      toast(`Notion access saved for ${employee.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`notion-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "write" ? `Reads and drafts new pages in ${names}` : `Reads ${names}`}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`Notion access for ${employee.name}`} value={granted?.level ?? "none"}
          disabled={!canChange || busy || employee.status === "fired"} onChange={(e) => void save(e.target.value as NotionLevel)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="write">Read and draft pages</option>
        </select>
      </div>
    </div>
  );
}
