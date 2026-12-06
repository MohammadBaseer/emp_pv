// A project's Gmail: an admin signs in with Google once. Only the long-lived refresh token is kept, encrypted;
// short-lived access tokens are made when needed. The admin limits what employees may read with a Gmail search,
// and decides which employees may read or also draft emails. A drafted email is sent only after an admin or
// owner approves it (tools/gmail.ts).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { Vault } from "./github.js";
import type { createState } from "./github-app.js";
import { sendError } from "./http.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { recordInOrg } from "./org-log.js";
import { ActionError, type Tx } from "./tools/types.js";

const { aiEmployees, gmailAccess: access, gmailConnections: connections, memberships, projects } = schema;

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `gmail-token:${projectId}`;

const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"];

/** `unsure`: the request may or may not have reached Google, so it must not be repeated blindly. */
export class GmailError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

const REVOKED = "Google no longer accepts the connection. Connect Gmail again";

export interface Mail {
  at: Date | undefined;
  from: string;
  subject: string;
  text: string;
}

const decode = (data: string | undefined) => (data ? Buffer.from(data, "base64url").toString("utf8") : "");
type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
/** The readable text of a message: the plain-text part, or the HTML part with its tags removed. */
function textOf(part: Part): string {
  const plain: string[] = [];
  const html: string[] = [];
  const walk = (p: Part) => {
    if (p.mimeType === "text/plain" && p.body?.data) plain.push(decode(p.body.data));
    else if (p.mimeType === "text/html" && p.body?.data) html.push(decode(p.body.data));
    p.parts?.forEach(walk);
  };
  walk(part);
  const found = plain.length ? plain.join("\n") : html.join("\n").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
  return found.replace(/\s+/g, " ").trim();
}

