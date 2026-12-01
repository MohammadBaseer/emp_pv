"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LuSparkles } from "react-icons/lu";
import { routes } from "@/lib/routes";

export function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("alex@example.com");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const submit = () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError("Enter a valid email address.");
    if (password.length < 8) return setError("Passwords have at least 8 characters.");
    // Demo: any valid input signs in. The real flow posts to /api/auth/sign-in/email (Better Auth).
    router.push(routes.team("northstar"));
  };
  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        <div className="row" style={{ marginBottom: 22 }}>
          <span className="brand-logo"><LuSparkles size={20} /></span>
          <span className="brand-name">Crew</span>
        </div>
        <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>Sign in</h1>
        <p className="muted" style={{ marginTop: 0 }}>Manage your AI team.</p>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
          <div className="field"><label htmlFor="email">Email</label><input id="email" className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div className="field"><label htmlFor="password">Password</label><input id="password" className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div>
          {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" type="submit">Sign in</button>
          <p className="small faint" style={{ margin: 0, textAlign: "center" }}>Demo build: any email and an 8+ character password work.</p>
        </form>
      </div>
    </div>
  );
}
