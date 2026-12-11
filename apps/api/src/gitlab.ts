// A project's GitLab (gitlab.com): an admin pastes an access token once (it is stored encrypted and never shown again),
// picks the GitLab projects employees may use, and decides which employees may read them or also draft issues.
// A drafted issue is created only after an admin or owner approves it (tools/gitlab.ts).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { cappedText } from "./utils/capped-text.js";
import type { Vault } from "./utils/vault.js";
import { sendError } from "./utils/http.js";
import { hubStore } from "./models/hub-store.model.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import { recordInOrg } from "./models/org-log.model.js";
import { ActionError, type Tx } from "./tools/types.js";

const { aiEmployees, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `gitlab-token:${projectId}`;

/** `unsure`: the request may or may not have reached GitLab, so it must not be repeated blindly. */
export class GitLabError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

export interface GitLabProject {
  /** GitLab's number, as text. */
  id: string;
  /** Like "group/name". */
  path: string;
}

/** Only gitlab.com: an address typed by a user could point the server at its own network. */
const API = "https://gitlab.com/api/v4";

export function createGitLab(fetcher: typeof fetch = fetch) {
  async function send(token: string, path: string, body?: object): Promise<Response> {
    const res = await fetcher(`${API}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "private-token": token, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new GitLabError("GitLab could not be reached or took too long", true);
    });
    if (res.status === 401) throw new GitLabError("GitLab no longer accepts the token. Connect GitLab again", false, "invalid_auth");
    if (res.status === 403) throw new GitLabError("GitLab says the token is not allowed to do this. Creating issues needs a token with the api scope", false, "forbidden");
    if (res.status === 404) throw new GitLabError("GitLab did not find it", false, "not_found");
    if (res.status === 429) throw new GitLabError("GitLab asked us to slow down. Try again in a minute", false, "ratelimited");
    if (res.status >= 500) throw new GitLabError(`GitLab had a problem (${res.status})`, true);
    if (!res.ok) throw new GitLabError(`GitLab refused the request (${res.status})`);
    return res;
  }
  async function json<T>(token: string, path: string, body?: object): Promise<T> {
    const res = await send(token, path, body);
    return (await res.json().catch(() => {
      throw new GitLabError("GitLab gave an answer that could not be read", true);
    })) as T;
  }
  const of = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
  return {
    /** Who the token belongs to. */
    async identify(token: string) {
      const me = await json<{ username: string; name: string }>(token, "/user");
      return { username: me.username, name: me.name };
    },
    /** The projects the token's account is a member of, most recently used first, at most 100. */
    async projects(token: string): Promise<GitLabProject[]> {
      const found = await json<{ id: number; path_with_namespace: string }[]>(token, "/projects?membership=true&simple=true&archived=false&order_by=last_activity_at&per_page=100");
      return found.map((p) => ({ id: String(p.id), path: p.path_with_namespace }));
    },
    async openIssues(token: string, projectId: string, limit: number) {
      const found = await json<{ iid: number; title: string; assignee: { name: string } | null }[]>(token, `${of(projectId)}/issues?state=opened&order_by=updated_at&per_page=${limit}`);
      return found.map((i) => ({ number: i.iid, title: i.title, assignee: i.assignee?.name ?? null }));
    },
    async openMergeRequests(token: string, projectId: string, limit: number) {
      const found = await json<{ iid: number; title: string; source_branch: string; target_branch: string }[]>(token, `${of(projectId)}/merge_requests?state=opened&order_by=updated_at&per_page=${limit}`);
      return found.map((m) => ({ number: m.iid, title: m.title, from: m.source_branch, to: m.target_branch }));
    },
    /** File paths on the default branch, at most 100. An empty repository has none. */
    async files(token: string, projectId: string) {
      try {
        const found = await json<{ path: string; type: string }[]>(token, `${of(projectId)}/repository/tree?recursive=true&per_page=100`);
        return found.filter((f) => f.type === "blob").map((f) => f.path);
      } catch (error) {
        if (error instanceof GitLabError && error.code === "not_found") return [];
        throw error;
      }
    },
    /** The start of one file from the default branch, as text: at most `limit` characters. */
    async file(token: string, projectId: string, path: string, limit: number) {
      return cappedText(await send(token, `${of(projectId)}/repository/files/${encodeURIComponent(path)}/raw?ref=HEAD`), limit);
    },
    /** Creates an issue and returns a link to it. */
    async createIssue(token: string, projectId: string, title: string, description: string) {
      // A line starting with "/" is a command to GitLab ("/close", "/assign"); the backslash keeps it plain text.
      const plain = description.replace(/^([ \t]*)\//gm, "$1\\/");
      const made = await json<{ web_url?: string }>(token, `${of(projectId)}/issues`, { title, description: plain });
      if (!made.web_url) throw new GitLabError("GitLab did not say that the issue was created", true);
      return made.web_url;
    },
  };
}
export type GitLab = ReturnType<typeof createGitLab>;

/** What the hub keeps for GitLab besides the token. */
const store = hubStore<{ userName: string; projects: GitLabProject[] }>("gitlab");

/** The GitLab projects this employee may use, and what they may do. */
export async function employeeGitLab(tx: Tx, orgId: string, employeeId: string) {
  const found = await store.employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected") return undefined;
  const chosen = found.connection.config.projects ?? [];
  return chosen.length ? { level: found.level, projectId: found.projectId, projects: chosen } : undefined;
}

/** The token of a project, opened only when it is needed. */
export async function gitlabToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
  const row = await store.connection(tx, orgId, projectId);
  if (!row) return undefined;
  try {
    return vault.open(row.credentialEncrypted, sealedFor(projectId));
  } catch {
    return undefined;
  }
}

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^glpat-[A-Za-z0-9_.-]{20,300}$/, "Paste the access token. It starts with glpat-") });
const projectsBody = z.strictObject({ projects: z.array(z.string().regex(/^[0-9]{1,15}$/)).max(20) });
const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function gitlabRoutes(db: Db, vault: Vault | undefined, gitlab: GitLab) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/gitlab";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  const tokenOf = (orgId: string, projectId: string) => withOrg(db, orgId, (tx) => gitlabToken(tx, vault!, orgId, projectId));
  /** Answers with GitLab's reason when GitLab refuses; anything else is a bug. */
  const asked = async <T>(res: Parameters<typeof sendError>[0], work: Promise<T>) => {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof GitLabError)) throw error;
      sendError(res, 502, "gitlab_failed", error.message);
      return undefined;
    }
  };

  // Everyone in the project sees what is connected, never the token.
  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const row = await store.connection(tx, orgId, projectId);
      const allowed = (await store.access(tx, orgId, projectId)).map(({ employeeId, level }) => ({ employeeId, level }));
      return {
        connected: !!row, accountName: row?.accountLabel ?? null, userName: row?.config.userName ?? null,
        status: row ? (row.status === "connected" ? "connected" : "revoked") : null,
        checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, projects: row?.config.projects ?? [], access: allowed,
      };
    });
    res.json({ ...found, available: !!vault, signIn: false });
  });

  // Connects, or replaces the token of an existing connection (the chosen projects stay).
  router.put(`${path}/token`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, tokenBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const who = await asked(res, gitlab.identify(input.token));
    if (!who) return;
    const accountName = `@${who.username}`;
    await withOrg(db, orgId, async (tx) => {
      await store.save(tx, orgId, projectId, { accountLabel: accountName, credential: vault.seal(input.token, sealedFor(projectId)), config: { userName: who.name } });
      await recordInOrg(tx, orgId, res.locals.user, { action: "gitlab.connected", targetType: "project", targetId: projectId, details: { account: accountName } });
    });
    res.json({ connected: true, accountName });
  });

  // The GitLab projects the token can see, to choose from. Admins only, because it reaches out to GitLab.
  router.get(`${path}/available-projects`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await tokenOf(orgId, projectId);
    if (!token) return sendError(res, 409, "conflict", "Connect GitLab first");
    const found = await asked(res, gitlab.projects(token));
    if (found) res.json({ data: found });
  });

  // The chosen projects are checked against what GitLab lists now, so one cannot be made up.
  router.put(`${path}/projects`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, projectsBody, req.body);
    if (!input) return;
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await tokenOf(orgId, projectId);
    if (!token) return sendError(res, 409, "conflict", "Connect GitLab first");
    const listed = await asked(res, gitlab.projects(token));
    if (!listed) return;
    const chosen = [...new Set(input.projects)].map((id) => listed.find((p) => p.id === id));
    if (chosen.some((p) => !p)) return sendError(res, 400, "validation_failed", "Choose projects from the list");
    const picked = chosen as GitLabProject[];
    await withOrg(db, orgId, (tx) => store.update(tx, orgId, projectId, { config: { projects: picked } }));
    res.json({ projects: picked });
  });

  // Asks GitLab whether the token still works.
  router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await tokenOf(orgId, projectId);
    if (!token) return sendError(res, 409, "conflict", "Connect GitLab first");
    const outcome = await gitlab.identify(token).then(() => ({ ok: true, message: "GitLab accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof GitLabError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "invalid_auth" };
    });
    await withOrg(db, orgId, (tx) => store.update(tx, orgId, projectId, {
      status: outcome.revoked ? "needs_reconnect" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}),
    }));
    res.json({ ok: outcome.ok, message: outcome.message });
  });

  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const input = parse(res, employeeBody, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const [employee, row] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await tx.select({ status: aiEmployees.status }).from(aiEmployees)
          .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)))
        : [];
      return [found, await store.connection(tx, orgId, projectId)] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => store.revoke(tx, orgId, employeeId));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect GitLab on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!row.config.projects?.length) return sendError(res, 409, "conflict", "Choose at least one GitLab project on the Tools page first");
    await withOrg(db, orgId, (tx) => store.grant(tx, orgId, projectId, employeeId, level));
    res.json({ employeeId, level });
  });

  // Forgets the token, the projects and every employee's access.
  router.delete(path, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await store.remove(tx, orgId, projectId);
      await recordInOrg(tx, orgId, res.locals.user, { action: "gitlab.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  });

  return router;
}
