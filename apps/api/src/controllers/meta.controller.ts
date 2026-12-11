// A project's Facebook Page, and the Instagram professional account linked to a Page. An admin pastes a Page access token
// once (stored encrypted, never shown again) and decides which employees may read the recent posts or also draft new ones.
// A drafted post is published only after an admin or owner approves it (tools/meta.ts).
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { recordInOrg } from "../models/org-log.model.js";
import { MetaService, META_NAMES, MetaError, MetaAccount, Meta } from "../integrations/meta.js";
import { sealedFor, stores, metaToken, findProject, findEmployee } from "../models/meta.model.js";

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^EAA[A-Za-z0-9]{20,1000}$/, "Paste the Page access token. It starts with EAA") });

const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function metaController(db: Db, vault: Vault | undefined, meta: Meta) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  const forService = (service: MetaService) => {
    const store = stores[service];

    const name = META_NAMES[service];

    const getConnection = async (req: Request, res: Response) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      const found = await withOrg(db, orgId, async (tx) => {
        const row = await store.connection(tx, orgId, projectId);
        const allowed = (await store.access(tx, orgId, projectId)).map(({ employeeId, level }) => ({ employeeId, level }));
        return {
          connected: !!row, accountName: row?.accountLabel ?? null,
          status: row ? (row.status === "connected" ? "connected" : "revoked") : null,
          checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, access: allowed,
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
      let account: MetaAccount;
      try {
        account = await meta.identify(input.token, service);
      } catch (error) {
        if (!(error instanceof MetaError)) throw error;
        return sendError(res, 502, "meta_failed", error.message);
      }
      await withOrg(db, orgId, async (tx) => {
        await store.save(tx, orgId, projectId, { accountLabel: account.name, credential: vault.seal(input.token, sealedFor(projectId, service)), config: { accountId: account.id } });
        await recordInOrg(tx, orgId, res.locals.user, { action: `${service}.connected`, targetType: "project", targetId: projectId, details: { account: account.name } });
      });
      res.json({ connected: true, accountName: account.name });
    };

    const checkConnection = async (req: Request, res: Response) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      const token = await withOrg(db, orgId, (tx) => metaToken(tx, vault, orgId, projectId, service));
      if (!token) return sendError(res, 409, "conflict", `Connect ${name} first`);
      const outcome = await meta.identify(token, service).then(() => ({ ok: true, message: `${name} accepts the connection.`, revoked: false }), (error: unknown) => {
        if (!(error instanceof MetaError)) throw error;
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
      if (!row) return sendError(res, 409, "conflict", `Connect ${name} on the Tools page first`);
      if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
      await withOrg(db, orgId, (tx) => store.grant(tx, orgId, projectId, employeeId, level));
      res.json({ employeeId, level });
    };

    const disconnect = async (req: Request, res: Response) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      await withOrg(db, orgId, async (tx) => {
        await store.remove(tx, orgId, projectId);
        await recordInOrg(tx, orgId, res.locals.user, { action: `${service}.disconnected`, targetType: "project", targetId: projectId });
      });
      res.status(204).end();
    };

    return { getConnection, saveToken, checkConnection, setEmployeeAccess, disconnect };
  };

  return { forService };
}
