"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { MetaLevel, MetaState } from "./useMeta";

/** What one employee may do with the Facebook Page or the Instagram account. */
export function MetaAccess({ employee, meta }: { employee: Employee; meta: MetaState }) {
  const { service, url, connection, canChange, reload } = meta;
  const name = service === "facebook" ? "Facebook" : "Instagram";
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);

  const save = async (level: MetaLevel) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level });
      reload();
      toast(`${name} access saved for ${employee.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`${service}-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "write" ? `Reads and drafts posts for ${connection!.accountName}` : `Reads posts of ${connection!.accountName}`}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`${name} access for ${employee.name}`} value={granted?.level ?? "none"}
          disabled={!canChange || busy || employee.status === "fired"} onChange={(e) => void save(e.target.value as MetaLevel)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="write">Read and draft posts</option>
        </select>
      </div>
    </div>
  );
}
