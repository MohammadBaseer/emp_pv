// The Slack client: calls Slack with a project's bot token. It stores nothing.
import { postForm, type OAuthApp } from "../config/oauth.js";
import { ActionError } from "../tools/types.js";

/** `unsure`: the request may or may not have reached Slack, so it must not be repeated blindly. */
export class SlackError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

/** What Slack says when it refuses, in words a person can act on. */
export const REASONS: Record<string, string> = {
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
export const SCOPES = ["chat:write", "channels:read", "groups:read", "channels:history", "groups:history"];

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
      // Slack reads "<...>" as a hidden link or a notification to everyone, so what was approved is sent as it was shown.
      const plain = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const sent = await call<{ ts: string; channel: string }>(token, "chat.postMessage", { json: { channel, text: plain, unfurl_links: false, unfurl_media: false } });
      // The message is already posted; a missing link must not look like a failure.
      const link = await call<{ permalink?: string }>(token, "chat.getPermalink", { channel: sent.channel, message_ts: sent.ts }).catch(() => undefined);
      return link?.permalink ?? "https://slack.com/app_redirect?channel=" + encodeURIComponent(sent.channel);
    },
  };
}

export type Slack = ReturnType<typeof createSlack>;
