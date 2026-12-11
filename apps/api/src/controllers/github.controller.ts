// A project's GitHub: an admin connects it once through the GitHub App (integrations/github-app.ts), picks repositories,
// and decides which employees may read issues or also draft them. Nothing long-lived from GitHub is stored.
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { type AppProvider } from "../services/github-setup.service.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { GitHubError } from "../integrations/github.js";
import { githubStore, asAccess, findProject, findEmployee } from "../models/github.model.js";

const employeeAccess = z.strictObject({ level: z.enum(["none", "read", "write", "code"]), repo: z.string().max(200).nullable().optional() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function githubController(db: Db, appProvider: AppProvider) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  const getGitHub = async (req: Request, res: Response) => {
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
  };

  const checkConnection = async (req: Request, res: Response) => {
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
  };

  const setEmployeeAccess = async (req: Request, res: Response) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const input = parse(res, employeeAccess, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const [employee, row] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await findEmployee(tx, orgId, projectId, employeeId)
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
  };

  const disconnect = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    // Repositories and employee access go with it.
    await withOrg(db, orgId, (tx) => githubStore.remove(tx, orgId, projectId));
    res.status(204).end();
  };

  return { getGitHub, checkConnection, setEmployeeAccess, disconnect };
}
