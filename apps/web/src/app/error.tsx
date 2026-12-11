"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/report-error";

/** Shown instead of a page that crashed. */
export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => reportError(error), [error]);
  return (
    <main style={{ padding: 40, maxWidth: 520, margin: "0 auto" }}>
      <h1>Something went wrong</h1>
      <p className="muted">This page could not be shown. Your saved work is not affected.</p>
      <button className="btn btn-primary" onClick={reset}>Try again</button>
    </main>
  );
}
