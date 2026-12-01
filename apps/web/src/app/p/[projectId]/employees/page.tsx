import { EmployeesPage } from "@/features/employees/EmployeesPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <EmployeesPage projectId={projectId} />;
}
