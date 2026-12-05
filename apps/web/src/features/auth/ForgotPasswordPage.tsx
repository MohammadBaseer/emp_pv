"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { requestPasswordReset } from "@/lib/auth";
import { AuthCard } from "./AuthCard";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [canSend, setCanSend] = useState(true);
  useEffect(() => {
    api<{ email: boolean }>("/auth-config").then((r) => setCanSend(r.email), () => {});
  }, []);
  const submit = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    setError("");
    setBusy(true);
    const failure = await requestPasswordReset(email);
    setBusy(false);
    if (failure) return setError(failure);
    setSent(true);
  };
  return (
    <AuthCard title="Reset your password">
      {!canSend ? (
        <p style={{ margin: 0 }}>This server cannot send email yet, so passwords cannot be reset here. Contact the people who run Uswah.</p>
      ) : sent ? (
        <p style={{ margin: 0 }} role="status">If {email} has an account, a link to choose a new password is on its way. It works for one hour.</p>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
          <div className="field"><label htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy}>Send the link</button>
        </form>
      )}
    </AuthCard>
  );
}
