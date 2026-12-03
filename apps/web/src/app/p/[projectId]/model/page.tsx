import { ModelPage } from "@/features/model/ModelPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <ModelPage projectId={projectId} />;
}
