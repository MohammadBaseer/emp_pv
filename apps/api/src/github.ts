// A project's GitHub: an admin connects it once through the GitHub App (github-app.ts), picks repositories,
// and decides which employees may read issues or also draft them. Nothing long-lived from GitHub is stored.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { sendError } from "./http.js";
import type { AppProvider } from "./github-setup.js";
import { hubStore } from "./integrations/store.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { ActionError, type Tx } from "./tools/types.js";

const { aiEmployees, projects } = schema;

export type GitHubAccount = (typeof schema.githubConnections.$inferSelect)["accounts"][number];
export interface GitHubRepository {
  repositoryId: number; installationId: number; fullName: string; private: boolean; description: string | null; defaultBranch: string; branch: string;
}
/** What the hub keeps for GitHub. `repo` is the main repository. The app needs no stored credential per project. */
export const githubStore = hubStore<{ repo: string | null; accounts: GitHubAccount[]; repositories: GitHubRepository[] }>("github");

/** In the hub, "code" is "write" with a mark in the scope, and an employee's own repository is part of the scope too. */
const asAccess = ({ level, scope }: { level: "read" | "write"; scope: Record<string, unknown> }) => ({
  level: level === "write" && scope.code === true ? ("code" as const) : level,
  repo: typeof scope.repo === "string" ? scope.repo : null,
});

/** The repository this employee may use and what they may do there. */
export async function employeeRepo(tx: Tx, orgId: string, employeeId: string) {
  const found = await githubStore.employee(tx, orgId, employeeId);
  if (!found) return undefined;
  const { level, repo: own } = asAccess(found);
  const repo = own ?? found.connection.config.repo;
  const selected = found.connection.config.repositories?.find((r) => r.fullName === repo);
  return selected && { repo: selected.fullName, branch: selected.branch, level, projectId: found.projectId, installationId: selected.installationId, repositoryId: selected.repositoryId };
}

/** Encrypts secrets with a key derived from the server secret; changing that secret means reconnecting. */
export function createVault(secret: string) {
  const key = Buffer.from(hkdfSync("sha256", secret, "", "crew:integration-tokens", 32));
  return {
    // The owner is authenticated too, so a stored secret cannot be moved to another place.
    seal(text: string, owner: string) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(owner));
      const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
    },
    open(sealed: string, owner: string) {
      const raw = Buffer.from(sealed, "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(owner));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    },
  };
}
export type Vault = ReturnType<typeof createVault>;

/** Files that usually hold secrets are never read or written. */
const SECRET_FILE = /(^|\/)(\.env(?!\.(example|sample)$)[^/]*|[^/]*\.(pem|key|p12|pfx)|id_rsa|id_ed25519|\.npmrc)$/i;
/** A plain path inside the repository that an employee may read. */
export const readablePath = (path: string) =>
  path.length > 0 && path.length <= 300 && !path.includes("\\") && !SECRET_FILE.test(path) &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
/** `.github` holds automation that runs with the repository's secrets, so it is never written. */
export const writablePath = (path: string) => readablePath(path) && path.split("/")[0].toLowerCase() !== ".github";
/** Longer files are refused, not cut: a cut copy could later replace the whole file. */
export const MAX_FILE_CHARS = 60_000;

const encoded = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** `unsure`: the request may or may not have reached GitHub, so it must not be repeated blindly. */
export class GitHubError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly status?: number) {
    super(message);
  }
}

