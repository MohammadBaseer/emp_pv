"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LuSparkles } from "react-icons/lu";
import { api, slugify } from "@/lib/api";
import { routes } from "@/lib/routes";

/** Public sign-up. Only usable when the API runs with SIGNUP_MODE=open; otherwise explains invitations. */
export function SignupPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"loading" | "open" | "invite_only" | "unavailable">("loading");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [company, setCompany] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api<{ signupMode: "open" | "invite_only" }>("GET", "/api/v1/auth-config").then((r) => setMode(r.ok ? r.data.signupMode : "unavailable"));
  }, []);

  const submit = async () => {
    if (!name.trim()) return setError("Enter your name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 12) return setError("Use at least 12 characters for your password.");
    if (!slugify(company)) return setError("Enter your company or team name.");
    setBusy(true);
    setError("");
    const account = await api("POST", "/api/auth/sign-up/email", { name: name.trim(), email: email.trim(), password });
    if (!account.ok) {
      setBusy(false);
      return setError(account.error.status === 422 ? "An account with this email already exists. Sign in instead." : "Could not create your account. Try again.");
    }
    const base = slugify(company);
    let org = await api("POST", "/api/v1/orgs", { name: company.trim(), slug: base });
    if (!org.ok && org.error.status === 409) {
      org = await api("POST", "/api/v1/orgs", { name: company.trim(), slug: `${base.slice(0, 44)}-${Math.random().toString(36).slice(2, 7)}` });
    }
    if (!org.ok) {
      setBusy(false);
      return setError("Your account was created, but the organization wasn't. Sign in and try again.");
    }
    router.push("/");
  };

  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        <div className="row" style={{ marginBottom: 22 }}>
          <span className="brand-logo"><LuSparkles size={20} /></span>
          <span className="brand-name">Crew</span>
        </div>
        <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>Create your account</h1>
        {mode === "loading" && <p className="muted">Loading…</p>}
        {mode === "unavailable" && <p className="error-text" role="alert">Cannot reach the server. Try again later.</p>}
        {mode === "invite_only" && (
          <div className="stack">
            <p className="muted" style={{ margin: 0 }}>Crew is invitation-only right now. Ask your organization&apos;s admin to invite you, or contact us for access.</p>
            <Link className="btn btn-secondary" href={routes.login()}>I already have an account</Link>
          </div>
        )}
        {mode === "open" && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
            <div className="field"><label htmlFor="su-name">Your name</label><input id="su-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="field"><label htmlFor="su-email">Work email</label><input id="su-email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="field"><label htmlFor="su-password">Password</label><input id="su-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><span className="small faint">At least 12 characters.</span></div>
            <div className="field"><label htmlFor="su-company">Company or team name</label><input id="su-company" className="input" value={company} onChange={(e) => setCompany(e.target.value)} /></div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy}>Create account</button>
            <p className="small muted" style={{ margin: 0, textAlign: "center" }}>Already have an account? <Link className="link-btn" href={routes.login()}>Sign in</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}
