// A project's Facebook Page, and the Instagram professional account linked to a Page. An admin pastes a Page access token
// once (stored encrypted, never shown again) and decides which employees may read the recent posts or also draft new ones.
// A drafted post is published only after an admin or owner approves it (tools/meta.ts).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { Vault } from "./utils/vault.js";
import { sendError } from "./utils/http.js";
import { hubStore } from "./models/hub-store.model.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import { recordInOrg } from "./models/org-log.model.js";
import { ActionError, type Tx } from "./tools/types.js";

const { aiEmployees, projects } = schema;

export type MetaService = "facebook" | "instagram";
export const META_NAMES: Record<MetaService, string> = { facebook: "Facebook", instagram: "Instagram" };

/** What a stored token is bound to: it cannot be moved to another project or to the other service. */
export const sealedFor = (projectId: string, service: MetaService) => `${service}-token:${projectId}`;

/** `unsure`: the request may or may not have reached Meta, so it must not be repeated blindly. */
export class MetaError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

export interface MetaAccount {
  /** The Page's or the Instagram account's number. */
  id: string;
  name: string;
}
export interface MetaPost {
  text: string;
  at: string;
  comments: { from: string; text: string }[];
}

/** No version in the address: Meta then uses the version the app is set to, so it does not expire under us. */
const API = "https://graph.facebook.com";