export function createGitHub(fetcher: typeof fetch = fetch) {
  /** `path` starts with "/" and is appended to GitHub's API address; a body makes it a POST. */
  async function request<T>(token: string, path: string, body?: unknown): Promise<T> {
    const res = await fetcher(`https://api.github.com${path}`, {
      method: body ? "POST" : "GET",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "uswah-app", "x-github-api-version": "2022-11-28" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new GitHubError("GitHub could not be reached or took too long", true);
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) throw new GitHubError(`GitHub refused the request (${res.status}): ${data.message ?? "no details"}`.slice(0, 300), res.status >= 500, res.status);
    return data as T;
  }
  return {
    request,
    /** Paths of the files on a branch. `truncated` when GitHub did not send them all. */
    async files(token: string, repo: string, branch: string) {
      const found = await request<{ tree: { path: string; type: string }[]; truncated?: boolean }>(token, `/repos/${repo}/git/trees/${encoded(branch)}?recursive=1`);
      return { paths: found.tree.filter((e) => e.type === "blob" && readablePath(e.path)).map((e) => e.path), truncated: !!found.truncated };
    },
    async fileText(token: string, repo: string, branch: string, path: string) {
      const found = await request<{ type?: string; content?: string; encoding?: string }>(token, `/repos/${repo}/contents/${encoded(path)}?ref=${encodeURIComponent(branch)}`);
      if (found.type !== "file" || found.encoding !== "base64") throw new GitHubError("That is not a file that can be read");
      const text = Buffer.from(found.content ?? "", "base64").toString("utf8");
      if (text.includes("\0")) throw new GitHubError("That file is not text");
      if (text.length > MAX_FILE_CHARS) throw new GitHubError("That file is too large to read");
      return text;
    },
    /**
     * One commit on a new branch, then a pull request into `base`. The base branch is never changed.
     * Only the last step can be unsure: before it, at worst an unused branch is left behind.
     */
    async openPullRequest(token: string, repo: string, pull: { base: string; head: string; title: string; body: string; files: { path: string; content: string }[] }) {
      const safely = <T>(work: Promise<T>) => work.catch((error: Error) => {
        throw error instanceof GitHubError ? new GitHubError(error.message, false, error.status) : error;
      });
      const git = `/repos/${repo}/git`;
      const ref = await safely(request<{ object: { sha: string } }>(token, `${git}/ref/heads/${encoded(pull.base)}`));
      const parent = ref.object.sha;
      const commit = await safely(request<{ tree: { sha: string } }>(token, `${git}/commits/${parent}`));
      const tree = await safely(request<{ sha: string }>(token, `${git}/trees`, {
        base_tree: commit.tree.sha, tree: pull.files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
      }));
      const made = await safely(request<{ sha: string }>(token, `${git}/commits`, { message: pull.title, tree: tree.sha, parents: [parent] }));
      await safely(request(token, `${git}/refs`, { ref: `refs/heads/${pull.head}`, sha: made.sha }));
      const opened = await request<{ html_url?: string }>(token, `/repos/${repo}/pulls`, { title: pull.title, body: pull.body, head: pull.head, base: pull.base });
      return opened.html_url ?? "";
    },
    /** Titles of open issues; GitHub lists pull requests here too, so those are left out. */
    openIssues: async (token: string, repo: string) =>
      (await request<{ number: number; title: string; pull_request?: unknown }[]>(token, `/repos/${repo}/issues?state=open&per_page=30`))
        .filter((issue) => !issue.pull_request),
    createIssue: async (token: string, repo: string, issue: { title: string; body: string }) =>
      (await request<{ html_url?: string }>(token, `/repos/${repo}/issues`, issue)).html_url ?? "",
  };
}
export type GitHub = ReturnType<typeof createGitHub>;

const employeeAccess = z.strictObject({ level: z.enum(["none", "read", "write", "code"]), repo: z.string().max(200).nullable().optional() });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function githubRoutes(db: Db, appProvider: AppProvider) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/github";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  // Everyone in the project sees what is connected; only admins change it.
  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const state = await withOrg(db, orgId, async (tx) => {
      const row = await githubStore.connection(tx, orgId, projectId);
      const allowed = (await githubStore.access(tx, orgId, projectId)).map((a) => ({ employeeId: a.employeeId, ...asAccess(a) }));
      return {
        connected: !!row, repo: row?.config.repo ?? null, connectedAt: row?.createdAt ?? null, access: allowed,
        status: row ? (row.status === "connected" ? "connected" : "revoked") : null,
        lastSyncedAt: row?.checkedAt ?? null,
        accounts: (row?.config.accounts ?? []).map(({ login, avatarUrl }) => ({ login, avatarUrl })),
        repositories: (row?.config.repositories ?? []).map((r) => ({
          id: r.repositoryId, fullName: r.fullName, private: r.private, description: r.description,
          defaultBranch: r.defaultBranch, branch: r.branch, url: `https://github.com/${r.fullName}`,
        })),
      };
    });
    res.json({ ...state, appAvailable: !!(await appProvider()) });
  });

  // Asks GitHub whether every selected repository is still allowed.
  router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const row = await withOrg(db, orgId, (tx) => githubStore.connection(tx, orgId, projectId));
    if (!row) return sendError(res, 409, "conflict", "GitHub is not connected");
    const selected = row.config.repositories ?? [];
    const app = await appProvider();
    if (!app) return res.json({ ok: false, message: "GitHub is not set up on this server" });
    // Also records when the connection last worked.
    const answer = async (status: "connected" | "revoked", message: string) => {
      await withOrg(db, orgId, (tx) => githubStore.update(tx, orgId, projectId,
        status === "connected" ? { status, checkedAt: new Date() } : { status: "needs_reconnect" }));
      res.json({ ok: status === "connected", message });
    };
    try {
      const available = await app.repositories(row.config.accounts ?? []);
      const missing = selected.filter((s) => !available.some((r) => r.id === s.repositoryId));
      if (missing.length) return answer("revoked", `Access was removed for ${missing.map((m) => m.fullName).join(", ")}. Reconnect or change the selection.`);
      // Visibility, descriptions and default branches can change on GitHub.
      const repositories = selected.map((s) => {
        const now = available.find((r) => r.id === s.repositoryId)!;
        return { ...s, private: now.private, description: now.description, defaultBranch: now.defaultBranch };
      });
      await withOrg(db, orgId, (tx) => githubStore.update(tx, orgId, projectId, { config: { repositories } }));
    } catch (error) {
      if (!(error instanceof GitHubError)) throw error;
      if (![401, 403, 404].includes(error.status ?? 0)) return res.json({ ok: false, message: error.message });
      return answer("revoked", "GitHub no longer allows this connection. The app may have been removed or suspended; reconnect.");
    }
    return answer("connected", "GitHub allows every selected repository.");
  });

  router.put(`${path}/employees/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const input = parse(res, employeeAccess, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const [employee, row] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await tx.select({ status: aiEmployees.status }).from(aiEmployees)
          .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)))
        : [];
      return [found, await githubStore.connection(tx, orgId, projectId)] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => githubStore.revoke(tx, orgId, employeeId));
      return res.json({ employeeId, level, repo: null });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect GitHub on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    const selected = row.config.repositories ?? [];
    if (!selected.length) return sendError(res, 409, "conflict", "Select a repository on the Tools page first");
    const repo = input.repo && input.repo !== row.config.repo ? input.repo : null;
    if (repo && !selected.some((r) => r.fullName === repo)) return sendError(res, 400, "validation_failed", "Choose one of the project's selected repositories");
    await withOrg(db, orgId, (tx) => githubStore.grant(tx, orgId, projectId, employeeId, level === "read" ? "read" : "write",
      { ...(repo ? { repo } : {}), ...(level === "code" ? { code: true } : {}) }));
    res.json({ employeeId, level, repo });
  });

  router.delete(path, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    // Repositories and employee access go with it.
    await withOrg(db, orgId, async (tx) => {
      await githubStore.remove(tx, orgId, projectId);
      // And what is left from before Integration Tools.
      await tx.delete(schema.githubConnections).where(and(eq(schema.githubConnections.projectId, projectId), eq(schema.githubConnections.organizationId, orgId)));
    });
    res.status(204).end();
  });

  return router;
}
