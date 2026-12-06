// Tells the people who can decide that an employee is waiting. One email per person and run, with a
// link to the Approvals page. What was proposed stays in the app.
import { schema, withOrg } from "@uswah/db";
import { and, eq, isNull } from "drizzle-orm";
import { expiresAt } from "./approval-timing.js";
import type { Mailer } from "./mailer.js";
import type { Db } from "./organizations.js";
import type { ToolRegistry } from "./tools/registry.js";

const { aiEmployees, approvals, memberships, projects, tasks, users } = schema;

export interface ApprovalEmail {
  send: Mailer;
  webOrigin: string;
}

/** `reminder`: sent again because nobody decided yet; `expireAfterMs` is 0 when requests never expire. */
export interface Reminder {
  expireAfterMs: number;
}

export async function emailApprovers(db: Db, registry: ToolRegistry, email: ApprovalEmail, orgId: string, runId: string, reminder?: Reminder) {
  const found = await withOrg(db, orgId, async (tx) => {
    const waiting = await tx.select({
      action: approvals.action, summary: approvals.summary, projectId: approvals.projectId, createdAt: approvals.createdAt,
      employee: aiEmployees.name, project: projects.name, key: projects.key, number: tasks.number, title: tasks.title,
    }).from(approvals)
      .innerJoin(aiEmployees, eq(aiEmployees.id, approvals.employeeId))
      .innerJoin(projects, eq(projects.id, approvals.projectId))
      .innerJoin(tasks, eq(tasks.id, approvals.taskId))
      .where(and(eq(approvals.organizationId, orgId), eq(approvals.runId, runId), eq(approvals.status, "pending")));
    if (!waiting.length) return null;
    const people = await tx.select({ email: users.email, role: memberships.role }).from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.organizationId, orgId), eq(memberships.approvalEmails, true), isNull(users.disabledAt)));
    return { waiting, people };
  });
  if (!found) return;
  const [first] = found.waiting;
  const results = await Promise.allSettled(found.people.flatMap((person) => {
    // Only what this person may decide, so that nobody is called to a button they cannot press.
    const theirs = found.waiting.filter((request) => registry.mayDecide(request.action, person.role));
    return theirs.length ? [email.send({
      to: person.email,
      subject: `Uswah: ${reminder ? "reminder, " : ""}${first.employee} is waiting for your approval`,
      text: [
        `${first.employee} is ${reminder ? "still " : ""}waiting for a decision in the project ${first.project}.`,
        `Task ${first.key}-${first.number}: ${first.title}`,
        theirs.map((request) => `- ${request.summary}`).join("\n"),
        reminder?.expireAfterMs ? `If nobody decides, the request expires on ${expiresAt(first.createdAt, reminder)!.toISOString().slice(0, 10)} (UTC) and the employee will have to ask again.` : "",
        `Review and decide: ${email.webOrigin}/p/${first.projectId}/approvals`,
        "To stop these emails, untick the box on that page.",
      ].filter(Boolean).join("\n\n"),
    })] : [];
  }));
  const failed = results.filter((result) => result.status === "rejected");
  // No addresses in the log.
  if (failed.length) console.error(`Approval email failed for ${failed.length} of ${results.length} people`, runId);
}
