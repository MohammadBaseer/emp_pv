// A project's Linear: an admin pastes a personal API key once (it is stored encrypted and never shown again), picks the
// teams employees may use, and decides which employees may read their open issues or also draft new ones.
// A drafted issue is created only after an admin or owner approves it (tools/linear.ts).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { Vault } from "./github.js";
import { sendError } from "./http.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { recordInOrg } from "./org-log.js";
import { oauthRoutes, postForm, type OAuthApp } from "./oauth.js";
import type { createState } from "./github-app.js";
import { ActionError, type Tx } from "./tools/types.js";

const { aiEmployees, linearAccess: access, linearTeams: teams, linearConnections: connections, projects } = schema;

/** What a stored key is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `linear-key:${projectId}`;

/** `unsure`: the request may or may not have reached Linear, so it must not be repeated blindly. */
export class LinearError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
}
export interface LinearIssue {
  identifier: string;
  title: string;
  state: string;
  assignee: string | null;
}

const REFUSED = "Linear no longer accepts the key. Connect Linear again";

export function createLinear(fetcher: typeof fetch = fetch, getApp?: () => Promise<OAuthApp | undefined>) {
  async function call<T>(key: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await fetcher("https://api.linear.app/graphql", {
      method: "POST",
      // A personal key goes as it is; a token from the sign-in goes as a bearer token.
      headers: { authorization: key.startsWith("lin_api_") ? key : `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new LinearError("Linear could not be reached or took too long", true);
    });
    if (res.status === 401 || res.status === 403) throw new LinearError(REFUSED, false, "invalid_auth");
    if (res.status === 429) throw new LinearError("Linear asked us to slow down. Try again in a minute", false, "ratelimited");
    if (res.status >= 500) throw new LinearError(`Linear had a problem (${res.status})`, true);
    const data = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message?: string; extensions?: { type?: string } }[] };
    if (data.errors?.length) {
      const first = data.errors[0];
      if (/auth/i.test(first.extensions?.type ?? "")) throw new LinearError(REFUSED, false, "invalid_auth");
      throw new LinearError(`Linear refused the request: ${(first.message ?? "unknown error").slice(0, 200)}`);
    }
    if (!data.data) throw new LinearError(`Linear gave no answer (${res.status})`, res.ok);
    return data.data;
  }
  return {
    /** Whether the server has an app of its own, so that admins can sign in instead of pasting a key. */
    oauth: {
      service: "linear" as const,
      configured: async () => !!(await getApp?.()),
      authorizeUrl: async (state: string, redirectUri: string) => {
        const app = (await getApp?.())!;
        return `https://linear.app/oauth/authorize?${new URLSearchParams({ client_id: app!.clientId, redirect_uri: redirectUri, response_type: "code", scope: "read,issues:create", state })}`;
      },
      /** Trades the code for an access token. */
      async exchange(code: string, redirectUri: string) {
        const app = (await getApp?.())!;
        const { data } = await postForm(fetcher, "https://api.linear.app/oauth/token", { code, client_id: app!.clientId, client_secret: app!.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" })
          .catch(() => { throw new LinearError("Linear could not be reached or took too long", true); });
        if (typeof data.access_token !== "string") throw new LinearError(`Linear did not complete the sign-in (${String(data.error ?? "unknown")})`);
        return data.access_token;
      },
    },
    /** Which workspace and person a key belongs to. */
    async identify(key: string) {
      const found = await call<{ viewer: { name: string }; organization: { id: string; name: string; urlKey: string } }>(
        key, "query { viewer { name } organization { id name urlKey } }");
      return { workspaceId: found.organization.id, workspaceName: found.organization.name, urlKey: found.organization.urlKey, userName: found.viewer.name };
    },
    /** The teams the key can see, at most 100. */
    async teams(key: string): Promise<LinearTeam[]> {
      const found = await call<{ teams: { nodes: LinearTeam[] } }>(key, "query { teams(first: 100) { nodes { id key name } } }");
      return found.teams.nodes.map((t) => ({ id: t.id, key: t.key, name: t.name }));
    },
    /** The most recently changed issues that are not finished, newest first. */
    async openIssues(key: string, teamId: string, limit: number): Promise<LinearIssue[]> {
      const found = await call<{ team: { issues: { nodes: { identifier: string; title: string; state: { name: string }; assignee: { name: string } | null }[] } } }>(
        key,
        `query($id: String!, $n: Int!) { team(id: $id) { issues(first: $n, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title state { name } assignee { name } } } } }`,
        { id: teamId, n: limit });
      return found.team.issues.nodes.map((i) => ({ identifier: i.identifier, title: i.title, state: i.state.name, assignee: i.assignee?.name ?? null }));
    },
    /** Creates an issue and returns a link to it. */
    async createIssue(key: string, teamId: string, title: string, description: string) {
      const made = await call<{ issueCreate: { success: boolean; issue?: { url: string } } }>(
        key,
        "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url } } }",
        { input: { teamId, title, description } });
      if (!made.issueCreate.success || !made.issueCreate.issue) throw new LinearError("Linear did not create the issue");
      return made.issueCreate.issue.url;
    },
  };
}
export type Linear = ReturnType<typeof createLinear>;

/** The workspace and teams this employee may use, and what they may do. */
export async function employeeLinear(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await tx.select({ level: access.level, projectId: access.projectId, status: connections.status, workspace: connections.workspaceName, urlKey: connections.urlKey })
    .from(access)
    .innerJoin(connections, eq(connections.projectId, access.projectId))
    .where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId)));
  if (!row || row.status !== "connected") return undefined;
  const allowed = await tx.select({ id: teams.teamId, key: teams.key, name: teams.name }).from(teams)
    .where(and(eq(teams.projectId, row.projectId), eq(teams.organizationId, orgId)));
  return allowed.length ? { level: row.level, projectId: row.projectId, workspace: row.workspace, urlKey: row.urlKey, teams: allowed } : undefined;
}

