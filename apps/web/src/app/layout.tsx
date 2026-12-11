import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ErrorWatcher } from "@/components/ErrorWatcher";
import "./globals.css";

export const metadata: Metadata = {
  title: "Uswah — AI employee platform",
  description: "Create, manage and talk to a team of AI employees.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <ErrorWatcher />
        {children}
      </body>
    </html>
  );
}
