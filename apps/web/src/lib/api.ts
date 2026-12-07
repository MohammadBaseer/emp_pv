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
