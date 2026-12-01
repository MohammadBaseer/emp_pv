import { JobDescriptionDetailPage } from "@/features/job-descriptions/JobDescriptionsPage";

export default async function Page({ params }: { params: Promise<{ projectId: string; jdId: string }> }) {
  const { projectId, jdId } = await params;
  return <JobDescriptionDetailPage projectId={projectId} jdId={jdId} />;
}
