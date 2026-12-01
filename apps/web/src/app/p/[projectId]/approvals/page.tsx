import { ApprovalsPage } from "@/features/oversight/ApprovalsPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ApprovalsPage projectId={projectId} />;
}
