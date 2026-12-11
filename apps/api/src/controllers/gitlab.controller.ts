// A project's GitLab (gitlab.com): an admin pastes an access token once (it is stored encrypted and never shown again),
// picks the GitLab projects employees may use, and decides which employees may read them or also draft issues.
// A drafted issue is created only after an admin or owner approves it (tools/gitlab.ts).
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { recordInOrg } from "../models/org-log.model.js";
import { GitLabError, GitLabProject, GitLab } from "../integrations/gitlab.js";
import { sealedFor, store, gitlabToken, findProject, findEmployee } from "../models/gitlab.model.js";

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^glpat-[A-Za-z0-9_.-]{20,300}$/, "Paste the access token. It starts with glpat-") });

const projectsBody = z.strictObject({ projects: z.array(z.string().regex(/^[0-9]{1,15}$/)).max(20) });

const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function gitlabController(db: Db, vault: Vault | undefined, gitlab: GitLab) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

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

  const getGitLab = async (req: Request, res: Response) => {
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
  };

  const saveToken = async (req: Request, res: Response) => {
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
  };

  const listAvailableProjects = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await tokenOf(orgId, projectId);
    if (!token) return sendError(res, 409, "conflict", "Connect GitLab first");
    const found = await asked(res, gitlab.projects(token));
    if (found) res.json({ data: found });
  };

  const chooseProjects = async (req: Request, res: Response) => {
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
  };

  const checkConnection = async (req: Request, res: Response) => {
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
  };

  const setEmployeeAccess = async (req: Request, res: Response) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const input = parse(res, employeeBody, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const [employee, row] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await findEmployee(tx, orgId, projectId, employeeId)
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
  };

  const disconnect = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await store.remove(tx, orgId, projectId);
      await recordInOrg(tx, orgId, res.locals.user, { action: "gitlab.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  };

  return { getGitLab, saveToken, listAvailableProjects, chooseProjects, checkConnection, setEmployeeAccess, disconnect };
}
