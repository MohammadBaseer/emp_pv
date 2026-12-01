import { KanbanPage } from "@/features/kanban/KanbanPage";

export default async function Page({ params, searchParams }: { params: Promise<{ projectId: string }>; searchParams: Promise<{ task?: string }> }) {
  const [{ projectId }, { task }] = await Promise.all([params, searchParams]);
  return <KanbanPage projectId={projectId} initialTaskId={task} />;
}