export function createGmail(config: GoogleConfig | undefined, fetcher: typeof fetch = fetch) {
  async function call<T>(url: string, init: RequestInit): Promise<T> {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(20_000), redirect: "error" }).catch(() => {
      throw new GmailError("Google could not be reached or took too long", true);
    });
    if (res.status >= 500) throw new GmailError(`Google had a problem (${res.status})`, true);
    const data = (await res.json().catch(() => ({}))) as { error?: string | { message?: string; status?: string }; error_description?: string } & Record<string, unknown>;
    if (!res.ok) {
      const code = typeof data.error === "string" ? data.error : data.error?.status ?? "unknown";
      if (res.status === 401 || code === "invalid_grant" || code === "UNAUTHENTICATED") throw new GmailError(REVOKED, false, "invalid_grant");
      if (res.status === 403) throw new GmailError("Google did not allow that. Connect Gmail again and allow reading and sending email", false, "forbidden");
      if (res.status === 429) throw new GmailError("Google asked us to slow down. Try again in a minute", false, "rate_limited");
      throw new GmailError(`Google refused the request (${code})`, false, code);
    }
    return data as unknown as T;
  }
  const authed = (token: string, extra: RequestInit = {}): RequestInit => ({ ...extra, headers: { authorization: `Bearer ${token}`, ...(extra.headers ?? {}) } });
  const form = (values: Record<string, string>): RequestInit => ({
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString(),
  });
  return {
    configured: !!config,
    authorizeUrl: (state: string, redirectUri: string) =>
      `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: config!.clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES.join(" "),
        access_type: "offline", prompt: "consent", state,
      })}`,
    /** Trades the code from the sign-in for a refresh token. All the permissions must have been allowed. */
    async exchange(code: string, redirectUri: string) {
      const got = await call<{ refresh_token?: string; access_token?: string; scope?: string }>(
        "https://oauth2.googleapis.com/token", form({ code, client_id: config!.clientId, client_secret: config!.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }));
      const granted = (got.scope ?? "").split(" ");
      if (!got.refresh_token || !got.access_token) throw new GmailError("Google did not give a lasting connection. Try again");
      if (!SCOPES.every((s) => granted.includes(s))) throw new GmailError("Both permissions (read and send email) must be allowed. Try again and leave both ticked", false, "scopes");
      return { refreshToken: got.refresh_token, accessToken: got.access_token };
    },
    /** A short-lived access token. Throws code "invalid_grant" when the connection was revoked. */
    async accessToken(refreshToken: string) {
      const got = await call<{ access_token: string }>(
        "https://oauth2.googleapis.com/token", form({ refresh_token: refreshToken, client_id: config!.clientId, client_secret: config!.clientSecret, grant_type: "refresh_token" }));
      return got.access_token;
    },
    async address(accessToken: string) {
      return (await call<{ emailAddress: string }>("https://gmail.googleapis.com/gmail/v1/users/me/profile", authed(accessToken))).emailAddress;
    },
    /** The latest messages that match a Gmail search, newest first. */
    async messages(accessToken: string, query: string, limit: number, chars: number): Promise<Mail[]> {
      const listed = await call<{ messages?: { id: string }[] }>(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages?${new URLSearchParams({ q: query, maxResults: String(limit) })}`, authed(accessToken));
      return Promise.all((listed.messages ?? []).map(async ({ id }) => {
        const message = await call<Part & { internalDate?: string; payload: Part }>(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`, authed(accessToken));
        const header = (name: string) => message.payload.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "";
        return { at: message.internalDate ? new Date(Number(message.internalDate)) : undefined, from: header("from"), subject: header("subject"), text: textOf(message.payload).slice(0, chars) };
      }));
    },
    /** Sends one plain-text email and returns a link to it in Gmail. */
    async send(accessToken: string, to: string, subject: string, body: string) {
      const raw = [
        `To: ${to}`,
        `Subject: =?UTF-8?B?${Buffer.from(subject, "utf8").toString("base64")}?=`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=UTF-8",
        "Content-Transfer-Encoding: base64",
        "",
        Buffer.from(body, "utf8").toString("base64"),
      ].join("\r\n");
      const sent = await call<{ id: string; threadId?: string }>("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", authed(accessToken, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ raw: Buffer.from(raw, "utf8").toString("base64url") }),
      }));
      return `https://mail.google.com/mail/u/0/#all/${sent.threadId ?? sent.id}`;
    },
    /** Tells Google to forget the connection. Best effort: the token is forgotten here either way. */
    async revoke(refreshToken: string) {
      await fetcher(`https://oauth2.googleapis.com/revoke?${new URLSearchParams({ token: refreshToken })}`, { method: "POST", signal: AbortSignal.timeout(10_000), redirect: "error" }).catch(() => undefined);
    },
  };
}
export type Gmail = ReturnType<typeof createGmail>;

/** The Gmail account and search this employee may use, and what they may do. */
export async function employeeGmail(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await tx.select({ level: access.level, projectId: access.projectId, status: connections.status, email: connections.email, readQuery: connections.readQuery })
    .from(access)
    .innerJoin(connections, eq(connections.projectId, access.projectId))
    .where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId)));
  return row && row.status === "connected" ? row : undefined;
}

/** The refresh token of a project, opened only when it is needed. */
export async function gmailRefreshToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
  const [row] = await tx.select({ sealed: connections.refreshTokenEncrypted }).from(connections)
    .where(and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(projectId));
  } catch {
    return undefined;
  }
}

