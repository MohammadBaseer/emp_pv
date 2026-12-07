// A small client for Google's sign-in and its APIs, shared by Calendar and Drive (Gmail keeps its own, older one).
// The app's id and secret come from the admin page (oauth-apps.ts); an employee's own refresh token is the only thing
// kept, encrypted, and short-lived access tokens are made when needed.
import type { AppLookup } from "./oauth-apps.js";
import { ActionError } from "./tools/types.js";

/** `unsure`: the request may or may not have reached Google, so it must not be repeated blindly. */
export class GoogleError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

const REVOKED = "Google no longer accepts the connection. Connect it again";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export function createGoogle(getApp: AppLookup | undefined, fetcher: typeof fetch = fetch) {
  /** A JSON request. 4xx answers become a message a person can act on. */
  async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await fetcher(url, { ...init, signal: AbortSignal.timeout(20_000), redirect: "error" }).catch(() => {
      throw new GoogleError("Google could not be reached or took too long", true);
    });
    if (res.status >= 500) throw new GoogleError(`Google had a problem (${res.status})`, true);
    const data = (await res.json().catch(() => ({}))) as { error?: string | { message?: string; status?: string }; error_description?: string } & Record<string, unknown>;
    if (!res.ok) {
      const code = typeof data.error === "string" ? data.error : data.error?.status ?? "unknown";
      if (res.status === 401 || code === "invalid_grant" || code === "UNAUTHENTICATED") throw new GoogleError(REVOKED, false, "invalid_grant");
      if (res.status === 403) throw new GoogleError("Google did not allow that. Connect it again and allow every permission it asks for", false, "forbidden");
      if (res.status === 404) throw new GoogleError("Google cannot find that. Check the address or the folder", false, "not_found");
      if (res.status === 429) throw new GoogleError("Google asked us to slow down. Try again in a minute", false, "rate_limited");
      throw new GoogleError(`Google refused the request (${code})`, false, code);
    }
    return data as unknown as T;
  }
  const authed = (token: string, extra: RequestInit = {}): RequestInit => ({ ...extra, headers: { authorization: `Bearer ${token}`, ...(extra.headers ?? {}) } });
  const form = (values: Record<string, string>): RequestInit => ({
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString(),
  });

  return {
    configured: async () => !!(await getApp?.()),
    /** The address to send the admin to. `scopes` are the permissions the tool needs. */
    async authorizeUrl(state: string, redirectUri: string, scopes: string[]) {
      const app = (await getApp?.())!;
      return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
        client_id: app.clientId, redirect_uri: redirectUri, response_type: "code", scope: ["openid", "email", ...scopes].join(" "),
        access_type: "offline", prompt: "consent", state,
      })}`;
    },
    /** Trades the code for a refresh token. Every wanted permission must have been allowed. */
    async exchange(code: string, redirectUri: string, scopes: string[]) {
      const app = (await getApp?.())!;
      const got = await call<{ refresh_token?: string; access_token?: string; scope?: string }>(
        TOKEN_URL, form({ code, client_id: app.clientId, client_secret: app.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" }));
      if (!got.refresh_token || !got.access_token) throw new GoogleError("Google did not give a lasting connection. Try again");
      const granted = (got.scope ?? "").split(" ");
      if (!scopes.every((s) => granted.includes(s))) throw new GoogleError("Every permission Google asked for must be allowed. Try again and leave them all ticked", false, "scopes");
      return { refreshToken: got.refresh_token, accessToken: got.access_token };
    },
    /** A short-lived access token. Throws code "invalid_grant" when the connection was revoked. */
    async accessToken(refreshToken: string) {
      const app = (await getApp?.())!;
      const got = await call<{ access_token: string }>(TOKEN_URL, form({ refresh_token: refreshToken, client_id: app.clientId, client_secret: app.clientSecret, grant_type: "refresh_token" }));
      return got.access_token;
    },
    /** The Google address the token belongs to. */
    async email(accessToken: string) {
      const found = await call<{ email?: string }>("https://openidconnect.googleapis.com/v1/userinfo", authed(accessToken));
      if (!found.email) throw new GoogleError("Google did not say which account this is. Try again");
      return found.email;
    },
    /** Tells Google to forget the connection. Best effort: the token is forgotten here either way. */
    async revoke(refreshToken: string) {
      await fetcher(`https://oauth2.googleapis.com/revoke?${new URLSearchParams({ token: refreshToken })}`, { method: "POST", signal: AbortSignal.timeout(10_000), redirect: "error" }).catch(() => undefined);
    },
    call,
    authed,
    /** The text of a response that is not JSON (an exported document). At most `limit` characters are kept. */
    async text(url: string, accessToken: string, limit: number): Promise<string> {
      const res = await fetcher(url, { ...authed(accessToken), signal: AbortSignal.timeout(20_000), redirect: "error" }).catch(() => {
        throw new GoogleError("Google could not be reached or took too long", true);
      });
      if (res.status === 401) throw new GoogleError(REVOKED, false, "invalid_grant");
      if (res.status === 403) throw new GoogleError("Google did not allow reading that file", false, "forbidden");
      if (res.status === 404) throw new GoogleError("Google cannot find that file", false, "not_found");
      if (!res.ok) throw new GoogleError(`Google refused the request (${res.status})`, res.status >= 500);
      return (await res.text()).slice(0, limit);
    },
  };
}
export type Google = ReturnType<typeof createGoogle>;
