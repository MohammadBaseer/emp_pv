import { TeamPage } from "@/features/team/TeamPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <TeamPage projectId={projectId} />;
}
