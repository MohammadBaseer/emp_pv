"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type LinearLevel = "none" | "read" | "write";
export interface LinearTeam { id: string; key: string; name: string }
export interface LinearConnection {
  connected: boolean; workspaceName: string | null; userName: string | null; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  teams: LinearTeam[]; access: { employeeId: string; level: Exclude<LinearLevel, "none"> }[];
  /** Whether the server can store the key. */
  available: boolean;
  /** Whether the server can open the service's own sign-in window. */
  signIn: boolean;
}

/** The open project's Linear connection. Admins change it; everyone sees it, never the key. */
export function useLinear() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/linear`;
  const [connection, setConnection] = useState<LinearConnection>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<LinearConnection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type LinearState = ReturnType<typeof useLinear>;
