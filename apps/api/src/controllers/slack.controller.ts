// A project's Slack: an admin pastes a bot token once (it is stored encrypted and never shown again), picks the
// channels employees may use, and decides which employees may read them or also draft messages.
// A drafted message is posted only after an admin or owner approves it (tools/slack.ts).
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { recordInOrg } from "../models/org-log.model.js";
import { type createState } from "../utils/state.js";
import { SlackError, Slack } from "../integrations/slack.js";
import { sealedFor, store, asLevel, slackToken, findProject, findEmployee } from "../models/slack.model.js";

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^xoxb-[A-Za-z0-9-]{10,200}$/, "Paste the Bot User OAuth Token. It starts with xoxb-") });

const channelBody = z.strictObject({ channels: z.array(z.string().regex(/^[CG][A-Z0-9]{7,20}$/)).max(50) });

const employeeBody = z.strictObject({ level: z.enum(["none", "read", "post"]) });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function slackController(db: Db, vault: Vault | undefined, slack: Slack, state: ReturnType<typeof createState> | undefined) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  /** Answers with Slack's reason when Slack refuses; anything else is a bug. */
  const asked = async <T>(res: Parameters<typeof sendError>[0], work: Promise<T>) => {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof SlackError)) throw error;
      sendError(res, 502, "slack_failed", error.message);
      return undefined;
    }
  };

  /** Stores a token the way pasting it does (the chosen channels stay). */
  const connectWith = async (orgId: string, projectId: string, user: Parameters<typeof recordInOrg>[2], token: string) => {
    const who = await slack.identify(token);
    await withOrg(db, orgId, async (tx) => {
      await store.save(tx, orgId, projectId, { accountLabel: who.teamName, credential: vault!.seal(token, sealedFor(projectId)), config: { teamId: who.teamId, botUserId: who.botUserId } });
      await recordInOrg(tx, orgId, user, { action: "slack.connected", targetType: "project", targetId: projectId, details: { team: who.teamName } });
    });
    return who;
  };

  const getSlack = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const row = await store.connection(tx, orgId, projectId);
      const allowed = (await store.access(tx, orgId, projectId)).map((a) => ({ employeeId: a.employeeId, level: asLevel(a.level) }));
      return {
        connected: !!row, teamName: row?.accountLabel ?? null, status: row ? (row.status === "connected" ? "connected" : "revoked") : null,
        checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, channels: row?.config.channels ?? [], access: allowed,
      };
    });
    res.json({ ...found, available: !!vault, signIn: !!vault && !!state && await slack.oauth.configured() });
  };

  const saveToken = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, tokenBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const who = await asked(res, connectWith(orgId, projectId, res.locals.user, input.token));
    if (!who) return;
    res.json({ connected: true, teamName: who.teamName });
  };

  const listAvailableChannels = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => slackToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Slack first");
    const found = await asked(res, slack.channels(token));
    if (found) res.json({ data: found });
  };

  const chooseChannels = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, channelBody, req.body);
    if (!input) return;
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => slackToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Slack first");
    const listed = await asked(res, slack.channels(token));
    if (!listed) return;
    const chosen = [...new Set(input.channels)].map((id) => listed.find((c) => c.id === id));
    if (chosen.some((c) => !c)) return sendError(res, 400, "validation_failed", "Choose channels from the list");
    const picked = chosen.map((c) => ({ id: c!.id, name: c!.name, private: c!.private }));
    await withOrg(db, orgId, (tx) => store.update(tx, orgId, projectId, { config: { channels: picked } }));
    res.json({ channels: picked });
  };

  const checkConnection = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => slackToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Slack first");
    const outcome = await slack.identify(token).then(() => ({ ok: true, message: "Slack accepts the connection." }), (error: unknown) => {
      if (!(error instanceof SlackError)) throw error;
      return { ok: false, message: error.message, revoked: ["invalid_auth", "token_revoked", "account_inactive"].includes(error.code ?? "") };
    });
    await withOrg(db, orgId, (tx) => store.update(tx, orgId, projectId, {
      status: "revoked" in outcome && outcome.revoked ? "needs_reconnect" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}),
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
      const picked = connected?.config.channels ?? [];
      return [found, connected, picked] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => store.revoke(tx, orgId, employeeId));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect Slack on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!selected.length) return sendError(res, 409, "conflict", "Choose at least one channel on the Tools page first");
    await withOrg(db, orgId, (tx) => store.grant(tx, orgId, projectId, employeeId, level === "post" ? "write" : "read"));
    res.json({ employeeId, level });
  };

  const disconnect = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await store.remove(tx, orgId, projectId);
      await recordInOrg(tx, orgId, res.locals.user, { action: "slack.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  };

  return { getSlack, saveToken, listAvailableChannels, chooseChannels, checkConnection, setEmployeeAccess, disconnect, connectWith };
}
