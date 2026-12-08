export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code = "error") {
    super(message);
  }
}

/** JSON request to the API through the /api rewrite. Throws an ApiError with the API's message. */
export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method,
    cache: "no-store",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
  if (!res.ok) throw new ApiError(data?.error?.message ?? `Request failed (${res.status})`, res.status, data?.error?.code);
  // A non-JSON success (e.g. an HTML page from a misrouted proxy) is not a usable answer; 204 has no body.
  if (data === null && res.status !== 204) throw new ApiError("Unexpected response from the server", res.status, "bad_response");
  return data as T;
}

/**
 * A request whose answer arrives as server-sent events: `delta` events while it is written, then one `done` event with the
 * result (or `error`). Refusals before it starts are ordinary JSON errors, thrown as an ApiError like `api` does.
 */
export async function apiStream<T>(path: string, body: unknown, onDelta: (text: string) => void): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    method: "POST", cache: "no-store", headers: { "content-type": "application/json", accept: "text/event-stream" }, body: JSON.stringify(body),
  });
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => null)) as { error?: { message?: string; code?: string } } | null;
    throw new ApiError(data?.error?.message ?? `Request failed (${res.status})`, res.status, data?.error?.code);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: { value: T } | undefined;
  const take = (block: string) => {
    const lines = block.split("\n");
    const event = lines.find((l) => l.startsWith("event:"))?.slice(6).trim();
    const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (!event || !data) return;
    const parsed = JSON.parse(data) as { text?: string; message?: string } & T;
    if (event === "delta" && parsed.text) onDelta(parsed.text);
    else if (event === "error") throw new ApiError(parsed.message ?? "The answer could not be written", 502, "llm_failed");
    else if (event === "done") result = { value: parsed };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    for (let end = buffer.indexOf("\n\n"); end !== -1; end = buffer.indexOf("\n\n")) {
      take(buffer.slice(0, end));
      buffer = buffer.slice(end + 2);
    }
  }
  if (buffer.trim()) take(buffer);
  if (!result) throw new ApiError("The answer was cut off. Try again.", 502, "bad_response");
  return result.value;
}

export type OrgRole = "owner" | "admin" | "member" | "viewer";

export type PlatformRole = "super_admin" | "admin";
export interface Me {
  id: string;
  email: string;
  name: string;
  twoFactorEnabled?: boolean;
  isPlatformAdmin: boolean;
  platformRole?: PlatformRole | null;
  organizations: { id: string; name: string; slug: string; role: OrgRole; status: "active" | "suspended" | "archived" }[];
}

export const ROLE_RANK: Record<OrgRole, number> = { viewer: 0, member: 1, admin: 2, owner: 3 };

/** URL-safe organization slug from a name, e.g. "Acme GmbH" → "acme-gmbh". */
export function slugify(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
}

/** Only same-site paths are allowed as a post-login destination. */
export function safeNext(next: string | undefined): string | undefined {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : undefined;
}
