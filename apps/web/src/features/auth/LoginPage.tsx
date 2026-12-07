"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useEffect, useState } from "react";
import { FcGoogle } from "react-icons/fc";
import { LuSparkles } from "react-icons/lu";
import { api, safeNext } from "@/lib/api";
import { signIn, signInWithGoogle, verifySecondStep } from "@/lib/auth";
import { routes } from "@/lib/routes";

export function LoginPage({ next }: { next?: string } = {}) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [signupOpen, setSignupOpen] = useState(false);
  const [google, setGoogle] = useState(false);
  // After a right password, an account with two-factor still has to give a code.
  const [step, setStep] = useState<"password" | "code">("password");
  const [code, setCode] = useState("");
  const [backup, setBackup] = useState(false);
  useEffect(() => {
    api<{ signupMode: string; google?: boolean }>("/auth-config").then((r) => { setSignupOpen(r.signupMode === "open"); setGoogle(!!r.google); }, () => setSignupOpen(false));
    if (new URLSearchParams(window.location.search).get("twofactor") === "1") {
      setError("This account uses a second step. Sign in with your password, then give the code from your authenticator app.");
    }
    // Google sends the browser back here when it could not sign the person in.
    if (new URLSearchParams(window.location.search).get("google") === "error") {
      setError("That Google account could not sign in. It must use the same email address as your Uswah account, and the address must be confirmed. If you have no account yet, ask for an invitation.");
    }
  }, []);
  const withGoogle = async () => {
    setError("");
    setBusy(true);
    const failure = await signInWithGoogle(safeNext(next) ?? undefined);
    if (failure) {
      setBusy(false);
      setError(failure);
    }
  };
  const submit = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (!password) return setError("Enter your password.");
    setError("");
    setBusy(true);
    const failure = await signIn(email, password);
    if (failure === "code") {
      setBusy(false);
      return setStep("code");
    }
    if (failure) {
      setBusy(false);
      return setError(failure);
    }
    router.push(safeNext(next) ?? "/start");
  };
  const checkCode = async () => {
    if (!code.trim()) return setError(backup ? "Enter a backup code." : "Enter the 6-digit code.");
    setError("");
    setBusy(true);
    const failure = await verifySecondStep(code, backup);
    if (failure) {
      setBusy(false);
      return setError(failure);
    }
    router.push(safeNext(next) ?? "/start");
  };
  if (step === "code") {
    return (
      <div className="auth-wrap">
        <div className="card card-pad auth-card" style={{ padding: 36 }}>
          <div className="row" style={{ marginBottom: 22 }}>
            <span className="brand-logo"><LuSparkles size={20} /></span>
            <span className="brand-name">Uswah</span>
          </div>
          <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>Second step</h1>
          <p className="muted" style={{ marginTop: 0 }}>{backup ? "Enter one of your backup codes. Each works once." : "Open your authenticator app and enter the 6-digit code for Uswah."}</p>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void checkCode(); }} noValidate>
            <div className="field">
              <label htmlFor="code">{backup ? "Backup code" : "Code"}</label>
              <input id="code" className="input" inputMode={backup ? "text" : "numeric"} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
            </div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy}>Continue</button>
            <button className="link-btn small" type="button" onClick={() => { setBackup((v) => !v); setCode(""); setError(""); }}>{backup ? "Use the authenticator app instead" : "Use a backup code instead"}</button>
            <button className="link-btn small" type="button" onClick={() => { setStep("password"); setPassword(""); setCode(""); setError(""); }}>Back</button>
          </form>
        </div>
      </div>
    );
  }
  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        <div className="row" style={{ marginBottom: 22 }}>
          <span className="brand-logo"><LuSparkles size={20} /></span>
          <span className="brand-name">Uswah</span>
        </div>
        <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>Sign in</h1>
        <p className="muted" style={{ marginTop: 0 }}>Manage your AI team.</p>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
          <div className="field"><label htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div className="field"><label htmlFor="password">Password</label><input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <Link className="link-btn small" href="/forgot-password">Forgot your password?</Link>
          {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy}>Sign in</button>
          {google && (
            <>
              <div className="row small faint" style={{ gap: 10 }}><hr style={{ flex: 1, border: 0, borderTop: "1px solid var(--border)" }} /> or <hr style={{ flex: 1, border: 0, borderTop: "1px solid var(--border)" }} /></div>
              <button className="btn btn-secondary" type="button" disabled={busy} onClick={withGoogle}><FcGoogle size={18} aria-hidden /> Continue with Google</button>
            </>
          )}
          <p className="small muted" style={{ margin: 0, textAlign: "center" }}>
            {signupOpen ? <>New here? <Link className="link-btn" href={routes.signup()}>Create an account</Link></> : "Got an invitation? Open the link you received."}
          </p>
          <p className="small faint" style={{ margin: 0, textAlign: "center" }}>Teams are saved to the database; other features are not connected yet.</p>
        </form>
      </div>
    </div>
  );
}
