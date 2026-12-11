// The Gmail client: talks to Google with a refresh token that the hub keeps for the project (models/google-connections.model.ts).
// Short-lived access tokens are made when needed. A drafted email is sent only after an admin or owner approves it
// (tools/gmail.ts). The app with Google is entered by a super admin.
import type { AppLookup } from "../config/oauth-apps.js";
import { ActionError } from "../tools/types.js";

const SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"];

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
