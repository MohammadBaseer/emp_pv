import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { ErrorWatcher } from "@/components/ErrorWatcher";
import "./globals.css";

export const metadata: Metadata = {
  title: "Uswah — AI employee platform",
  description: "Create, manage and talk to a team of AI employees.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Every page is built per request, so that its scripts can carry that request's nonce (proxy.ts).
  await connection();
  return (
    <html lang="en">
      <body>
        <ErrorWatcher />
        {children}
      </body>
    </html>
  );
}
