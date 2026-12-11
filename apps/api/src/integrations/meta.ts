// The Meta client: calls Facebook and Instagram with a Page token. It stores nothing.
import { ActionError } from "../tools/types.js";

export type MetaService = "facebook" | "instagram";

export const META_NAMES: Record<MetaService, string> = { facebook: "Facebook", instagram: "Instagram" };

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
export const API = "https://graph.facebook.com";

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