/** The key of a project, opened only when it is needed. */
export async function linearKey(tx: Tx, vault: Vault, orgId: string, projectId: string) {
  const [row] = await tx.select({ sealed: connections.keyEncrypted }).from(connections)
    .where(and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(projectId));
  } catch {
    return undefined;
  }
}

const keyBody = z.strictObject({ key: z.string().trim().regex(/^lin_api_[A-Za-z0-9]{20,100}$/, "Paste the personal API key. It starts with lin_api_") });
const teamBody = z.strictObject({ teams: z.array(z.string().regex(/^[A-Za-z0-9-]{8,64}$/)).max(50) });
const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function linearRoutes(db: Db, vault: Vault | undefined, linear: Linear, state: ReturnType<typeof createState> | undefined, webOrigin: string) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/linear";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  const own = (orgId: string, projectId: string) => and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId));
  /** Answers with Linear's reason when Linear refuses; anything else is a bug. */
  const asked = async <T>(res: Parameters<typeof sendError>[0], work: Promise<T>) => {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof LinearError)) throw error;
      sendError(res, 502, "linear_failed", error.message);
      return undefined;
    }
  };

  /** Stores a key the way pasting it does (the chosen teams stay). */
  const connectWith = async (orgId: string, projectId: string, user: Parameters<typeof recordInOrg>[2], key: string) => {
    const who = await linear.identify(key);
    const values = { ...who, keyEncrypted: vault!.seal(key, sealedFor(projectId)), status: "connected", checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(connections).values({ projectId, organizationId: orgId, ...values })
        .onConflictDoUpdate({ target: connections.projectId, set: values });
      await recordInOrg(tx, orgId, user, { action: "linear.connected", targetType: "project", targetId: projectId, details: { workspace: who.workspaceName } });
    });
    return who;
  };
  oauthRoutes(router, db, linear.oauth, { vault, state, urls: { web: webOrigin, api: webOrigin }, connect: async (orgId, projectId, user, key) => void (await connectWith(orgId, projectId, user, key)) });

  // Everyone in the project sees what is connected, never the key.
  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const [row] = await tx.select({ workspaceName: connections.workspaceName, userName: connections.userName, status: connections.status, checkedAt: connections.checkedAt, createdAt: connections.createdAt }).from(connections).where(own(orgId, projectId));
      const selected = await tx.select({ id: teams.teamId, key: teams.key, name: teams.name }).from(teams)
        .where(and(eq(teams.projectId, projectId), eq(teams.organizationId, orgId)));
      const allowed = await tx.select({ employeeId: access.employeeId, level: access.level }).from(access)
        .where(and(eq(access.projectId, projectId), eq(access.organizationId, orgId)));
      return { connected: !!row, workspaceName: row?.workspaceName ?? null, userName: row?.userName ?? null, status: row?.status ?? null, checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, teams: selected, access: allowed };
    });
    res.json({ ...found, available: !!vault, signIn: !!vault && !!state && await linear.oauth.configured() });
  });

  // Connects, or replaces the key of an existing connection (the chosen teams stay).
  router.put(`${path}/key`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, keyBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const who = await asked(res, connectWith(orgId, projectId, res.locals.user, input.key));
    if (!who) return;
    res.json({ connected: true, workspaceName: who.workspaceName });
  });

  // The teams the key can see, to choose from. Admins only, because it reaches out to Linear.
  router.get(`${path}/available-teams`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const key = await withOrg(db, orgId, (tx) => linearKey(tx, vault, orgId, projectId));
    if (!key) return sendError(res, 409, "conflict", "Connect Linear first");
    const found = await asked(res, linear.teams(key));
    if (found) res.json({ data: found });
  });

  // The chosen teams are checked against what Linear lists now, so a team cannot be made up.
  router.put(`${path}/teams`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, teamBody, req.body);
    if (!input) return;
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const key = await withOrg(db, orgId, (tx) => linearKey(tx, vault, orgId, projectId));
    if (!key) return sendError(res, 409, "conflict", "Connect Linear first");
    const listed = await asked(res, linear.teams(key));
    if (!listed) return;
    const chosen = [...new Set(input.teams)].map((id) => listed.find((t) => t.id === id));
    if (chosen.some((t) => !t)) return sendError(res, 400, "validation_failed", "Choose teams from the list");
    const rows = chosen.map((t) => ({ projectId, organizationId: orgId, teamId: t!.id, key: t!.key, name: t!.name }));
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(teams).where(and(eq(teams.projectId, projectId), eq(teams.organizationId, orgId)));
      if (rows.length) await tx.insert(teams).values(rows);
    });
    res.json({ teams: rows.map((r) => ({ id: r.teamId, key: r.key, name: r.name })) });
  });

  // Asks Linear whether the key still works.
  router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const key = await withOrg(db, orgId, (tx) => linearKey(tx, vault, orgId, projectId));
    if (!key) return sendError(res, 409, "conflict", "Connect Linear first");
    const outcome = await linear.identify(key).then(() => ({ ok: true, message: "Linear accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof LinearError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "invalid_auth" };
    });
    await withOrg(db, orgId, (tx) => tx.update(connections)
      .set({ status: outcome.revoked ? "revoked" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}) }).where(own(orgId, projectId)));
    res.json({ ok: outcome.ok, message: outcome.message });
  });

  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const input = parse(res, employeeBody, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const [employee, row, selected] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await tx.select({ status: aiEmployees.status }).from(aiEmployees)
          .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)))
        : [];
      const [connected] = await tx.select({ projectId: connections.projectId }).from(connections).where(own(orgId, projectId));
      const picked = await tx.select({ id: teams.teamId }).from(teams).where(and(eq(teams.projectId, projectId), eq(teams.organizationId, orgId)));
      return [found, connected, picked] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => tx.delete(access).where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId))));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect Linear on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!selected.length) return sendError(res, 409, "conflict", "Choose at least one team on the Tools page first");
    await withOrg(db, orgId, (tx) => tx.insert(access).values({ employeeId, organizationId: orgId, projectId, level })
      .onConflictDoUpdate({ target: access.employeeId, set: { level } }));
    res.json({ employeeId, level });
  });

  // Forgets the key, the teams and every employee's access.
  router.delete(path, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(connections).where(own(orgId, projectId));
      await recordInOrg(tx, orgId, res.locals.user, { action: "linear.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  });

  return router;
}
