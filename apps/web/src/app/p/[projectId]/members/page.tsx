import { MembersPage } from "@/features/members/MembersPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <MembersPage projectId={projectId} />;
}
