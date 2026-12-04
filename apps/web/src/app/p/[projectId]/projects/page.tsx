import { ProjectsPage } from "@/features/projects/ProjectsPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ProjectsPage projectId={projectId} />;
}
