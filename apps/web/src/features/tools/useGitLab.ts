"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type GitLabLevel = "none" | "read" | "write";
export interface GitLabProject { id: string; path: string }
export interface GitLabConnection {
  connected: boolean; accountName: string | null; userName: string | null; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  projects: GitLabProject[]; access: { employeeId: string; level: Exclude<GitLabLevel, "none"> }[];
  /** Whether the server can store the token. */
  available: boolean;
  /** GitLab is connected by pasting a token only. */
  signIn: boolean;
}

/** The open project's GitLab connection. Admins change it; everyone sees it, never the token. */
export function useGitLab() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/gitlab`;
  const [connection, setConnection] = useState<GitLabConnection>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<GitLabConnection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type GitLabState = ReturnType<typeof useGitLab>;
