// Calls the API through the /api rewrite in next.config.ts, so the session cookie is same-origin.
const post = (path: string, body: unknown) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Returns an error message, or null on success. */
export async function signIn(email: string, password: string): Promise<string | null> {
  try {
    const res = await post("/api/auth/sign-in/email", { email, password });
    if (res.ok) return null;
    if (res.status === 401) return "Wrong email or password.";
    if (res.status === 403 && ((await res.json().catch(() => null)) as { code?: string } | null)?.code === "ACCOUNT_DISABLED") {
      return "This account is disabled. Contact the people who run Crew.";
    }
    if (res.status === 429) return "Too many attempts. Wait a moment and try again.";
    return "Sign-in is unavailable. Check that the API is running.";
  } catch {
    return "Sign-in is unavailable. Check that the API is running.";
  }
}

export async function signOut(): Promise<boolean> {
  try {
    return (await post("/api/auth/sign-out", {})).ok;
  } catch {
    return false;
  }
}

export async function sessionStatus(): Promise<"signed-in" | "signed-out" | "unavailable"> {
  try {
    const res = await fetch("/api/v1/me", { cache: "no-store" });
    if (res.status === 401) return "signed-out";
    return res.ok ? "signed-in" : "unavailable";
  } catch {
    return "unavailable";
  }
}
