import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { SessionGuard } from "@/components/shell/SessionGuard";

export default async function ProjectLayout({ children, params }: { children: ReactNode; params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <SessionGuard>
      <AppShell projectId={projectId}>{children}</AppShell>
    </SessionGuard>
  );
}
