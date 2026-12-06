// A project's Notion: an admin pastes an internal integration token once (it is stored encrypted and never shown
// again), picks the pages and databases employees may use, and decides which employees may read them or also
// draft new pages. A drafted page is created only after an admin or owner approves it (tools/notion.ts).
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

const { aiEmployees, notionAccess: access, notionItems: items, notionConnections: connections, projects } = schema;

/** What a stored token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `notion-token:${projectId}`;

/** `unsure`: the request may or may not have reached Notion, so it must not be repeated blindly. */
export class NotionError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

export interface NotionItem {
  id: string;
  kind: "page" | "database";
  title: string;
}

const REASONS: Record<string, string> = {
  unauthorized: "Notion no longer accepts the token. Connect Notion again",
  object_not_found: "Notion cannot find that page or database. Share it with the integration (… menu, Connections)",
  restricted_resource: "The integration is not allowed to use that page. Share it with the integration (… menu, Connections)",
  rate_limited: "Notion asked us to slow down. Try again in a minute",
  validation_error: "Notion did not accept what was sent",
};

const MAX_BLOCK = 1_900;
const MAX_BLOCKS = 50;

type RichText = { plain_text?: string }[];
const plain = (text: RichText | undefined) => (text ?? []).map((t) => t.plain_text ?? "").join("");

export function createNotion(fetcher: typeof fetch = fetch, getApp?: () => Promise<OAuthApp | undefined>) {
  async function call<T>(token: string, path: string, method: "GET" | "POST", body?: unknown): Promise<T> {
    const res = await fetcher(`https://api.notion.com/v1/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "notion-version": "2022-06-28", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new NotionError("Notion could not be reached or took too long", true);
    });
    if (res.status >= 500) throw new NotionError(`Notion had a problem (${res.status})`, true);
    const data = (await res.json().catch(() => ({}))) as { code?: string; message?: string } & Record<string, unknown>;
    if (!res.ok) {
      const code = res.status === 401 ? "unauthorized" : typeof data.code === "string" ? data.code : "unknown";
      throw new NotionError(REASONS[code] ?? `Notion refused the request (${code})`, false, code);
    }
    return data as unknown as T;
  }
  const titleOf = (properties: Record<string, { type: string; title?: RichText }> | undefined) =>
    plain(Object.values(properties ?? {}).find((p) => p.type === "title")?.title) || "Untitled";
  return {
    /** Whether the server has a public integration of its own, so that admins can sign in instead of pasting a token. */
    oauth: {
      service: "notion" as const,
      configured: async () => !!(await getApp?.()),
      authorizeUrl: async (state: string, redirectUri: string) => {
        const app = (await getApp?.())!;
        return `https://api.notion.com/v1/oauth/authorize?${new URLSearchParams({ client_id: app!.clientId, response_type: "code", owner: "user", redirect_uri: redirectUri, state })}`;
      },
      /** Trades the code for an access token; the person chose the pages to share in Notion's window. */
      async exchange(code: string, redirectUri: string) {
        const app = (await getApp?.())!;
        const basic = Buffer.from(`${app!.clientId}:${app!.clientSecret}`).toString("base64");
        const { data } = await postForm(fetcher, "https://api.notion.com/v1/oauth/token", { grant_type: "authorization_code", code, redirect_uri: redirectUri }, { authorization: `Basic ${basic}`, "notion-version": "2022-06-28" })
          .catch(() => { throw new NotionError("Notion could not be reached or took too long", true); });
        if (typeof data.access_token !== "string") throw new NotionError(`Notion did not complete the sign-in (${String(data.error ?? "unknown")})`);
        return data.access_token;
      },
    },
    /** Which workspace and integration a token belongs to. */
    async identify(token: string) {
      const me = await call<{ name?: string; bot?: { workspace_name?: string } }>(token, "users/me", "GET");
      return { workspaceName: me.bot?.workspace_name ?? "Notion", botName: me.name ?? "Integration" };
    },
    /** Pages and databases shared with the integration, at most 100. */
    async search(token: string): Promise<NotionItem[]> {
      const found = await call<{ results: { object: string; id: string; title?: RichText; properties?: Record<string, { type: string; title?: RichText }> }[] }>(
        token, "search", "POST", { page_size: 100, sort: { direction: "descending", timestamp: "last_edited_time" } });
      return found.results.filter((r) => r.object === "page" || r.object === "database")
        .map((r) => ({ id: r.id, kind: r.object as "page" | "database", title: r.object === "database" ? plain(r.title) || "Untitled" : titleOf(r.properties) }));
    },
    /** The text of a page (headings, paragraphs, lists, to-dos), cut at `limit` characters. */
    async readPage(token: string, id: string, limit: number): Promise<string> {
      const found = await call<{ results: Record<string, unknown>[] }>(token, `blocks/${id}/children?page_size=100`, "GET");
      const lines: string[] = [];
      for (const block of found.results) {
        const type = String(block.type);
        const content = block[type] as { rich_text?: RichText; checked?: boolean } | undefined;
        const text = plain(content?.rich_text);
        if (!text) continue;
        lines.push(type.startsWith("heading") ? `# ${text}` : type.includes("list_item") ? `- ${text}` : type === "to_do" ? `[${content?.checked ? "x" : " "}] ${text}` : text);
      }
      return lines.join("\n").slice(0, limit);
    },
    /** The titles of the most recently edited rows of a database. */
    async readDatabase(token: string, id: string, limit: number): Promise<string[]> {
      const found = await call<{ results: { properties?: Record<string, { type: string; title?: RichText }> }[] }>(
        token, `databases/${id}/query`, "POST", { page_size: limit, sorts: [{ timestamp: "last_edited_time", direction: "descending" }] });
      return found.results.map((r) => titleOf(r.properties));
    },
    /** Creates a page under a page, or a row in a database, and returns a link to it. */
    async createPage(token: string, parent: { id: string; kind: "page" | "database" }, title: string, text: string) {
      let titleName = "title";
      if (parent.kind === "database") {
        const db = await call<{ properties: Record<string, { type: string }> }>(token, `databases/${parent.id}`, "GET");
        titleName = Object.entries(db.properties).find(([, p]) => p.type === "title")?.[0] ?? "Name";
      }
      const paragraphs = text.split(/\n{2,}|\n/).map((p) => p.trim()).filter(Boolean).slice(0, MAX_BLOCKS);
      const made = await call<{ url: string }>(token, "pages", "POST", {
        parent: parent.kind === "database" ? { database_id: parent.id } : { page_id: parent.id },
        properties: { [titleName]: { title: [{ text: { content: title } }] } },
        children: paragraphs.map((p) => ({ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: p.slice(0, MAX_BLOCK) } }] } })),
      });
      return made.url;
    },
  };
}
export type Notion = ReturnType<typeof createNotion>;

