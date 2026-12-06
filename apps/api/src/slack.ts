// A project's Slack: an admin pastes a bot token once (it is stored encrypted and never shown again), picks the
// channels employees may use, and decides which employees may read them or also draft messages.
// A drafted message is posted only after an admin or owner approves it (tools/slack.ts).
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

const { aiEmployees, slackAccess: access, slackChannels: channels, slackConnections: connections, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `slack-token:${projectId}`;

/** `unsure`: the request may or may not have reached Slack, so it must not be repeated blindly. */
export class SlackError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

/** What Slack says when it refuses, in words a person can act on. */
const REASONS: Record<string, string> = {
  not_in_channel: "The Slack app is not in that channel. Invite it there (type /invite @the-app in the channel)",
  channel_not_found: "Slack cannot find that channel",
  is_archived: "That channel is archived",
  invalid_auth: "Slack no longer accepts the token. Connect Slack again",
  token_revoked: "The Slack token was revoked. Connect Slack again",
  account_inactive: "The Slack app's account is inactive. Connect Slack again",
  missing_scope: "The Slack app is missing a permission (scope). Add chat:write, channels:read, groups:read, channels:history and groups:history, then reinstall it",
  ratelimited: "Slack asked us to slow down. Try again in a minute",
  restricted_action: "Slack's workspace settings do not allow the app to do that",
};

export interface SlackChannel {
  id: string;
  name: string;
  private: boolean;
}
export interface SlackMessage {
  at: Date;
  user: string;
  text: string;
}

/** The bot permissions the sign-in asks for. */
const SCOPES = ["chat:write", "channels:read", "groups:read", "channels:history", "groups:history"];

export function createSlack(fetcher: typeof fetch = fetch, getApp?: () => Promise<OAuthApp | undefined>) {
  async function call<T>(token: string, method: string, input: Record<string, string> | { json: unknown }): Promise<T> {
    const isJson = "json" in input;
    const url = `https://slack.com/api/${method}${isJson ? "" : `?${new URLSearchParams(input)}`}`;
    const res = await fetcher(url, {
      method: isJson ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, ...(isJson ? { "content-type": "application/json; charset=utf-8" } : {}) },
      body: isJson ? JSON.stringify(input.json) : undefined,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new SlackError("Slack could not be reached or took too long", true);
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Record<string, unknown>;
    if (!res.ok && res.status >= 500) throw new SlackError(`Slack had a problem (${res.status})`, true);
    if (!data.ok) {
      const code = typeof data.error === "string" ? data.error : "unknown";
      throw new SlackError(REASONS[code] ?? `Slack refused the request (${code})`, false, code);
    }
    return data as unknown as T;
  }
  return {
    /** Whether the server has an app of its own, so that admins can sign in instead of pasting a token. */
    oauth: {
      service: "slack" as const,
      configured: async () => !!(await getApp?.()),
      authorizeUrl: async (state: string, redirectUri: string) => {
        const app = (await getApp?.())!;
        return `https://slack.com/oauth/v2/authorize?${new URLSearchParams({ client_id: app!.clientId, scope: SCOPES.join(","), redirect_uri: redirectUri, state })}`;
      },
      /** Trades the code for the workspace's bot token. */
      async exchange(code: string, redirectUri: string) {
        const app = (await getApp?.())!;
        const { data } = await postForm(fetcher, "https://slack.com/api/oauth.v2.access", { code, client_id: app!.clientId, client_secret: app!.clientSecret, redirect_uri: redirectUri })
          .catch(() => { throw new SlackError("Slack could not be reached or took too long", true); });
        if (data.ok !== true || typeof data.access_token !== "string") throw new SlackError(`Slack did not complete the sign-in (${String(data.error ?? "unknown")})`);
        return data.access_token;
      },
    },
    /** Which workspace and bot a token belongs to. */
    async identify(token: string) {
      const found = await call<{ team: string; team_id: string; user_id: string }>(token, "auth.test", { json: {} });
      return { teamId: found.team_id, teamName: found.team, botUserId: found.user_id };
    },
    /** Public and private channels the app can see, at most 1,000. */
    async channels(token: string): Promise<SlackChannel[]> {
      const found: SlackChannel[] = [];
      let cursor = "";
      for (let page = 0; page < 5; page++) {
        const answer = await call<{ channels: { id: string; name: string; is_private?: boolean }[]; response_metadata?: { next_cursor?: string } }>(
          token, "conversations.list", { types: "public_channel,private_channel", exclude_archived: "true", limit: "200", ...(cursor ? { cursor } : {}) });
        found.push(...answer.channels.map((c) => ({ id: c.id, name: c.name, private: !!c.is_private })));
        cursor = answer.response_metadata?.next_cursor ?? "";
        if (!cursor) break;
      }
      return found;
    },
    /** The latest messages, oldest first. Only people's and apps' own text is kept. */
    async history(token: string, channel: string, limit: number): Promise<SlackMessage[]> {
      const answer = await call<{ messages: { ts: string; user?: string; bot_id?: string; text?: string; subtype?: string }[] }>(token, "conversations.history", { channel, limit: String(limit) });
      return answer.messages.filter((m) => !m.subtype && m.text).map((m) => ({ at: new Date(Number(m.ts) * 1000), user: m.user ?? m.bot_id ?? "unknown", text: m.text! })).reverse();
    },
    /** Posts a message and returns a link to it. */
    async post(token: string, channel: string, text: string) {
      const sent = await call<{ ts: string; channel: string }>(token, "chat.postMessage", { json: { channel, text, unfurl_links: false, unfurl_media: false } });
      // The message is already posted; a missing link must not look like a failure.
      const link = await call<{ permalink?: string }>(token, "chat.getPermalink", { channel: sent.channel, message_ts: sent.ts }).catch(() => undefined);
      return link?.permalink ?? "https://slack.com/app_redirect?channel=" + encodeURIComponent(sent.channel);
    },
  };
}
export type Slack = ReturnType<typeof createSlack>;

/** The workspace and channels this employee may use, and what they may do. */
export async function employeeSlack(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await tx.select({ level: access.level, projectId: access.projectId, status: connections.status, team: connections.teamName })
    .from(access)
    .innerJoin(connections, eq(connections.projectId, access.projectId))
    .where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId)));
  if (!row || row.status !== "connected") return undefined;
  const allowed = await tx.select({ id: channels.channelId, name: channels.name }).from(channels)
    .where(and(eq(channels.projectId, row.projectId), eq(channels.organizationId, orgId)));
  return allowed.length ? { level: row.level, projectId: row.projectId, team: row.team, channels: allowed } : undefined;
}

