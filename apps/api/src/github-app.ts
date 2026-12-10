// Connecting through a GitHub App: an admin signs in and installs the app on github.com, then chooses
// repositories and branches here. Nothing long-lived from GitHub is stored; short-lived installation
// tokens are made on the server when needed.
import { createHmac, createSign, hkdfSync, timingSafeEqual } from "node:crypto";
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { GitHubError, githubStore, type GitHub, type GitHubAccount as Account, type GitHubRepository } from "./github.js";
import type { AppProvider } from "./github-setup.js";
import { sendError } from "./http.js";
import { parse, requireRole, type Db } from "./organizations.js";

const { memberships, projects } = schema;

export interface GitHubAppConfig {
  appId: string;
  /** The app's name in its GitHub URL. */
  slug: string;
  clientId: string;
  clientSecret: string;
  /** PEM text. */
  privateKey: string;
}

interface Repo {
  id: number; full_name: string; name: string; owner: { login: string }; private: boolean; description: string | null;
  default_branch: string; html_url: string; has_issues: boolean;
}
interface Installation { id: number; account: { login: string; avatar_url: string } }

const PAGES = 10; // Up to 1,000 entries per list.

export function createGitHubApp(config: GitHubAppConfig, github: GitHub, fetcher: typeof fetch = fetch) {
  const appJwt = () => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const body = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: config.appId })}`;
    return `${body}.${createSign("RSA-SHA256").update(body).sign(config.privateKey, "base64url")}`;
  };

  /** A token for one installation, valid for about an hour. Never stored or sent to the browser. */
  async function installationToken(installationId: number, repositoryId?: number, permissions: Record<string, "read" | "write"> = { issues: "write" }) {
    const made = await github.request<{ token: string }>(appJwt(), `/app/installations/${installationId}/access_tokens`,
      repositoryId ? { repository_ids: [repositoryId], permissions: { ...permissions, metadata: "read" } } : {});
    return made.token;
  }

  async function pages<T>(token: string, path: string, pick: (data: unknown) => T[]) {
    const all: T[] = [];
    for (let page = 1; page <= PAGES; page++) {
      const found = pick(await github.request(token, `${path}?per_page=100&page=${page}`));
      all.push(...found);
      if (found.length < 100) break;
    }
    return all;
  }
  const repoList = (data: unknown) => (data as { repositories: Repo[] }).repositories;

  return {
    installationToken,
    authorizeUrl: (state: string, redirectUri: string) =>
      `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: config.clientId, redirect_uri: redirectUri, state })}`,
    installUrl: (state: string) => `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new?${new URLSearchParams({ state })}`,

    /**
     * What the person who signed in can actually reach. An installation id in a callback URL proves nothing,
     * so only this list is ever trusted. The user's token is used here and then discarded.
     */
    async accountsFor(code: string): Promise<Account[]> {
      const res = await fetcher("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", "user-agent": "uswah-app" },
        body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code }),
        signal: AbortSignal.timeout(20_000),
        redirect: "error",
      }).catch(() => {
        throw new GitHubError("GitHub could not be reached or took too long", true);
      });
      const { access_token: token } = (await res.json().catch(() => ({}))) as { access_token?: string };
      if (!token) throw new GitHubError("GitHub did not accept the sign-in. Please try again.");
      const installed = await pages<Installation>(token, "/user/installations", (d) => (d as { installations: Installation[] }).installations);
      return Promise.all(installed.map(async (i) => ({
        installationId: i.id, login: i.account.login, avatarUrl: i.account.avatar_url,
        repositoryIds: (await pages<Repo>(token, `/user/installations/${i.id}/repositories`, repoList)).map((r) => r.id),
      })));
    },

    /** Repositories that are both granted to the app and reachable by the person who connected. */
    async repositories(accounts: Account[]) {
      const lists = await Promise.all(accounts.map(async (account) => {
        const allowed = new Set(account.repositoryIds);
        const found = await pages<Repo>(await installationToken(account.installationId), "/installation/repositories", repoList);
        return found.filter((r) => allowed.has(r.id)).map((r) => ({
          id: r.id, installationId: account.installationId, fullName: r.full_name, name: r.name, owner: r.owner.login,
          private: r.private, description: r.description, defaultBranch: r.default_branch, url: r.html_url, hasIssues: r.has_issues,
        }));
      }));
      return lists.flat();
    },

    async branches(installationId: number, fullName: string) {
      const token = await installationToken(installationId);
      return (await pages<{ name: string }>(token, `/repos/${fullName}/branches`, (d) => d as { name: string }[])).map((b) => b.name);
    },
    async hasBranch(installationId: number, fullName: string, branch: string) {
      try {
        await github.request(await installationToken(installationId), `/repos/${fullName}/branches/${encodeURIComponent(branch)}`);
        return true;
      } catch (error) {
        if (error instanceof GitHubError && error.status === 404) return false;
        throw error;
      }
    },
  };
}
export type GitHubApp = ReturnType<typeof createGitHubApp>;

/** The `state` sent to GitHub and back: signed, short-lived, and tied to the person who started. */
export function createState(secret: string) {
  const key = Buffer.from(hkdfSync("sha256", secret, "", "crew:github-state", 32));
  const sign = (body: string) => createHmac("sha256", key).update(body).digest();
  // With a project: connecting it. Without: a platform admin creating the app (github-setup.ts).
  const shape = z.object({ userId: z.string(), orgId: z.uuid().optional(), projectId: z.uuid().optional(), employeeId: z.uuid().optional(), service: z.enum(["gmail", "calendar", "drive", "sheets"]).optional(), expires: z.number() });
  return {
    make(data: { userId: string; orgId?: string; projectId?: string; employeeId?: string; service?: "gmail" | "calendar" | "drive" | "sheets" }) {
      const body = Buffer.from(JSON.stringify({ ...data, expires: Date.now() + 15 * 60_000 })).toString("base64url");
      return `${body}.${sign(body).toString("base64url")}`;
    },
    read(state: unknown) {
      if (typeof state !== "string") return null;
      const [body = "", signature = ""] = state.split(".");
      const given = Buffer.from(signature, "base64url");
      const expected = sign(body);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      // Only text we signed ourselves reaches this point.
      const data = shape.safeParse(JSON.parse(Buffer.from(body, "base64url").toString()));
      return data.success && data.data.expires > Date.now() ? data.data : null;
    },
  };
}

const selection = z.strictObject({
  repositories: z.array(z.strictObject({ id: z.number().int().positive(), branch: z.string().trim().min(1).max(250).optional() }))
    .min(1).max(50),
});
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function githubAppRoutes(db: Db, appProvider: AppProvider, state: ReturnType<typeof createState> | undefined, urls: { callback: string; web: string }) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/github";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  const connection = (orgId: string, projectId: string) => withOrg(db, orgId, (tx) => githubStore.connection(tx, orgId, projectId));
  const notConfigured = "GitHub is not set up on this server";
  /** GitHub's refusals are shown to the admin; anything else is a bug. */
  const refused = (error: unknown) => {
    if (error instanceof GitHubError) return error.message;
    throw error;
  };

  router.post(`${path}/authorize`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const app = await appProvider();
    if (!app || !state) return sendError(res, 503, "not_configured", notConfigured);
    const signed = state.make({ userId: res.locals.user.id, orgId, projectId });
    res.json({ url: app.authorizeUrl(signed, urls.callback), installUrl: app.installUrl(signed) });
  });

  // GitHub sends the browser back here, after signing in and after installing.
  router.get("/github/callback", async (req, res) => {
    const back = (projectId: string | undefined, outcome: string) =>
      res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?github=${outcome}`);
    const app = await appProvider();
    const signedState = state?.read(req.query.state);
    const { userId, orgId, projectId } = signedState ?? {};
    if (!app || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    const from = { userId: userId!, orgId, projectId };
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, from.orgId, (tx) => tx.select({ role: memberships.role }).from(memberships)
      .where(and(eq(memberships.organizationId, from.orgId), eq(memberships.userId, from.userId))));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(from.orgId, from.projectId))) return back(undefined, "invalid");
    if (req.query.error) return back(from.projectId, "cancelled");
    const [org] = await withOrg(db, from.orgId, (tx) => tx.select({ status: schema.organizations.status }).from(schema.organizations).where(eq(schema.organizations.id, from.orgId)));
    if (org?.status !== "active") return back(from.projectId, "invalid");
    const signed = String(req.query.state);
    // Back from installing without a sign-in code: sign in to prove what this person can reach.
    if (typeof req.query.code !== "string") return res.redirect(app.authorizeUrl(signed, urls.callback));

    let accounts: Account[];
    try {
      accounts = await app.accountsFor(req.query.code);
    } catch (error) {
      refused(error);
      return back(from.projectId, "error");
    }
    // Signed in, but the app is not installed anywhere this person can see.
    if (!accounts.length) return res.redirect(app.installUrl(signed));

    await withOrg(db, from.orgId, (tx) => githubStore.save(tx, from.orgId, from.projectId,
      { accountLabel: accounts.map((a) => a.login).join(", "), credential: "", config: { accounts } }));
    back(from.projectId, "connected");
  });

  router.get(`${path}/available`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const row = await connection(orgId, projectId);
    const app = await appProvider();
    if (!app || !row) return sendError(res, 409, "conflict", "Connect GitHub first");
    try {
      res.json({ data: await app.repositories(row.config.accounts ?? []) });
    } catch (error) {
      sendError(res, 502, "github_failed", refused(error));
    }
  });

  // The repositories the project uses, each with a branch. One of them is the main repository.
  router.put(`${path}/repositories`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, selection, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const row = await connection(orgId, projectId);
    const app = await appProvider();
    if (!app || !row) return sendError(res, 409, "conflict", "Connect GitHub first");

    const chosen: GitHubRepository[] = [];
    try {
      const available = await app.repositories(row.config.accounts ?? []);
      for (const { id, branch } of input.repositories) {
        const repo = available.find((r) => r.id === id);
        if (!repo) return sendError(res, 400, "validation_failed", "That repository is not available to this connection");
        if (!repo.hasIssues) return sendError(res, 400, "validation_failed", `Issues are turned off for ${repo.fullName}`);
        const wanted = branch ?? repo.defaultBranch;
        if (wanted !== repo.defaultBranch && !(await app.hasBranch(repo.installationId, repo.fullName, wanted))) {
          return sendError(res, 400, "validation_failed", `${repo.fullName} has no branch ${wanted}`);
        }
        chosen.push({
          repositoryId: repo.id, installationId: repo.installationId, fullName: repo.fullName,
          private: repo.private, description: repo.description, defaultBranch: repo.defaultBranch, branch: wanted,
        });
      }
    } catch (error) {
      return sendError(res, 502, "github_failed", refused(error));
    }

    const names = chosen.map((c) => c.fullName);
    const main = row.config.repo && names.includes(row.config.repo) ? row.config.repo : names[0];
    await withOrg(db, orgId, async (tx) => {
      // An employee set to a repository that is no longer selected loses access rather than moving to another one.
      for (const a of await githubStore.access(tx, orgId, projectId)) {
        if (typeof a.scope.repo === "string" && !names.includes(a.scope.repo)) await githubStore.revoke(tx, orgId, a.employeeId);
      }
      await githubStore.update(tx, orgId, projectId, { config: { repo: main, repositories: chosen }, status: "connected", checkedAt: new Date() });
    });
    res.json({ repositories: names });
  });

  router.get(`${path}/repositories/:repositoryId/branches`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, repositoryId } = req.params as { orgId: string; projectId: string; repositoryId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const row = await connection(orgId, projectId);
    const app = await appProvider();
    if (!app || !row) return sendError(res, 409, "conflict", "Connect GitHub first");
    try {
      const repo = (await app.repositories(row.config.accounts ?? [])).find((r) => String(r.id) === repositoryId);
      if (!repo) return sendError(res, 404, "not_found", "Repository not found");
      res.json({ data: await app.branches(repo.installationId, repo.fullName), defaultBranch: repo.defaultBranch });
    } catch (error) {
      sendError(res, 502, "github_failed", refused(error));
    }
  });

  return router;
}
