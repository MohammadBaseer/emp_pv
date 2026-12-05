"use client";

import clsx from "clsx";
import { useState } from "react";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import type { Employee } from "@/lib/types";
import type { GitHubState, Level } from "./useGitHub";

/** What one employee may do with the project's GitHub, and in which repository. */
export function GitHubAccess({ employee, github }: { employee: Employee; github: GitHubState }) {
  const { url, connection, canChange, reload } = github;
  const granted = connection?.access.find((a) => a.employeeId === employee.id);
  const [busy, setBusy] = useState(false);
  const disabled = !canChange || busy || employee.status === "fired";
  const target = granted?.repo ?? connection?.repo;

  const save = async (level: Level, repo: string | null, done: string) => {
    setBusy(true);
    try {
      await api(`${url}/employees/${employee.id}`, "PUT", { level, repo });
      reload();
      toast(done);
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };

  return (
    <div className={clsx("tool-card", granted && "on")} data-testid={`github-access-${employee.name}`}>
      <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <div className="tool-name">{employee.name}</div>
          <div className="small muted">{!granted ? "No access" : granted.level === "code" ? `Reads code, drafts issues and pull requests in ${target}` : granted.level === "write" ? `Reads and drafts issues in ${target}` : `Reads open issues in ${target}`}</div>
        </div>
        <select className="select" style={{ width: "auto" }} aria-label={`GitHub access for ${employee.name}`} value={granted?.level ?? "none"} disabled={disabled}
          onChange={(e) => void save(e.target.value as Level, granted?.repo ?? null, `GitHub access saved for ${employee.name}`)}>
          <option value="none">No access</option>
          <option value="read">Read</option>
          <option value="write">Read and write issues</option>
          <option value="code">Code and pull requests</option>
        </select>
      </div>
      {granted && canChange && connection!.repositories.length > 1 && (
        <select className="select" aria-label={`Repository for ${employee.name}`} value={granted.repo ?? ""} disabled={disabled} onChange={(e) => void save(granted.level, e.target.value || null, "Repository saved")}>
          <option value="">{connection!.repo} (project repository)</option>
          {connection!.repositories.filter((r) => r.fullName !== connection!.repo).map((r) => <option key={r.id} value={r.fullName}>{r.fullName}</option>)}
        </select>
      )}
    </div>
  );
}
