"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

interface Server { signupMode: string; dailyRunLimit: number; model: string | null; email: boolean; github: boolean; listedAdmins: number }

/** How the server is set up. Changing these means changing the server's environment and restarting. */
export function Settings() {
  const [server, setServer] = useState<Server>();
  const [error, setError] = useState("");
  useEffect(() => { api<Server>("/admin/settings").then(setServer, (e: Error) => setError(e.message)); }, []);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!server) return <p className="muted small">Loading…</p>;
  const rows = [
    ["Sign-up", server.signupMode === "open" ? "Open to anyone" : "By invitation only", "SIGNUP_MODE"],
    ["Daily AI runs per organization", String(server.dailyRunLimit), "DAILY_RUN_LIMIT"],
    ["AI model", server.model ?? "Not set up", "GEMINI_API_KEY, GEMINI_MODEL"],
    ["Invitation email", server.email ? "Set up" : "Not set up: share links yourself", "EMAIL_USER, EMAIL_PASS"],
    ["GitHub", server.github ? "Set up" : "Not set up", "A project's Tools page"],
    ["Super admins from the server", String(server.listedAdmins), "PLATFORM_ADMIN_EMAILS"],
  ];
  return (
    <section className="card" aria-label="Server settings">
      {rows.map(([label, value, source]) => (
        <div key={label} className="list-row" data-testid="setting-row">
          <span style={{ flex: 1 }}><strong>{label}</strong><div className="small faint">{source}</div></span>
          <span>{value}</span>
        </div>
      ))}
    </section>
  );
}
