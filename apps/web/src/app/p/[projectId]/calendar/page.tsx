import { CalendarPage } from "@/features/calendar/CalendarPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <CalendarPage projectId={projectId} />;
}
