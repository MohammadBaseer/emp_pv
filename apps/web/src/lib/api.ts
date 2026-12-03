// Small client for the Express API, reached through the /api rewrite in next.config.ts.

export interface ApiError {
  status: number;
  code: string;
  message: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiError };

const UNAVAILABLE: ApiError = { status: 0, code: "unavailable", message: "Cannot reach the server. Check that the API is running." };

export async function api<T>(method: "GET" | "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(path, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 204) return { ok: true, data: undefined as T };
    const json = await res.json().catch(() => null);
    // A non-JSON success (e.g. an HTML page from a misrouted proxy) is not a usable answer.
    if (res.ok) return json === null ? { ok: false, error: UNAVAILABLE } : { ok: true, data: json as T };
    const e = (json as { error?: { code?: string; message?: string } } | null)?.error;
    return { ok: false, error: { status: res.status, code: e?.code ?? "error", message: e?.message ?? "Something went wrong" } };
  } catch {
    return { ok: false, error: UNAVAILABLE };
  }
}

export type OrgRole = "owner" | "admin" | "member" | "viewer";

export interface Me {
  id: string;
  email: string;
  name: string;
  isPlatformAdmin: boolean;
  organizations: { id: string; name: string; slug: string; role: OrgRole }[];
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
