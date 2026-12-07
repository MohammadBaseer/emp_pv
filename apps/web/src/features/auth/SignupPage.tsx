"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LuSparkles } from "react-icons/lu";
import { api } from "@/lib/api";
import { sessionStatus } from "@/lib/auth";
import { routes } from "@/lib/routes";

/** Public sign-up. Only usable when the API runs with SIGNUP_MODE=open; otherwise explains invitations. */
export function SignupPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"loading" | "open" | "invite_only" | "unavailable">("loading");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    api<{ signupMode: "open" | "invite_only" }>("/auth-config").then((r) => setMode(r.signupMode), () => setMode("unavailable"));
  }, []);

  const submit = async () => {
    if (!name.trim()) return setError("Enter your name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 12) return setError("Use at least 12 characters for your password.");
    setBusy(true);
    setError("");
    let status = 0;
    try {
      status = (await fetch("/api/auth/sign-up/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
      })).status;
    } catch {
      // network error: status stays 0
    }
    if (status !== 200) {
      setBusy(false);
      return setError(status === 422 ? "An account with this email already exists. Sign in instead." : status === 403 ? "Sign-up is by invitation only." : "Could not create your account. Try again.");
    }
    // When the server needs a confirmed address, signing up does not sign in: a link was sent instead.
    if ((await sessionStatus()) !== "signed-in") {
      setBusy(false);
      return setSent(true);
    }
    // Signed in now; the start page asks for the organization and first project names.
    router.push("/start");
  };

  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        <div className="row" style={{ marginBottom: 22 }}>
          <span className="brand-logo"><LuSparkles size={20} /></span>
          <span className="brand-name">Uswah</span>
        </div>
        <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>Create your account</h1>
        {mode === "loading" && <p className="muted">Loading…</p>}
        {mode === "unavailable" && <p className="error-text" role="alert">Cannot reach the server. Try again later.</p>}
        {mode === "invite_only" && (
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>Uswah is invitation-only right now. Ask your organization&apos;s admin to invite you, or contact us for access.</p>
            <Link className="btn btn-secondary" href={routes.login()}>I already have an account</Link>
          </div>
        )}
        {mode === "open" && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
            <div className="field"><label htmlFor="su-name">Your name</label><input id="su-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label htmlFor="su-email">Work email</label><input id="su-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="field"><label htmlFor="su-password">Password</label><input id="su-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><span className="small faint">At least 12 characters.</span></div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            {sent && <p role="status" style={{ margin: 0 }}>We sent a link to {email.trim()}. Open it to confirm your address, then sign in.</p>}
            <button className="btn btn-primary" type="submit" disabled={busy}>Create account</button>
            <p className="small muted" style={{ margin: 0, textAlign: "center" }}>Already have an account? <Link className="link-btn" href={routes.login()}>Sign in</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}
