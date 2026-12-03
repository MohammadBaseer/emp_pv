"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { sessionStatus } from "@/lib/auth";
import { routes } from "@/lib/routes";

/** Shows its children only to signed-in visitors. The API remains the real access control for data. */
export function SessionGuard({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [status, setStatus] = useState<"checking" | "signed-in" | "unavailable">("checking");

  useEffect(() => {
    let cancelled = false;
    void sessionStatus().then((result) => {
      if (cancelled) return;
      if (result === "signed-out") router.replace(routes.login());
      else setStatus(result);
    });
    return () => { cancelled = true; };
  }, [router]);

  if (status === "signed-in") return children;
  return (
    <div className="auth-wrap">
      {status === "unavailable"
        ? <p className="error-text" role="alert">Cannot reach the API. Start it with “pnpm dev:api”, then reload.</p>
        : <p className="muted">Checking your session…</p>}
    </div>
  );
}
