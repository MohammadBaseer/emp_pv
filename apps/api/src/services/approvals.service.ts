import { type Tx } from "../tools/types.js";
import { findPendingApproval, moveTaskToReview } from "../models/approvals.model.js";

/** The task goes to review once nothing is waiting. If a person moved the card meanwhile, their choice stays. */
export async function releaseTask(tx: Tx, orgId: string, taskId: string) {
  const [waiting] = await findPendingApproval(tx, orgId, taskId);
  if (!waiting) {
    await moveTaskToReview(tx, orgId, taskId);
  }
}
