// Calls the API through the /api rewrite in next.config.ts, so the session cookie is same-origin.
const post = (path: string, body: unknown) =>
  fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Returns an error message, "code" when the person must now give a two-factor code, or null on success. */
export async function signIn(email: string, password: string): Promise<string | null> {
  try {
    const res = await post("/api/auth/sign-in/email", { email, password });
    if (res.ok) return ((await res.json().catch(() => null)) as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect ? "code" : null;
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

/** The second step of signing in: a code from the authenticator app, or a backup code. Returns an error message, or null. */
export async function verifySecondStep(code: string, backup: boolean): Promise<string | null> {
  try {
    const res = await post(backup ? "/api/auth/two-factor/verify-backup-code" : "/api/auth/two-factor/verify-totp", { code: code.replace(/\s/g, "") });
    if (res.ok) return null;
    if (res.status === 429) return "Too many attempts. Wait a moment and try again.";
    return res.status === 401 || res.status === 400 ? "That code is not right, or it has expired. Try the newest code." : "The code could not be checked. Try again.";
  } catch {
    return "The code could not be checked. Check that the API is running.";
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

// Two-factor settings for the signed-in person. Each returns what the server said, or an error message to show.
type Outcome<T> = { ok: true; data: T } | { ok: false; message: string };
async function secondStep<T>(path: string, body: unknown, wrong: string): Promise<Outcome<T>> {
  try {
    const res = await post(`/api/auth/two-factor/${path}`, body);
    if (res.ok) return { ok: true, data: (await res.json().catch(() => ({}))) as T };
    if (res.status === 429) return { ok: false, message: "Too many attempts. Wait a moment and try again." };
    return { ok: false, message: res.status === 400 || res.status === 401 ? wrong : "That did not work. Try again later." };
  } catch {
    return { ok: false, message: "That did not work. Check that the API is running." };
  }
}
export const startTwoFactor = (password: string) => secondStep<{ totpURI: string; backupCodes: string[] }>("enable", { password }, "The password is not right.");
export const confirmTwoFactor = (code: string) => secondStep<unknown>("verify-totp", { code: code.replace(/\s/g, "") }, "That code is not right. Wait for the next code in your app and try again.");
export const stopTwoFactor = (password: string) => secondStep<unknown>("disable", { password }, "The password is not right.");
export const newBackupCodes = (password: string) => secondStep<{ backupCodes: string[] }>("generate-backup-codes", { password }, "The password is not right.");
