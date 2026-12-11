"use client";

import { useEffect } from "react";
import { reportError } from "@/lib/report-error";

/** Reports errors that nothing in the page caught. Shows nothing. */
export function ErrorWatcher() {
  useEffect(() => {
    const failed = (event: ErrorEvent) => reportError(event.error ?? event.message);
    const rejected = (event: PromiseRejectionEvent) => reportError(event.reason);
    window.addEventListener("error", failed);
    window.addEventListener("unhandledrejection", rejected);
    return () => {
      window.removeEventListener("error", failed);
      window.removeEventListener("unhandledrejection", rejected);
    };
  }, []);
  return null;
}
