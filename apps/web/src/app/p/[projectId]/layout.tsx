import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/AppShell";
import { SessionGuard } from "@/components/shell/SessionGuard";
import { WorkspaceGate } from "@/components/shell/WorkspaceGate";

export default async function ProjectLayout({ children, params }: { children: ReactNode; params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return (
    <SessionGuard>
      <WorkspaceGate projectId={projectId}>
        <AppShell projectId={projectId}>{children}</AppShell>
      </WorkspaceGate>
    </SessionGuard>
  );
}