export function createMeta(fetcher: typeof fetch = fetch) {
  async function call<T>(token: string, path: string, body?: Record<string, string>): Promise<T> {
    const res = await fetcher(`${API}${path}`, {
      method: body ? "POST" : "GET",
      // In a header, not the address, so the token does not end up in anyone's logs.
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
      redirect: "error",
    }).catch(() => {
      throw new MetaError("Meta could not be reached or took too long", true);
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
    if (res.status >= 500) throw new MetaError(`Meta had a problem (${res.status})`, true);
    if (data.error || !res.ok) {
      const code = data.error?.code;
      if (code === 190) throw new MetaError("Meta no longer accepts the token. Connect again", false, "invalid_auth");
      if (code === 4 || code === 17 || code === 32 || code === 613) throw new MetaError("Meta asked us to slow down. Try again later", false, "ratelimited");
      throw new MetaError(`Meta refused the request: ${(data.error?.message ?? `status ${res.status}`).slice(0, 200)}`);
    }
    return data;
  }
  const oneLine = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return {
    /** The account a token belongs to. For Instagram, the professional account linked to the token's Page. */
    async identify(token: string, service: MetaService): Promise<MetaAccount> {
      // Only a Page has a category, so a personal token is refused here by Meta itself.
      const page = await call<{ id: string; name: string; category?: string }>(token, "/me?fields=id,name,category");
      if (!page.category) throw new MetaError("That is not a Page access token. Make one for your Page");
      if (service === "facebook") return { id: page.id, name: page.name };
      const linked = await call<{ instagram_business_account?: { id: string; username?: string } }>(token, "/me?fields=instagram_business_account{id,username}");
      const account = linked.instagram_business_account;
      if (!account) throw new MetaError("No Instagram professional account is linked to that Page. Link one in the Page's settings first");
      return { id: account.id, name: `@${account.username ?? account.id}` };
    },
    /** The latest posts, newest first. Facebook posts come with a few of their comments. */
    async posts(token: string, service: MetaService, accountId: string): Promise<MetaPost[]> {
      if (service === "facebook") {
        const found = await call<{ data?: { message?: string; created_time?: string; comments?: { data?: { message?: string; from?: { name?: string } }[] } }[] }>(
          token, `/${encodeURIComponent(accountId)}/posts?fields=message,created_time,comments.limit(5){message,from}&limit=10`);
        return (found.data ?? []).map((p) => ({
          text: oneLine(p.message), at: (p.created_time ?? "").slice(0, 10),
          comments: (p.comments?.data ?? []).map((c) => ({ from: oneLine(c.from?.name) || "someone", text: oneLine(c.message) })),
        }));
      }
      const found = await call<{ data?: { caption?: string; timestamp?: string; like_count?: number; comments_count?: number }[] }>(
        token, `/${encodeURIComponent(accountId)}/media?fields=caption,timestamp,like_count,comments_count&limit=10`);
      return (found.data ?? []).map((p) => ({ text: `${oneLine(p.caption)} (${p.like_count ?? 0} likes, ${p.comments_count ?? 0} comments)`, at: (p.timestamp ?? "").slice(0, 10), comments: [] }));
    },
    /** Publishes a text post on the Page and returns a link to it. */
    async publishToPage(token: string, pageId: string, message: string) {
      const made = await call<{ id?: string }>(token, `/${encodeURIComponent(pageId)}/feed`, { message });
      if (!made.id) throw new MetaError("Meta did not say that the post was published", true);
      return `https://www.facebook.com/${encodeURIComponent(made.id)}`;
    },
    /** Publishes a photo with a caption on Instagram. Meta fetches the picture from its address. */
    async publishPhoto(token: string, accountId: string, imageUrl: string, caption: string) {
      // First the picture is prepared. Nothing is visible yet, so a failure here can safely be tried again.
      const prepared = await call<{ id?: string }>(token, `/${encodeURIComponent(accountId)}/media`, { image_url: imageUrl, caption })
        .catch((error: unknown) => {
          throw error instanceof MetaError ? new MetaError(error.message, false, error.code) : error;
        });
      if (!prepared.id) throw new MetaError("Instagram could not use that picture");
      const published = await call<{ id?: string }>(token, `/${encodeURIComponent(accountId)}/media_publish`, { creation_id: prepared.id });
      if (!published.id) throw new MetaError("Instagram did not say that the post was published", true);
      // The post is up; failing to get its link must not look like a failure to publish.
      const link = await call<{ permalink?: string }>(token, `/${encodeURIComponent(published.id)}?fields=permalink`).then((r) => r.permalink, () => undefined);
      return link ?? "https://www.instagram.com/";
    },
  };
}
export type Meta = ReturnType<typeof createMeta>;

type Config = { accountId: string };
const stores = { facebook: hubStore<Config>("facebook"), instagram: hubStore<Config>("instagram") };

/** The account this employee may use, and what they may do. */
export async function employeeMeta(tx: Tx, orgId: string, employeeId: string, service: MetaService) {
  const found = await stores[service].employee(tx, orgId, employeeId);
  if (!found || found.connection.status !== "connected" || !found.connection.config.accountId) return undefined;
  return { level: found.level, projectId: found.projectId, accountId: found.connection.config.accountId, name: found.connection.accountLabel };
}

/** The token of a project, opened only when it is needed. */
export async function metaToken(tx: Tx, vault: Vault, orgId: string, projectId: string, service: MetaService) {
  const row = await stores[service].connection(tx, orgId, projectId);
  if (!row) return undefined;
  try {
    return vault.open(row.credentialEncrypted, sealedFor(projectId, service));
  } catch {
    return undefined;
  }
}

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^EAA[A-Za-z0-9]{20,1000}$/, "Paste the Page access token. It starts with EAA") });
const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function metaRoutes(db: Db, vault: Vault | undefined, meta: Meta) {
  const router = Router();
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;

  for (const service of ["facebook", "instagram"] as const) {
    const store = stores[service];
    const name = META_NAMES[service];
    const path = `/orgs/:orgId/projects/:projectId/${service}`;

    // Everyone in the project sees what is connected, never the token.
    router.get(path, requireRole(db, "viewer"), async (req, res) => {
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
    });

    // Connects, or replaces the token of an existing connection.
    router.put(`${path}/token`, requireRole(db, "admin"), async (req, res) => {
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
    });

    // Asks Meta whether the token still works.
    router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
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
    });

    // Forgets the token and every employee's access.
    router.delete(path, requireRole(db, "admin"), async (req, res) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      await withOrg(db, orgId, async (tx) => {
        await store.remove(tx, orgId, projectId);
        await recordInOrg(tx, orgId, res.locals.user, { action: `${service}.disconnected`, targetType: "project", targetId: projectId });
      });
      res.status(204).end();
    });
  }

  return router;
}