const queryBody = z.strictObject({ query: z.string().trim().min(1).max(200) });
const employeeBody = z.strictObject({ level: z.enum(["none", "read", "send"]) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function gmailRoutes(db: Db, vault: Vault | undefined, gmail: Gmail, state: ReturnType<typeof createState> | undefined, urls: { callback: string; web: string }) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/gmail";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  const own = (orgId: string, projectId: string) => and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId));

  // Everyone in the project sees what is connected, never a token.
  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const [row] = await tx.select({ email: connections.email, readQuery: connections.readQuery, status: connections.status, checkedAt: connections.checkedAt, createdAt: connections.createdAt }).from(connections).where(own(orgId, projectId));
      const allowed = await tx.select({ employeeId: access.employeeId, level: access.level }).from(access)
        .where(and(eq(access.projectId, projectId), eq(access.organizationId, orgId)));
      return { connected: !!row, email: row?.email ?? null, readQuery: row?.readQuery ?? null, status: row?.status ?? null, checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, access: allowed };
    });
    res.json({ ...found, available: gmail.configured && !!vault && !!state });
  });

  // Where to send the admin to sign in with Google.
  router.post(`${path}/authorize`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    if (!gmail.configured || !vault || !state) return sendError(res, 503, "not_configured", "Google sign-in is not set up on this server");
    res.json({ url: gmail.authorizeUrl(state.make({ userId: res.locals.user.id, orgId, projectId }), urls.callback) });
  });

  // Google sends the browser back here after the sign-in.
  router.get("/google/callback", async (req, res) => {
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?gmail=${outcome}`);
    const signed = state?.read(req.query.state);
    const { userId, orgId, projectId } = signed ?? {};
    if (!gmail.configured || !vault || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => tx.select({ role: memberships.role }).from(memberships)
      .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId!))));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(orgId, projectId))) return back(undefined, "invalid");
    if (req.query.error || typeof req.query.code !== "string") return back(projectId, "cancelled");
    const [org] = await withOrg(db, orgId, (tx) => tx.select({ status: schema.organizations.status }).from(schema.organizations).where(eq(schema.organizations.id, orgId)));
    if (org?.status !== "active") return back(projectId, "invalid");
    let connected: { refreshToken: string; email: string };
    try {
      const got = await gmail.exchange(req.query.code, urls.callback);
      connected = { refreshToken: got.refreshToken, email: await gmail.address(got.accessToken) };
    } catch (error) {
      if (!(error instanceof GmailError)) throw error;
      return back(projectId, error.code === "scopes" ? "scopes" : "error");
    }
    const values = { email: connected.email, refreshTokenEncrypted: vault.seal(connected.refreshToken, sealedFor(projectId)), status: "connected", checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(connections).values({ projectId, organizationId: orgId, ...values }).onConflictDoUpdate({ target: connections.projectId, set: values });
      await recordInOrg(tx, orgId, res.locals.user, { action: "gmail.connected", targetType: "project", targetId: projectId, details: { email: connected.email } });
    });
    back(projectId, "connected");
  });

  // Which messages employees may read: a Gmail search such as "label:support newer_than:7d".
  router.put(`${path}/query`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, queryBody, req.body);
    if (!input) return;
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const updated = await withOrg(db, orgId, (tx) => tx.update(connections).set({ readQuery: input.query }).where(own(orgId, projectId)).returning({ projectId: connections.projectId }));
    if (!updated.length) return sendError(res, 409, "conflict", "Connect Gmail first");
    res.json({ query: input.query });
  });

  // Asks Google whether the connection still works.
  router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const refresh = await withOrg(db, orgId, (tx) => gmailRefreshToken(tx, vault, orgId, projectId));
    if (!refresh) return sendError(res, 409, "conflict", "Connect Gmail first");
    const outcome = await gmail.accessToken(refresh).then(() => ({ ok: true, message: "Google accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof GmailError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "invalid_grant" };
    });
    await withOrg(db, orgId, (tx) => tx.update(connections)
      .set({ status: outcome.revoked ? "revoked" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}) }).where(own(orgId, projectId)));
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
      const [connected] = await tx.select({ projectId: connections.projectId }).from(connections).where(own(orgId, projectId));
      return [found, connected] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => tx.delete(access).where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId))));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect Gmail on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    await withOrg(db, orgId, (tx) => tx.insert(access).values({ employeeId, organizationId: orgId, projectId, level })
      .onConflictDoUpdate({ target: access.employeeId, set: { level } }));
    res.json({ employeeId, level });
  });

  // Forgets the connection and every employee's access, and tells Google to cancel it.
  router.delete(path, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const refresh = vault ? await withOrg(db, orgId, (tx) => gmailRefreshToken(tx, vault, orgId, projectId)) : undefined;
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(connections).where(own(orgId, projectId));
      await recordInOrg(tx, orgId, res.locals.user, { action: "gmail.disconnected", targetType: "project", targetId: projectId });
    });
    if (refresh) await gmail.revoke(refresh);
    res.status(204).end();
  });

  return router;
}