/** The token of a project, opened only when it is needed. */
export async function slackToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
  const [row] = await tx.select({ sealed: connections.tokenEncrypted }).from(connections)
    .where(and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(projectId));
  } catch {
    return undefined;
  }
}

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^xoxb-[A-Za-z0-9-]{10,200}$/, "Paste the Bot User OAuth Token. It starts with xoxb-") });
const channelBody = z.strictObject({ channels: z.array(z.string().regex(/^[CG][A-Z0-9]{7,20}$/)).max(50) });
const employeeBody = z.strictObject({ level: z.enum(["none", "read", "post"]) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function slackRoutes(db: Db, vault: Vault | undefined, slack: Slack, state: ReturnType<typeof createState> | undefined, webOrigin: string) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/slack";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  const own = (orgId: string, projectId: string) => and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId));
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
    const values = { ...who, tokenEncrypted: vault!.seal(token, sealedFor(projectId)), status: "connected", checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(connections).values({ projectId, organizationId: orgId, ...values })
        .onConflictDoUpdate({ target: connections.projectId, set: values });
      await recordInOrg(tx, orgId, user, { action: "slack.connected", targetType: "project", targetId: projectId, details: { team: who.teamName } });
    });
    return who;
  };
  oauthRoutes(router, db, slack.oauth, { vault, state, urls: { web: webOrigin, api: webOrigin }, connect: async (orgId, projectId, user, token) => void (await connectWith(orgId, projectId, user, token)) });

  // Everyone in the project sees what is connected, never the token.
  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const [row] = await tx.select({ teamName: connections.teamName, status: connections.status, checkedAt: connections.checkedAt, createdAt: connections.createdAt }).from(connections).where(own(orgId, projectId));
      const selected = await tx.select({ id: channels.channelId, name: channels.name, private: channels.private }).from(channels)
        .where(and(eq(channels.projectId, projectId), eq(channels.organizationId, orgId)));
      const allowed = await tx.select({ employeeId: access.employeeId, level: access.level }).from(access)
        .where(and(eq(access.projectId, projectId), eq(access.organizationId, orgId)));
      return { connected: !!row, teamName: row?.teamName ?? null, status: row?.status ?? null, checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, channels: selected, access: allowed };
    });
    res.json({ ...found, available: !!vault, signIn: !!vault && !!state && await slack.oauth.configured() });
  });

  // Connects, or replaces the token of an existing connection (the chosen channels stay).
  router.put(`${path}/token`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, tokenBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const who = await asked(res, connectWith(orgId, projectId, res.locals.user, input.token));
    if (!who) return;
    res.json({ connected: true, teamName: who.teamName });
  });

  // The channels the app can see, to choose from. Admins only, because it reaches out to Slack.
  router.get(`${path}/available-channels`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => slackToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Slack first");
    const found = await asked(res, slack.channels(token));
    if (found) res.json({ data: found });
  });

  // The chosen channels are checked against what Slack lists now, so a name cannot be made up.
  router.put(`${path}/channels`, requireRole(db, "admin"), async (req, res) => {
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
    const rows = chosen.map((c) => ({ projectId, organizationId: orgId, channelId: c!.id, name: c!.name, private: c!.private }));
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(channels).where(and(eq(channels.projectId, projectId), eq(channels.organizationId, orgId)));
      if (rows.length) await tx.insert(channels).values(rows);
    });
    res.json({ channels: rows.map((r) => ({ id: r.channelId, name: r.name, private: r.private })) });
  });

  // Asks Slack whether the token still works.
  router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => slackToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Slack first");
    const outcome = await slack.identify(token).then(() => ({ ok: true, message: "Slack accepts the connection." }), (error: unknown) => {
      if (!(error instanceof SlackError)) throw error;
      return { ok: false, message: error.message, revoked: ["invalid_auth", "token_revoked", "account_inactive"].includes(error.code ?? "") };
    });
    await withOrg(db, orgId, (tx) => tx.update(connections)
      .set({ status: outcome.ok ? "connected" : "revoked" in outcome && outcome.revoked ? "revoked" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}) }).where(own(orgId, projectId)));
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
      const picked = await tx.select({ id: channels.channelId }).from(channels).where(and(eq(channels.projectId, projectId), eq(channels.organizationId, orgId)));
      return [found, connected, picked] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => tx.delete(access).where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId))));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect Slack on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!selected.length) return sendError(res, 409, "conflict", "Choose at least one channel on the Tools page first");
    await withOrg(db, orgId, (tx) => tx.insert(access).values({ employeeId, organizationId: orgId, projectId, level })
      .onConflictDoUpdate({ target: access.employeeId, set: { level } }));
    res.json({ employeeId, level });
  });

  // Forgets the token, the channels and every employee's access.
  router.delete(path, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(connections).where(own(orgId, projectId));
      await recordInOrg(tx, orgId, res.locals.user, { action: "slack.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  });

  return router;
}
