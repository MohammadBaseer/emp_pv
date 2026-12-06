"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { LinearLevel, LinearState } from "./useLinear";

/** What one employee may do with the project's Linear teams. */
export function LinearAccess({ employee, linear }: { employee: Employee; linear: LinearState }) {
  const { url, connection, canChange, reload } = linear;
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);
  const names = (connection?.teams ?? []).map((c) => c.key).join(", ");

  const save = async (level: LinearLevel) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level });
      reload();
      toast(`Linear access saved for ${employee.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`linear-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "write" ? `Reads open issues and drafts issues in ${names}` : `Reads open issues in ${names}`}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`Linear access for ${employee.name}`} value={granted?.level ?? "none"}
          disabled={!canChange || busy || employee.status === "fired"} onChange={(e) => void save(e.target.value as LinearLevel)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="write">Read and draft issues</option>
        </select>
      </div>
    </div>
  );
}
