// What a service gives for "sign in with a window", and the form post that trades a code for a token.

/** The id and secret of the app an admin of this server made with the service. */
export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

export interface OAuthFlow {
  /** Used in paths and in the `?<service>=` outcome the web page reads. */
  service: "slack" | "linear" | "notion";
  /** Without the app's id and secret (entered by a super admin) nothing is offered. */
  configured: () => Promise<boolean>;
  authorizeUrl: (state: string, redirectUri: string) => Promise<string>;
  /** Trades the code for the token to store. Throws the service's own error when refused. */
  exchange: (code: string, redirectUri: string) => Promise<string>;
}

/** A form post to a token address, answered with JSON. */
export async function postForm(fetcher: typeof fetch, url: string, values: Record<string, string>, headers: Record<string, string> = {}) {
  const res = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values).toString(),
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
