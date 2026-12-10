"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type MetaService = "facebook" | "instagram";
export type MetaLevel = "none" | "read" | "write";
export interface MetaConnection {
  connected: boolean; accountName: string | null; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  access: { employeeId: string; level: Exclude<MetaLevel, "none"> }[];
  /** Whether the server can store the token. */
  available: boolean;
  /** Facebook and Instagram are connected by pasting a token only. */
  signIn: boolean;
}

/** The open project's Facebook Page or Instagram account. Admins change it; everyone sees it, never the token. */
export function useMeta(service: MetaService) {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/${service}`;
  const [connection, setConnection] = useState<MetaConnection>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<MetaConnection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { service, url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type MetaState = ReturnType<typeof useMeta>;
