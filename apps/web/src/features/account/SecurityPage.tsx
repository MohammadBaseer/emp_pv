"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { LuArrowLeft } from "react-icons/lu";
import { PageHeader, toast } from "@/components/ui";
import { api, type Me } from "@/lib/api";
import { confirmTwoFactor, newBackupCodes, startTwoFactor, stopTwoFactor } from "@/lib/auth";

type Phase = "off" | "setup" | "codes" | "on";

/** Where a person turns the second sign-in step (an authenticator app) on or off. */
export function SecurityPage() {
  const [me, setMe] = useState<Me | null | "error">(null);
  const [phase, setPhase] = useState<Phase>("off");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [uri, setUri] = useState("");
  const [picture, setPicture] = useState("");
  const [codes, setCodes] = useState<string[]>([]);

  useEffect(() => {
    api<Me>("/me").then((m) => { setMe(m); setPhase(m.twoFactorEnabled ? "on" : "off"); }, () => setMe("error"));
  }, []);
  useEffect(() => {
    if (!uri) return setPicture("");
    void QRCode.toDataURL(uri, { margin: 1, width: 192 }).then(setPicture, () => setPicture(""));
  }, [uri]);

  const run = async (work: () => Promise<boolean>) => {
    setError("");
    setBusy(true);
    const done = await work();
    setBusy(false);
    return done;
  };
  const begin = () => run(async () => {
    const r = await startTwoFactor(password);
    if (!r.ok) return setError(r.message), false;
    setUri(r.data.totpURI);
    setCodes(r.data.backupCodes);
    setPassword("");
    setPhase("setup");
    return true;
  });
  const confirm = () => run(async () => {
    const r = await confirmTwoFactor(code);
    if (!r.ok) return setError(r.message), false;
    setCode("");
    setUri("");
    setPhase("codes");
    return true;
  });
  const turnOff = () => run(async () => {
    const r = await stopTwoFactor(password);
    if (!r.ok) return setError(r.message), false;
    setPassword("");
    setPhase("off");
    toast("Two-factor sign-in is off");
    return true;
  });
  const renew = () => run(async () => {
    const r = await newBackupCodes(password);
    if (!r.ok) return setError(r.message), false;
    setPassword("");
    setCodes(r.data.backupCodes);
    setPhase("codes");
    return true;
  });
  const secret = uri ? new URL(uri).searchParams.get("secret") ?? "" : "";

  if (me === null) return <div className="auth-wrap"><p className="muted">Loading…</p></div>;
  if (me === "error") return <div className="auth-wrap"><p className="error-text" role="alert">Cannot reach the API.</p></div>;
  return (
    <div className="content" style={{ margin: "0 auto", maxWidth: 720 }}>
      <Link href="/" className="btn btn-secondary" style={{ marginBottom: 24 }}><LuArrowLeft /> Back to the app</Link>
      <PageHeader crumb="Your account" title="Security" subtitle={`Signed in as ${me.email}`} />
      <div className="card card-pad stack">
        <h2 style={{ margin: 0, fontSize: 18 }}>Two-factor sign-in</h2>
        {phase === "off" && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void begin(); }}>
            <p className="muted" style={{ margin: 0 }}>Besides your password, signing in will need a 6-digit code from an authenticator app on your phone. It is off now.</p>
            <div className="field"><label htmlFor="pw">Your password</label><input id="pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <div><button className="btn btn-primary" type="submit" disabled={busy || !password}>Set up two-factor sign-in</button></div>
          </form>
        )}
        {phase === "setup" && (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
            <p style={{ margin: 0 }}>1. Open an authenticator app (such as Google Authenticator or Microsoft Authenticator) and scan this picture.</p>
            {picture && <img src={picture} alt="Setup picture for the authenticator app" width={192} height={192} />}
            <p className="small muted" style={{ margin: 0 }}>Cannot scan? Enter this key by hand: <code>{secret}</code></p>
            <div className="field"><label htmlFor="code">2. Enter the 6-digit code the app shows</label><input id="code" className="input" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} /></div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <div><button className="btn btn-primary" type="submit" disabled={busy || !code.trim()}>Turn it on</button></div>
          </form>
        )}
        {phase === "codes" && (
          <div className="stack">
            <p style={{ margin: 0 }} role="status"><strong>Two-factor sign-in is on.</strong> Save these backup codes somewhere safe. Each works once if you lose your phone. They are shown only now.</p>
            <ul aria-label="Backup codes" style={{ columnCount: 2, margin: 0, paddingLeft: 18, fontFamily: "monospace" }}>{codes.map((c) => <li key={c}>{c}</li>)}</ul>
            <div className="row">
              <button className="btn btn-secondary" type="button" onClick={() => void navigator.clipboard.writeText(codes.join("\n")).then(() => toast("Backup codes copied"), () => toast("Could not copy", "error"))}>Copy the codes</button>
              <button className="btn btn-primary" type="button" onClick={() => { setCodes([]); setPhase("on"); }}>I saved them</button>
            </div>
          </div>
        )}
        {phase === "on" && (
          <form className="stack" onSubmit={(e) => e.preventDefault()}>
            <p style={{ margin: 0 }} role="status">Two-factor sign-in is <strong>on</strong>. After your password, you give a code from your authenticator app.</p>
            <div className="field"><label htmlFor="pw">Your password, to change this</label><input id="pw" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <div className="row">
              <button className="btn btn-secondary" type="button" disabled={busy || !password} onClick={() => void renew()}>Make new backup codes</button>
              <button className="btn btn-danger" type="button" disabled={busy || !password} onClick={() => void turnOff()}>Turn it off</button>
            </div>
          </form>
        )}
        <p className="small faint" style={{ margin: 0 }}>Signing in with Google, or with the link in a confirmation email, does not skip this step: an account with two-factor must use its password and a code.</p>
      </div>
    </div>
  );
}
