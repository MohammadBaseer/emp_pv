// Background work: makes the tasks of recurring rules when they are due (services/recurring.service.ts).
import { withOrg, withWorker } from "@uswah/db";
import { add } from "../services/inbox.service.js";
import { type Db } from "../utils/db.js";
import { type createRunStarter } from "../services/runs.service.js";
import { selectDueRules, lockDueRule, advanceRule, findProjectArchived, findEmployeeStatus, takeTaskNumber, lastBacklogPosition, insertRecurringTask, findProjectKey } from "../models/recurring.model.js";
import { nextRun } from "../services/recurring.service.js";

/**
 * Makes the tasks of every rule that is due, and starts the employee when the rule says so. Each rule is handled in its
 * own transaction: one that fails does not hold back the others, and a rule moves to its next time even when its run could
 * not start (the task stays in the backlog and its creator is told), so that it can never fire again and again.
 * Several API processes may run this: the rule row is locked, and whoever gets it second finds it no longer due.
 */
export function createRecurringSweep(db: Db, startRun: ReturnType<typeof createRunStarter> | undefined, wake?: () => void) {
  return async function sweepRecurring(now = new Date()) {
    const due = await withWorker(db, (tx) => selectDueRules(tx, now));
    for (const { id, organizationId: orgId } of due) {
      try {
        const started = await withOrg(db, orgId, async (tx) => {
          const [current] = await lockDueRule(tx, orgId, id);
          if (!current || !current.enabled || current.nextRunAt.getTime() > now.getTime()) return false;
          // Always moves forward, even if the server was off for days: one task, not one for each missed time.
          await advanceRule(tx, orgId, id, now, nextRun(current, now));
          const [project] = await findProjectArchived(tx, orgId, current.projectId);
          if (!project || project.archivedAt) return false;
          const [employee] = current.assigneeEmployeeId
            ? await findEmployeeStatus(tx, orgId, current.assigneeEmployeeId)
            : [];
          const assignee = employee && employee.status !== "fired" ? current.assigneeEmployeeId : null;
          const [{ next }] = await takeTaskNumber(tx, orgId, current.projectId);
          const [last] = await lastBacklogPosition(tx, orgId, current.projectId);
          const [task] = await insertRecurringTask(tx, orgId, current, next - 1, assignee, (last?.sortOrder ?? 0) + 1);
          if (!current.autoRun || !assignee || !startRun) return true;
          const result = await startRun(tx, orgId, task.id, {}, null);
          if ("problem" in result) {
            if (current.createdByUserId) {
              const [key] = await findProjectKey(tx, orgId, current.projectId);
              await add(tx, orgId, [{
                userId: current.createdByUserId, kind: "recurring_not_started", title: `A recurring task was made but not started`,
                body: `${key?.key}-${task.number}: ${task.title}\n${result.problem.message}`, link: `/p/${current.projectId}/kanban?task=${task.id}`,
              }]);
            }
            return true;
          }
          return "started";
        });
        if (started === "started") wake?.();
      } catch (error) {
        console.error("Recurring task could not be made", id, error);
      }
    }
  };
}