/** The workspace and items this employee may use, and what they may do. */
export async function employeeNotion(tx: Tx, orgId: string, employeeId: string) {
  const [row] = await tx.select({ level: access.level, projectId: access.projectId, status: connections.status, workspace: connections.workspaceName })
    .from(access)
    .innerJoin(connections, eq(connections.projectId, access.projectId))
    .where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId)));
  if (!row || row.status !== "connected") return undefined;
  const allowed = await tx.select({ id: items.itemId, kind: items.kind, title: items.title }).from(items)
    .where(and(eq(items.projectId, row.projectId), eq(items.organizationId, orgId)));
  return allowed.length ? { level: row.level, projectId: row.projectId, workspace: row.workspace, items: allowed } : undefined;
}

/** The token of a project, opened only when it is needed. */
export async function notionToken(tx: Tx, vault: Vault, orgId: string, projectId: string) {
  const [row] = await tx.select({ sealed: connections.tokenEncrypted }).from(connections)
    .where(and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(projectId));
  } catch {
    return undefined;
  }
}

const tokenBody = z.strictObject({ token: z.string().trim().regex(/^(ntn_|secret_)[A-Za-z0-9]{20,100}$/, "Paste the internal integration token. It starts with ntn_ or secret_") });
const itemBody = z.strictObject({ items: z.array(z.uuid()).max(50) });
const employeeBody = z.strictObject({ level: z.enum(["none", "read", "write"]) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function notionRoutes(db: Db, vault: Vault | undefined, notion: Notion, state: ReturnType<typeof createState> | undefined, webOrigin: string) {
  const router = Router();
  const path = "/orgs/:orgId/projects/:projectId/notion";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  const own = (orgId: string, projectId: string) => and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId));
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
    const values = { ...who, tokenEncrypted: vault!.seal(token, sealedFor(projectId)), status: "connected", checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(connections).values({ projectId, organizationId: orgId, ...values })
        .onConflictDoUpdate({ target: connections.projectId, set: values });
      await recordInOrg(tx, orgId, user, { action: "notion.connected", targetType: "project", targetId: projectId, details: { workspace: who.workspaceName } });
    });
    return who;
  };
  oauthRoutes(router, db, notion.oauth, { vault, state, urls: { web: webOrigin, api: webOrigin }, connect: async (orgId, projectId, user, token) => void (await connectWith(orgId, projectId, user, token)) });

  // Everyone in the project sees what is connected, never the token.
  router.get(path, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => {
      const [row] = await tx.select({ workspaceName: connections.workspaceName, botName: connections.botName, status: connections.status, checkedAt: connections.checkedAt, createdAt: connections.createdAt }).from(connections).where(own(orgId, projectId));
      const selected = await tx.select({ id: items.itemId, kind: items.kind, title: items.title }).from(items)
        .where(and(eq(items.projectId, projectId), eq(items.organizationId, orgId)));
      const allowed = await tx.select({ employeeId: access.employeeId, level: access.level }).from(access)
        .where(and(eq(access.projectId, projectId), eq(access.organizationId, orgId)));
      return { connected: !!row, workspaceName: row?.workspaceName ?? null, botName: row?.botName ?? null, status: row?.status ?? null, checkedAt: row?.checkedAt ?? null, connectedAt: row?.createdAt ?? null, items: selected, access: allowed };
    });
    res.json({ ...found, available: !!vault, signIn: !!vault && !!state && await notion.oauth.configured() });
  });

  // Connects, or replaces the token of an existing connection (the chosen items stay).
  router.put(`${path}/token`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, tokenBody, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const who = await asked(res, connectWith(orgId, projectId, res.locals.user, input.token));
    if (!who) return;
    res.json({ connected: true, workspaceName: who.workspaceName });
  });

  // The pages and databases shared with the integration, to choose from. Admins only, because it reaches out to Notion.
  router.get(`${path}/available-items`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => notionToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Notion first");
    const found = await asked(res, notion.search(token));
    if (found) res.json({ data: found });
  });

  // The chosen items are checked against what Notion lists now, so an id cannot be made up.
  router.put(`${path}/items`, requireRole(db, "admin"), async (req, res) => {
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
    const rows = chosen.map((i) => ({ projectId, organizationId: orgId, itemId: i!.id, kind: i!.kind, title: i!.title }));
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(items).where(and(eq(items.projectId, projectId), eq(items.organizationId, orgId)));
      if (rows.length) await tx.insert(items).values(rows);
    });
    res.json({ items: rows.map((r) => ({ id: r.itemId, kind: r.kind, title: r.title })) });
  });

  // Asks Notion whether the token still works.
  router.post(`${path}/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!vault || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const token = await withOrg(db, orgId, (tx) => notionToken(tx, vault, orgId, projectId));
    if (!token) return sendError(res, 409, "conflict", "Connect Notion first");
    const outcome = await notion.identify(token).then(() => ({ ok: true, message: "Notion accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof NotionError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "unauthorized" };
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
    const [employee, row, selected] = await withOrg(db, orgId, async (tx) => {
      const [found] = isId(employeeId)
        ? await tx.select({ status: aiEmployees.status }).from(aiEmployees)
          .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId)))
        : [];
      const [connected] = await tx.select({ projectId: connections.projectId }).from(connections).where(own(orgId, projectId));
      const picked = await tx.select({ id: items.itemId }).from(items).where(and(eq(items.projectId, projectId), eq(items.organizationId, orgId)));
      return [found, connected, picked] as const;
    });
    if (!employee) return sendError(res, 404, "not_found", "Employee not found");
    const { level } = input;
    if (level === "none") {
      await withOrg(db, orgId, (tx) => tx.delete(access).where(and(eq(access.employeeId, employeeId), eq(access.organizationId, orgId))));
      return res.json({ employeeId, level });
    }
    if (!row) return sendError(res, 409, "conflict", "Connect Notion on the Tools page first");
    if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
    if (!selected.length) return sendError(res, 409, "conflict", "Choose at least one page or database on the Tools page first");
    await withOrg(db, orgId, (tx) => tx.insert(access).values({ employeeId, organizationId: orgId, projectId, level })
      .onConflictDoUpdate({ target: access.employeeId, set: { level } }));
    res.json({ employeeId, level });
  });

  // Forgets the token, the items and every employee's access.
  router.delete(path, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(connections).where(own(orgId, projectId));
      await recordInOrg(tx, orgId, res.locals.user, { action: "notion.disconnected", targetType: "project", targetId: projectId });
    });
    res.status(204).end();
  });

  return router;
}
