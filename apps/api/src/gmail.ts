// An employee's own Gmail: an admin signs in with Google for that employee (each has a separate account). Only the
// long-lived refresh token is kept, encrypted; short-lived access tokens are made when needed. The admin limits what
// the employee may read with a Gmail search and decides whether it may also draft emails. A drafted email is sent
// only after an admin or owner approves it (tools/gmail.ts). The app with Google is entered by a super admin.
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { Vault } from "./github.js";
import type { AppLookup } from "./oauth-apps.js";
import type { createState } from "./github-app.js";
import { sendError } from "./http.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { recordInOrg } from "./org-log.js";
import { ActionError, type Tx } from "./tools/types.js";

const { aiEmployees, gmailConnections: connections, memberships, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another employee. */
export const sealedFor = (employeeId: string) => `gmail-token:${employeeId}`;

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

export function createGmail(getApp: AppLookup | undefined, fetcher: typeof fetch = fetch) {
  async function call<T>(url: string, init: RequestInit): Promise<T> {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(20_000), redirect: "error" }).catch(() => {
      throw new GmailError("Google could not be reached or took too long", true);
    });
    if (res.status >= 500) throw new GmailError(`Google had a problem (${res.status})`, true);
    const data = (await res.json().catch(() => ({}))) as { error?: string | { message?: string; status?: string }; error_description?: string } & Record<string, unknown>;
    if (!res.ok) {
      const code = typeof data.error === "string" ? data.error : data.error?.status ?? "unknown";
      if (res.status === 401 || code === "invalid_grant" || code === "UNAUTHENTICATED") throw new GmailError(REVOKED, false, "invalid_grant");
      if (res.status === 403) {
        const why = typeof data.error === "object" ? (data.error?.message ?? "").replace(/\s+/g, " ").slice(0, 220) : "";
        const off = /has not been used|is disabled|accessNotConfigured|SERVICE_DISABLED/i.test(JSON.stringify(data).slice(0, 2000));
        throw new GmailError(off
          ? `The Gmail API is not switched on in your Google Cloud project. Open APIs & Services, Library, enable the Gmail API, wait a minute and try again.${why ? ` Google says: ${why}` : ""}`
          : `Google did not allow that. Connect Gmail again and allow reading and sending email.${why ? ` Google says: ${why}` : ""}`, false, "forbidden");
      }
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
    configured: async () => !!(await getApp?.()),
    authorizeUrl: async (state: string, redirectUri: string) => {
      const app = (await getApp?.())!;
      return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: app.clientId, redirect_uri: redirectUri, response_type: "code", scope: SCOPES.join(" "),
        access_type: "offline", prompt: "consent", state,
      })}`;
    },
    /** Trades the code from the sign-in for a refresh token. All the permissions must have been allowed. */
    async exchange(code: string, redirectUri: string) {
      const app = (await getApp?.())!;
      const got = await call<{ refresh_token?: string; access_token?: string; scope?: string }>(
        "https://oauth2.googleapis.com/token", form({ code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }));
      const granted = (got.scope ?? "").split(" ");
      if (!got.refresh_token || !got.access_token) throw new GmailError("Google did not give a lasting connection. Try again");
      if (!SCOPES.every((s) => granted.includes(s))) throw new GmailError("Both permissions (read and send email) must be allowed. Try again and leave both ticked", false, "scopes");
      return { refreshToken: got.refresh_token, accessToken: got.access_token };
    },
    /** A short-lived access token. Throws code "invalid_grant" when the connection was revoked. */
    async accessToken(refreshToken: string) {
      const app = (await getApp?.())!;
      const got = await call<{ access_token: string }>(
        "https://oauth2.googleapis.com/token", form({ refresh_token: refreshToken, client_id: app.clientId, client_secret: app.clientSecret, grant_type: "refresh_token" }));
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
    /** Sends one plain-text email and returns a link to it in Gmail. Every address was checked to hold no spaces or line breaks. Gmail takes the Bcc header out before delivering. */
    async send(accessToken: string, { to, cc = [], bcc = [], subject, body }: { to: string[]; cc?: string[]; bcc?: string[]; subject: string; body: string }) {
      const raw = [
        `To: ${to.join(", ")}`,
        ...(cc.length ? [`Cc: ${cc.join(", ")}`] : []),
        ...(bcc.length ? [`Bcc: ${bcc.join(", ")}`] : []),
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

/** The Gmail account and search this employee may use, and what it may do. */
export async function employeeGmail(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await tx.select({ level: connections.level, projectId: connections.projectId, status: connections.status, email: connections.email, readQuery: connections.readQuery })
    .from(connections)
    .where(and(eq(connections.employeeId, employeeId), eq(connections.organizationId, orgId)));
  return row && row.status === "connected" ? row : undefined;
}

/** The refresh token of an employee's account, opened only when it is needed. */
export async function gmailRefreshToken(tx: Tx, vault: Vault, orgId: string, employeeId: string) {
  const [row] = await tx.select({ sealed: connections.refreshTokenEncrypted }).from(connections)
    .where(and(eq(connections.employeeId, employeeId), eq(connections.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(employeeId));
  } catch {
    return undefined;
  }
}

const updateBody = z.strictObject({ query: z.string().trim().min(1).max(200).optional(), level: z.enum(["read", "send"]).optional() })
  .refine((v) => v.query !== undefined || v.level !== undefined, "Nothing to change");
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function gmailRoutes(db: Db, vault: Vault | undefined, gmail: Gmail, state: ReturnType<typeof createState> | undefined, urls: { callback: string; web: string }) {
  const router = Router();
  const project = "/orgs/:orgId/projects/:projectId";
  const one = `${project}/employees/:employeeId/gmail`;
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  /** The employee must belong to this project and not be fired. */
  const employeeIn = async (orgId: string, projectId: string, employeeId: string) => {
    if (!isId(employeeId) || !(await hasProject(orgId, projectId))) return undefined;
    const [found] = await withOrg(db, orgId, (tx) => tx.select({ status: aiEmployees.status }).from(aiEmployees)
      .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId))));
    return found;
  };
  const own = (orgId: string, employeeId: string) => and(eq(connections.employeeId, employeeId), eq(connections.organizationId, orgId));

  // Everyone in the project sees which employees have an account and what they may do, never a token.
  router.get(`${project}/gmail`, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const accounts = await withOrg(db, orgId, (tx) => tx.select({
      employeeId: connections.employeeId, email: connections.email, readQuery: connections.readQuery, level: connections.level, status: connections.status, checkedAt: connections.checkedAt, connectedAt: connections.createdAt,
    }).from(connections).where(and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId))));
    res.json({ accounts, available: !!vault && !!state && (await gmail.configured()) });
  });

  // Where to send the admin to sign in with Google, for one employee.
  router.post(`${one}/authorize`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const employee = await employeeIn(orgId, projectId, employeeId);
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!(await gmail.configured()) || !vault || !state) return sendError(res, 503, "not_configured", "Google sign-in is not set up on this server. A super admin sets it up on the admin page");
    res.json({ url: await gmail.authorizeUrl(state.make({ userId: res.locals.user.id, orgId, projectId, employeeId }), urls.callback) });
  });

  // Google sends the browser back here after the sign-in.
  router.get("/google/callback", async (req, res, next) => {
    // A Calendar or Drive sign-in carries a service in its state: google-accounts.ts answers it.
    if (state?.read(req.query.state)?.service) return next();
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?gmail=${outcome}`);
    const signed = state?.read(req.query.state);
    const { userId, orgId, projectId, employeeId } = signed ?? {};
    if (!(await gmail.configured()) || !vault || !orgId || !projectId || !employeeId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => tx.select({ role: memberships.role }).from(memberships)
      .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId!))));
    const employee = await employeeIn(orgId, projectId, employeeId);
    if (!membership || !["admin", "owner"].includes(membership.role) || !employee || employee.status === "fired") return back(undefined, "invalid");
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
    // Signing in again replaces the account but keeps the level and the search.
    const values = { email: connected.email, refreshTokenEncrypted: vault.seal(connected.refreshToken, sealedFor(employeeId)), status: "connected", checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(connections).values({ employeeId, projectId, organizationId: orgId, ...values }).onConflictDoUpdate({ target: connections.employeeId, set: values });
      await recordInOrg(tx, orgId, res.locals.user, { action: "gmail.connected", targetType: "project", targetId: projectId, details: { email: connected.email, employeeId } });
    });
    back(projectId, "connected");
  });

  // What the employee may read (a Gmail search such as "label:support newer_than:7d") and whether it may draft emails.
  router.put(one, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    const input = parse(res, updateBody, req.body);
    if (!input) return;
    if (!(await employeeIn(orgId, projectId, employeeId))) return sendError(res, 404, "not_found", "Employee not found");
    const updated = await withOrg(db, orgId, (tx) => tx.update(connections).set({ ...(input.query !== undefined ? { readQuery: input.query } : {}), ...(input.level ? { level: input.level } : {}) })
      .where(own(orgId, employeeId)).returning({ readQuery: connections.readQuery, level: connections.level }));
    if (!updated.length) return sendError(res, 409, "conflict", "Connect this employee's Gmail first");
    res.json({ employeeId, ...updated[0] });
  });

  // Asks Google whether the connection still works.
  router.post(`${one}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    if (!vault || !(await employeeIn(orgId, projectId, employeeId))) return sendError(res, 404, "not_found", "Employee not found");
    const refresh = await withOrg(db, orgId, (tx) => gmailRefreshToken(tx, vault, orgId, employeeId));
    if (!refresh) return sendError(res, 409, "conflict", "Connect this employee's Gmail first");
    const outcome = await gmail.accessToken(refresh).then(() => ({ ok: true, message: "Google accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof GmailError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "invalid_grant" };
    });
    await withOrg(db, orgId, (tx) => tx.update(connections)
      .set({ status: outcome.revoked ? "revoked" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}) }).where(own(orgId, employeeId)));
    res.json({ ok: outcome.ok, message: outcome.message });
  });

  // Forgets the account and tells Google to cancel the connection.
  router.delete(one, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
    if (!(await employeeIn(orgId, projectId, employeeId))) return sendError(res, 404, "not_found", "Employee not found");
    const refresh = vault ? await withOrg(db, orgId, (tx) => gmailRefreshToken(tx, vault, orgId, employeeId)) : undefined;
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(connections).where(own(orgId, employeeId));
      await recordInOrg(tx, orgId, res.locals.user, { action: "gmail.disconnected", targetType: "project", targetId: projectId, details: { employeeId } });
    });
    if (refresh) await gmail.revoke(refresh);
    res.status(204).end();
  });

  return router;
}
