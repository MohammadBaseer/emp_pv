import Link from "next/link";
import type { ReactNode } from "react";
import { LuSparkles } from "react-icons/lu";
import { routes } from "@/lib/routes";

/** The card around the password pages, with the way back to sign-in. */
export function AuthCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        <div className="row" style={{ marginBottom: 22 }}>
          <span className="brand-logo"><LuSparkles size={20} /></span>
          <span className="brand-name">Uswah</span>
        </div>
        <h1 style={{ margin: "0 0 14px", fontSize: 26, color: "var(--text-strong)" }}>{title}</h1>
        <div className="stack">
          {children}
          <p className="small" style={{ margin: 0, textAlign: "center" }}><Link className="link-btn" href={routes.login()}>Back to sign in</Link></p>
        </div>
      </div>
    </div>
  );
}
