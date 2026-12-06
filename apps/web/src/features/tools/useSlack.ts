"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type SlackLevel = "none" | "read" | "post";
export interface SlackChannel { id: string; name: string; private: boolean }
export interface SlackConnection {
  connected: boolean; teamName: string | null; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  channels: SlackChannel[]; access: { employeeId: string; level: Exclude<SlackLevel, "none"> }[];
  /** Whether the server can store the token. */
  available: boolean;
  /** Whether the server can open the service's own sign-in window. */
  signIn: boolean;
}

/** The open project's Slack connection. Admins change it; everyone sees it, never the token. */
export function useSlack() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/slack`;
  const [connection, setConnection] = useState<SlackConnection>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<SlackConnection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type SlackState = ReturnType<typeof useSlack>;
