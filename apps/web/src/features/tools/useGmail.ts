"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type GmailLevel = "none" | "read" | "send";
export interface GmailConnection {
  connected: boolean; email: string | null; readQuery: string | null; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  access: { employeeId: string; level: Exclude<GmailLevel, "none"> }[];
  /** Whether the server has Google sign-in set up and can store secrets. */
  available: boolean;
}

/** The open project's Gmail connection. Admins change it; everyone sees it, never a token. */
export function useGmail() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/gmail`;
  const [connection, setConnection] = useState<GmailConnection>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<GmailConnection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type GmailState = ReturnType<typeof useGmail>;
