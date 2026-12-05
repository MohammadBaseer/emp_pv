"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export interface SelectedRepo { id: number; fullName: string; private: boolean; description: string | null; defaultBranch: string; branch: string; url: string }
export type Level = "none" | "read" | "write" | "code";
export interface Connection {
  connected: boolean; repo: string | null; connectedAt: string | null;
  access: { employeeId: string; level: Exclude<Level, "none">; repo: string | null }[];
  /** Whether the server has a GitHub App. */
  appAvailable: boolean; status: "connected" | "revoked" | null; lastSyncedAt: string | null;
  accounts: { login: string; avatarUrl: string }[]; repositories: SelectedRepo[];
}

/** The open project's GitHub connection. Admins change it; everyone sees it. */
export function useGitHub() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/github`;
  const [connection, setConnection] = useState<Connection>();
  const [canChange, setCanChange] = useState(false);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<Connection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
      setPlatformAdmin(me.isPlatformAdmin === true);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { projectId, url, connection, canChange, platformAdmin, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type GitHubState = ReturnType<typeof useGitHub>;
