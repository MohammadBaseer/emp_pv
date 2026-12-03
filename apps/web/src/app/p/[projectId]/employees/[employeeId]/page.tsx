import { EmployeeProfile } from "@/features/employees/EmployeeProfile";

export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string; employeeId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ projectId, employeeId }, { tab }] = await Promise.all([params, searchParams]);
  return <EmployeeProfile key={employeeId} projectId={projectId} employeeId={employeeId} initialTab={tab} />;
}
