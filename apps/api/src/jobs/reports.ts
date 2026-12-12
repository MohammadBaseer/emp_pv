// Background work: makes the daily report of yesterday and the weekly report of last week for every project (services/reports.service.ts).
import { withOrg, withWorker } from "@uswah/db";
import { type Db } from "../utils/db.js";
import { buildReport, hadActivity, lastCompletePeriod, REPORT_KINDS } from "../services/reports.service.js";
import { findFinalReport, findProject, hadAnything, saveReport, selectLiveProjects } from "../models/reports.model.js";

const PAGE = 200;

/**
 * Looks at every project now and then (not on every tick of the worker). A period with nothing in it gets no report, and a report
 * that exists and is final is left alone, so this may run in several API processes and any number of times.
 */
export function createReportSweep(db: Db, { everyMs = 30 * 60_000 }: { everyMs?: number } = {}) {
  let last = 0;
  return async function sweepReports(now = new Date()) {
    if (now.getTime() - last < everyMs) return;
    last = now.getTime();
    // Every project, a page at a time in the order of their ids, so that none is left out however many there are.
    for (let after: string | undefined; ;) {
      const projects = await withWorker(db, (tx) => selectLiveProjects(tx, after, PAGE));
      for (const { id, organizationId: orgId } of projects) await reportProject(id, orgId, now);
      if (projects.length < PAGE) break;
      after = projects[projects.length - 1].id;
    }
  };

  async function reportProject(id: string, orgId: string, now: Date) {
    for (const kind of REPORT_KINDS) {
      try {
        const period = lastCompletePeriod(kind, now);
        await withOrg(db, orgId, async (tx) => {
          if ((await findFinalReport(tx, orgId, id, kind, period.start)).length) return;
          const [project] = await findProject(tx, orgId, id);
          if (!project || project.archivedAt) return;
          // A project where nothing happened costs one query, not a whole report.
          if (!(await hadAnything(tx, orgId, id, period.from, period.to))) return;
          const data = await buildReport(tx, orgId, id, project.key, period, now);
          if (!hadActivity(data)) return;
          await saveReport(tx, orgId, { projectId: id, kind, periodStart: period.start, periodEnd: period.end, final: true, data: data as unknown as Record<string, unknown>, userId: null });
        });
      } catch (error) {
        console.error("A report could not be made", kind, error instanceof Error ? error.name : "error");
      }
    }
  }
}
