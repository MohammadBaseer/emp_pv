"use client";

import Link from "next/link";
import { useState } from "react";
import { resetPassword } from "@/lib/auth";
import { AuthCard } from "./AuthCard";

export function ResetPasswordPage({ token }: { token?: string }) {
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState(token ? "" : "This link is incomplete. Ask for a new one.");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = async () => {
    if (password.length < 12) return setError("Use at least 12 characters.");
    if (password !== repeat) return setError("The two passwords are not the same.");
    setError("");
    setBusy(true);
    const failure = await resetPassword(token!, password);
    setBusy(false);
    if (failure) return setError(failure);
    setDone(true);
  };
  return (
    <AuthCard title="Choose a new password">
      {done ? (
        <p style={{ margin: 0 }} role="status">Your password is changed, and every device was signed out. Sign in with the new one.</p>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
          <div className="field"><label htmlFor="password">New password</label><input id="password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          <div className="field"><label htmlFor="repeat">Repeat the password</label><input id="repeat" className="input" type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></div>
          {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy || !token}>Change password</button>
          {error && <Link className="link-btn small" href="/forgot-password">Ask for a new link</Link>}
        </form>
      )}
    </AuthCard>
  );
}
