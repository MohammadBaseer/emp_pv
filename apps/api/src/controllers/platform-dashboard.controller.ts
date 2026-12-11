// What platform admins see about the platform as a whole. Read-only. Of customers' work, only project
// names: nothing here opens tasks, employees or documents.
import { schema, withPlatformAdmin } from "@uswah/db";
import { and, gt, ilike, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { type Platform } from "../services/platform.service.js";
import { countUsers, countOrganizations, countProjects, countOpenInvitations, countOpenSignups, findOrganization, selectMembers, selectProjectsOf, selectOpenInvitations, searchProjects, countMatchingProjects, searchInvitations, countMatchingInvitations } from "../models/platform-dashboard.model.js";
import { paging, like } from "../utils/paging.js";

const { invitations, organizations, projects } = schema;

const projectList = z.object({ ...paging, state: z.enum(["active", "archived"]).optional() });

const invitationList = z.object({ ...paging, status: z.enum(["pending", "accepted", "expired", "revoked"]).optional() });

/** How the server is set up. These come from its environment, so the dashboard only shows them. */
export interface ServerSettings {
  signupMode: string;
  dailyRunLimit: number;
  model: string | null;
  email: boolean;
  githubReady: () => Promise<boolean>;
}

export function platformDashboardController(db: Db, platform: Platform, settings: ServerSettings) {
  const getOverview = async (_req: Request, res: Response) => {
    const [people] = await countUsers(db);
    const data = await withPlatformAdmin(db, async (tx) => {
      const [orgs] = await countOrganizations(tx);
      const [work] = await countProjects(tx);
      const now = new Date();
      const [members] = await countOpenInvitations(tx, now);
      const [owners] = await countOpenSignups(tx, now);
      return { organizations: orgs!, projects: work!, pendingInvitations: members!.n + owners!.n };
    });
    res.json({ users: people, ...data });
  };

  const getOrganization = async (req: Request, res: Response) => {
    const missing = () => sendError(res, 404, "not_found", "Organization not found");
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return missing();
    const found = await withPlatformAdmin(db, async (tx) => {
      const [organization] = await findOrganization(tx, id.data);
      if (!organization) return null;
      const members = await selectMembers(tx, id.data);
      const list = await selectProjectsOf(tx, id.data);
      const open = await selectOpenInvitations(tx, id.data);
      return { ...organization, members, projects: list, invitations: open };
    });
    if (!found) return missing();
    res.json(found);
  };

  const listProjects = async (req: Request, res: Response) => {
    const input = parse(res, projectList, req.query);
    if (!input) return;
    const where = and(
      input.q ? or(ilike(projects.name, like(input.q)), ilike(organizations.name, like(input.q))) : undefined,
      input.state === "archived" ? isNotNull(projects.archivedAt) : input.state === "active" ? isNull(projects.archivedAt) : undefined,
    );
    const result = await withPlatformAdmin(db, async (tx) => {
      const data = await searchProjects(tx, where, input);
      const [all] = await countMatchingProjects(tx, where);
      return { data, total: all!.n };
    });
    res.json(result);
  };

  const listMemberInvitations = async (req: Request, res: Response) => {
    const input = parse(res, invitationList, req.query);
    if (!input) return;
    const now = new Date();
    const open = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));
    const byStatus = {
      accepted: isNotNull(invitations.acceptedAt),
      revoked: and(isNull(invitations.acceptedAt), isNotNull(invitations.revokedAt)),
      pending: and(open, gt(invitations.expiresAt, now)),
      expired: and(open, lte(invitations.expiresAt, now)),
    };
    const where = and(
      input.status ? byStatus[input.status] : undefined,
      input.q ? or(ilike(sql`${invitations.email}::text`, like(input.q)), ilike(organizations.name, like(input.q))) : undefined,
    );
    const result = await withPlatformAdmin(db, async (tx) => {
      const rows = await searchInvitations(tx, where, input);
      const [all] = await countMatchingInvitations(tx, where);
      return { rows, total: all!.n };
    });
    res.json({
      total: result.total,
      data: result.rows.map(({ acceptedAt, revokedAt, ...row }) => ({
        ...row, status: acceptedAt ? "accepted" : revokedAt ? "revoked" : row.expiresAt.getTime() <= Date.now() ? "expired" : "pending",
      })),
    });
  };

  const getSettings = async (_req: Request, res: Response) => {
    const { githubReady, ...shown } = settings;
    res.json({ ...shown, github: await githubReady(), listedAdmins: platform.listed.length });
  };

  return { getOverview, getOrganization, listProjects, listMemberInvitations, getSettings };
}
