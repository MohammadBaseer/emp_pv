import { JobDescriptionsPage } from "@/features/job-descriptions/JobDescriptionsPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <JobDescriptionsPage projectId={projectId} />;
}
