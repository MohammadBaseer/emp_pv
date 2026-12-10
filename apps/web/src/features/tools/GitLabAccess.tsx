"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { GitLabLevel, GitLabState } from "./useGitLab";

/** What one employee may do with the chosen GitLab projects. */
export function GitLabAccess({ employee, gitlab }: { employee: Employee; gitlab: GitLabState }) {
  const { url, connection, canChange, reload } = gitlab;
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);
  const names = (connection?.projects ?? []).map((p) => p.path).join(", ");

  const save = async (level: GitLabLevel) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level });
      reload();
      toast(`GitLab access saved for ${employee.name}`);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`gitlab-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "write" ? `Reads code and drafts issues in ${names}` : `Reads code and issues in ${names}`}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`GitLab access for ${employee.name}`} value={granted?.level ?? "none"}
          disabled={!canChange || busy || employee.status === "fired"} onChange={(e) => void save(e.target.value as GitLabLevel)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="write">Read and draft issues</option>
        </select>
      </div>
    </div>
  );
}
