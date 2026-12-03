import { FeedbackPage } from "@/features/feedback/FeedbackPage";

export default async function Page({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  return <FeedbackPage projectId={projectId} />;
}
