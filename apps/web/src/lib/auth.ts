// Calls the API through the /api rewrite in next.config.ts, so the session cookie is same-origin.
const post = (path: string, body: unknown) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Returns an error message, or null on success. */
export async function signIn(email: string, password: string): Promise<string | null> {
  try {
    const res = await post("/api/auth/sign-in/email", { email, password });
    if (res.ok) return null;
    if (res.status === 401) return "Wrong email or password.";
    // A new confirmation link was sent by the server when it refused.
    if (res.status === 403 && ((await res.clone().json().catch(() => null)) as { code?: string } | null)?.code === "EMAIL_NOT_VERIFIED") {
      return "Please confirm your email address first. We have just sent you a new link: open it, and you are signed in.";
    }
    if (res.status === 403 && ((await res.json().catch(() => null)) as { code?: string } | null)?.code === "ACCOUNT_DISABLED") {
      return "This account is disabled. Contact the people who run Uswah.";
    }
    if (res.status === 429) return "Too many attempts. Wait a moment and try again.";
    return "Sign-in is unavailable. Check that the API is running.";
  } catch {
    return "Sign-in is unavailable. Check that the API is running.";
  }
}

/** Sends the browser to Google, which returns it to the web app. Returns an error message when it cannot start. */
export async function signInWithGoogle(next?: string): Promise<string | null> {
  try {
    const origin = window.location.origin;
    const res = await post("/api/auth/sign-in/social", {
      provider: "google", callbackURL: `${origin}${next ?? "/start"}`, errorCallbackURL: `${origin}/login?google=error`, disableRedirect: true,
    });
    const body = (await res.json().catch(() => null)) as { url?: string } | null;
    if (!res.ok || !body?.url) return "Sign in with Google is not available right now.";
    window.location.assign(body.url);
    return null;
  } catch {
    return "Sign in with Google is unavailable. Check that the API is running.";
  }
}

/** Returns an error message, or null on success. The answer is the same whether or not the address has an account. */
export async function requestPasswordReset(email: string): Promise<string | null> {
  try {
    const res = await post("/api/auth/request-password-reset", { email });
    if (res.ok) return null;
    return res.status === 429 ? "Too many attempts. Wait a moment and try again." : "The email could not be requested. Try again later.";
  } catch {
    return "The email could not be requested. Check that the API is running.";
  }
}

export async function resetPassword(token: string, newPassword: string): Promise<string | null> {
  try {
    const res = await post("/api/auth/reset-password", { token, newPassword });
    if (res.ok) return null;
    if (res.status === 429) return "Too many attempts. Wait a moment and try again.";
    return res.status === 400 ? "This link has expired or was already used. Ask for a new one." : "The password could not be changed. Try again later.";
  } catch {
    return "The password could not be changed. Check that the API is running.";
  }
}

export async function sendConfirmation(email: string): Promise<boolean> {
  try {
    return (await post("/api/auth/send-verification-email", { email })).ok;
  } catch {
    return false;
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
