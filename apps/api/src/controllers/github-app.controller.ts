// Connecting through a GitHub App: an admin signs in and installs the app on github.com, then chooses
// repositories and branches here. Nothing long-lived from GitHub is stored; short-lived installation
// tokens are made on the server when needed.
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { GitHubError } from "../integrations/github.js";
import { githubStore, type GitHubAccount as Account, type GitHubRepository } from "../models/github.model.js";
import { type AppProvider } from "../services/github-setup.service.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { createState } from "../utils/state.js";
import { findProject, findMemberRole, findOrganizationStatus } from "../models/github-app.model.js";

const selection = z.strictObject({
  repositories: z.array(z.strictObject({ id: z.number().int().positive(), branch: z.string().trim().min(1).max(250).optional() }))
    .min(1).max(50),
});

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function githubAppController(db: Db, appProvider: AppProvider, state: ReturnType<typeof createState> | undefined, urls: { callback: string; web: string }) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  const connection = (orgId: string, projectId: string) => withOrg(db, orgId, (tx) => githubStore.connection(tx, orgId, projectId));

  const notConfigured = "GitHub is not set up on this server";

  /** GitHub's refusals are shown to the admin; anything else is a bug. */
  const refused = (error: unknown) => {
    if (error instanceof GitHubError) return error.message;
    throw error;
  };

  const authorize = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const app = await appProvider();
    if (!app || !state) return sendError(res, 503, "not_configured", notConfigured);
    const signed = state.make({ userId: res.locals.user.id, orgId, projectId });
    res.json({ url: app.authorizeUrl(signed, urls.callback), installUrl: app.installUrl(signed) });
  };

  const signInCallback = async (req: Request, res: Response) => {
    const back = (projectId: string | undefined, outcome: string) =>
      res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?github=${outcome}`);
    const app = await appProvider();
    const signedState = state?.read(req.query.state);
    const { userId, orgId, projectId } = signedState ?? {};
    if (!app || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    const from = { userId: userId!, orgId, projectId };
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, from.orgId, (tx) => findMemberRole(tx, from.orgId, from.userId));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(from.orgId, from.projectId))) return back(undefined, "invalid");
    if (req.query.error) return back(from.projectId, "cancelled");
    const [org] = await withOrg(db, from.orgId, (tx) => findOrganizationStatus(tx, from.orgId));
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
  };

  const listAvailableRepositories = async (req: Request, res: Response) => {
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
  };

  const chooseRepositories = async (req: Request, res: Response) => {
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
  };

  const listBranches = async (req: Request, res: Response) => {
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
  };

  return { authorize, signInCallback, listAvailableRepositories, chooseRepositories, listBranches };
}
