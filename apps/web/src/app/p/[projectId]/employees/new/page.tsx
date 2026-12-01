import { HireWizard } from "@/features/employees/HireWizard";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <HireWizard projectId={projectId} />;
}
