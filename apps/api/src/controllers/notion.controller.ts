// A project's Notion: an admin pastes an internal integration token once (it is stored encrypted and never shown
// again), picks the pages and databases employees may use, and decides which employees may read them or also
// draft new pages. A drafted page is created only after an admin or owner approves it (tools/notion.ts).
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { recordInOrg } from "../models/org-log.model.js";
import { type createState } from "../utils/state.js";
import { NotionError, Notion } from "../integrations/notion.js";
import { sealedFor, store, notionToken, findProject, findEmployee } from "../models/notion.model.js";

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^(ntn_|secret_)[A-Za-z0-9]{20,100}$/, "Paste the internal integration token. It starts with ntn_ or secret_") });

const itemBody = z.strictObject({ items: z.array(z.uuid()).max(50) });

const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function notionController(db: Db, vault: Vault | undefined, notion: Notion, state: ReturnType<typeof createState> | undefined) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  /** Answers with Notion's reason when Notion refuses; anything else is a bug. */
  const asked = async <T>(res: Parameters<typeof sendError>[0], work: Promise<T>) => {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof NotionError)) throw error;
      sendError(res, 502, "notion_failed", error.message);
      return undefined;
    }
  };

  /** Stores a token the way pasting it does (the chosen items stay). */
  const connectWith = async (orgId: string, projectId: string, user: Parameters<typeof recordInOrg>[2], token: string) => {
    const who = await notion.identify(token);
    await withOrg(db, orgId, async (tx) => {
      await store.save(tx, orgId, projectId, { accountLabel: who.workspaceName, credential: vault!.seal(token, sealedFor(projectId)), config: { botName: who.botName } });
      await recordInOrg(tx, orgId, user, { action: "notion.connected", targetType: "project", targetId: projectId, details: { workspace: who.workspaceName } });
    });
    return who;
  };

  const getNotion = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const row = await store.connection(tx, orgId, projectId);
      const allowed = (await store.access(tx, orgId, projectId)).map(({ employeeId, level }) => ({ employeeId, level }));
      return {
        connected: !!row, workspaceName: row?.accountLabel ?? null, botName: row?.config.botName ?? null,
        status: row ? (row.status === "connected" ? "connected" : "revoked") : null,
        checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, items: row?.config.items ?? [], access: allowed,
      };
    });
    res.json({ ...found, available: !!vault, signIn: !!vault && !!state && await notion.oauth.configured() });
  };

  const saveToken = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, tokenBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const who = await asked(res, connectWith(orgId, projectId, res.locals.user, input.token));
    if (!who) return;
    res.json({ connected: true, workspaceName: who.workspaceName });
  };

  const listAvailableItems = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => notionToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Notion first");
    const found = await asked(res, notion.search(token));
    if (found) res.json({ data: found });
  };

  const chooseItems = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, itemBody, req.body);
    if (!input) return;
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => notionToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Notion first");
    const listed = await asked(res, notion.search(token));
    if (!listed) return;
    const chosen = [...new Set(input.items)].map((id) => listed.find((i) => i.id === id));
    if (chosen.some((i) => !i)) return sendError(res, 400, "validation_failed", "Choose pages and databases from the list");
    const picked = chosen.map((i) => ({ id: i!.id, kind: i!.kind, title: i!.title }));
    await withOrg(db, orgId, (tx) => store.update(tx, orgId, projectId, { config: { items: picked } }));
    res.json({ items: picked });
  };

  const checkConnection = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => notionToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Notion first");
    const outcome = await notion.identify(token).then(() => ({ ok: true, message: "Notion accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof NotionError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "unauthorized" };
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
    const [employee, row, selected] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await findEmployee(tx, orgId, projectId, employeeId)
        : [];
      const connected = await store.connection(tx, orgId, projectId);
      const picked = connected?.config.items ?? [];
      return [found, connected, picked] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => store.revoke(tx, orgId, employeeId));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect Notion on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!selected.length) return sendError(res, 409, "conflict", "Choose at least one page or database on the Tools page first");
    await withOrg(db, orgId, (tx) => store.grant(tx, orgId, projectId, employeeId, level));
    res.json({ employeeId, level });
  };

  const disconnect = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await store.remove(tx, orgId, projectId);
      await recordInOrg(tx, orgId, res.locals.user, { action: "notion.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  };

  return { getNotion, saveToken, listAvailableItems, chooseItems, checkConnection, setEmployeeAccess, disconnect, connectWith };
}
