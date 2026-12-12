import { ReportsPage } from "@/features/reports/ReportsPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ReportsPage projectId={projectId} />;
}
