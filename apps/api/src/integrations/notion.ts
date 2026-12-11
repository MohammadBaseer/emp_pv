// The Notion client: calls Notion with a project's token. It stores nothing.
import { postForm, type OAuthApp } from "../config/oauth.js";
import { ActionError } from "../tools/types.js";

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

export const REASONS: Record<string, string> = {
  unauthorized: "Notion no longer accepts the token. Connect Notion again",
  object_not_found: "Notion cannot find that page or database. Share it with the integration (… menu, Connections)",
  restricted_resource: "The integration is not allowed to use that page. Share it with the integration (… menu, Connections)",
  rate_limited: "Notion asked us to slow down. Try again in a minute",
  validation_error: "Notion did not accept what was sent",
};

export const MAX_BLOCK = 1_900;

export const MAX_BLOCKS = 50;

export type RichText = { plain_text?: string }[];

export const plain = (text: RichText | undefined) => (text ?? []).map((t) => t.plain_text ?? "").join("");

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
