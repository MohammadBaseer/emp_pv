import { randomUUID } from "node:crypto";
import { schema, withOrg, withPlatformAdmin } from "@uswah/db";
import { and, eq, ilike, or, sql } from "drizzle-orm";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { record } from "../services/platform.service.js";
import { like, paging } from "../utils/paging.js";
import { isDuplicate, type Db } from "../utils/db.js";
import { parse } from "../utils/validate.js";
import { type Tx } from "../tools/types.js";
import { STATUSES, selectMembers, selectPendingInvitations, findMemberByEmail, findOrganizationName, revokeOpenInvitation, searchOrganizations, countOrganizations, countMembersOf, countPendingOf, findOwnerInvitation, revokeInvitationById, insertOrganization, searchSignups, revokeSignupsFor, insertSignup, renewSignup, findSignup, revokeSignupById } from "../models/invitations.model.js";
import { Role, INVITATION_DAYS, hashToken, InvitationOptions, invite, newToken, expiry } from "../services/invitations.service.js";

const { organizations } = schema;

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

const newInvitation = z.strictObject({ email, role: z.enum(schema.orgRole.enumValues).default("member") });

const newCustomer = z.strictObject({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(50),
  ownerEmail: email,
});

const platformInvitation = z.strictObject({ email });

const organizationList = z.object({ ...paging, status: z.enum(["active", "suspended"]).optional() });

const signupList = z.object({
  status: z.enum(STATUSES).optional(),
  q: z.string().trim().max(254).optional(),
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function invitationController(db: Db, { webOrigin, mailer }: Omit<InvitationOptions, "auth" | "platform">) {
  const link = (token: string) => `${webOrigin}/invite/${token}`;

  /** True when the invitation was handed to the mail server. A failure never loses the invitation. */
  const send = async (to: string, subject: string, opening: string, url: string) => {
    if (!mailer) return false;
    try {
      await mailer({
        to,
        subject,
        text: [opening, `Open this link to accept. It works once and expires in ${INVITATION_DAYS} days:`, url, "If you did not expect this, you can ignore this email."].join("\n\n"),
      });
      return true;
    } catch (error) {
      // The message only: the link must not reach the log.
      console.warn("Invitation email could not be sent:", (error as Error).message);
      return false;
    }
  };

  const sendMember = (to: string, organization: string, role: Role, url: string) =>
    send(to, `You are invited to ${organization} on Uswah`, `You have been invited to join ${organization} on Uswah with the role "${role}".`, url);

  const sendSignup = (to: string, url: string) =>
    send(to, "You are invited to Uswah", "You have been invited to Uswah. You will name your own organization and be its owner.", url);

  const listMembers = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, (tx) =>
      selectMembers(tx, orgId),
    );
    res.json({ data });
  };

  const listInvitations = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, (tx) =>
      selectPendingInvitations(tx, orgId),
    );
    res.json({ data });
  };

  const createInvitation = async (req: Request, res: Response) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, newInvitation, req.body);
    if (!input) return;
    if (input.role === "owner" && res.locals.role !== "owner") return sendError(res, 403, "forbidden", "Only owners can invite owners");
    const result = await withOrg(db, orgId, async (tx) => {
      const [member] = await findMemberByEmail(tx, orgId, input.email);
      if (member) return null;
      const [organization] = await findOrganizationName(tx, orgId);
      return { ...(await invite(tx, orgId, input.email, input.role, res.locals.user.id)), organization: organization!.name };
    });
    if (!result) return sendError(res, 409, "conflict", "That person is already a member");
    const { token, organization, ...invitation } = result;
    // Sent after the transaction. The link is also returned, only this once, in case the email does not arrive.
    const url = link(token);
    res.status(201).json({ ...invitation, url, emailed: await sendMember(invitation.email, organization, invitation.role, url) });
  };

  const revokeInvitation = async (req: Request, res: Response) => {
    const { orgId, id: rawId } = req.params as { orgId: string; id: string };
    const id = z.uuid().safeParse(rawId);
    if (!id.success) return sendError(res, 404, "not_found", "Invitation not found");
    const revoked = await withOrg(db, orgId, (tx) =>
      revokeOpenInvitation(tx, orgId, id.data),
    );
    if (!revoked.length) return sendError(res, 404, "not_found", "Invitation not found");
    res.status(204).end();
  };

  const listOrganizations = async (req: Request, res: Response) => {
    const input = parse(res, organizationList, req.query);
    if (!input) return;
    const where = and(
      input.q ? or(ilike(organizations.name, like(input.q)), ilike(sql`${organizations.slug}::text`, like(input.q))) : undefined,
      input.status ? eq(organizations.status, input.status) : undefined,
    );
    const result = await withPlatformAdmin(db, async (tx) => {
      const orgs = await searchOrganizations(tx, where, input);
      const [all] = await countOrganizations(tx, where);
      const ids = orgs.map((o) => o.id);
      const members = ids.length ? await countMembersOf(tx, ids) : [];
      const invites = ids.length ? await countPendingOf(tx, ids) : [];
      const tally = (rows: { id: string; n: number }[], id: string) => Number(rows.find((r) => r.id === id)?.n ?? 0);
      return { total: all!.n, data: orgs.map((o) => ({ ...o, members: tally(members, o.id), pendingInvitations: tally(invites, o.id) })) };
    });
    res.json(result);
  };

  // An owner's invitation can be sent again or withdrawn from here; members are the organization's own business.
  const ownerInvitation = async (tx: Tx, rawOrg: unknown, rawId: unknown) => {
    const org = z.uuid().safeParse(rawOrg);
    const id = z.uuid().safeParse(rawId);
    if (!org.success || !id.success) return undefined;
    const [row] = await findOwnerInvitation(tx, org.data, id.data);
    return row;
  };

  const noInvitation = "No open owner invitation like that";

  const resendOwnerInvitation = async (req: Request, res: Response) => {
    const orgId = z.uuid().safeParse(req.params.orgId);
    if (!orgId.success) return sendError(res, 404, "not_found", noInvitation);
    const result = await withOrg(db, orgId.data, async (tx) => {
      const row = await ownerInvitation(tx, orgId.data, req.params.id);
      if (!row) return null;
      const [organization] = await findOrganizationName(tx, orgId.data);
      const created = await invite(tx, orgId.data, row.email, "owner", res.locals.user.id);
      await record(tx, res.locals.user, { action: "owner_invitation.resent", targetType: "invitation", targetId: created.id, organizationId: orgId.data, details: { email: row.email, name: organization!.name } });
      return { ...created, name: organization!.name };
    });
    if (!result) return sendError(res, 404, "not_found", noInvitation);
    const { token, name, ...invitation } = result;
    const url = link(token);
    res.json({ ...invitation, url, emailed: await sendMember(invitation.email, name, invitation.role, url) });
  };

  const revokeOwnerInvitation = async (req: Request, res: Response) => {
    const orgId = z.uuid().safeParse(req.params.orgId);
    if (!orgId.success) return sendError(res, 404, "not_found", noInvitation);
    const revoked = await withOrg(db, orgId.data, async (tx) => {
      const row = await ownerInvitation(tx, orgId.data, req.params.id);
      if (!row) return false;
      await revokeInvitationById(tx, row.id, orgId.data);
      await record(tx, res.locals.user, { action: "owner_invitation.revoked", targetType: "invitation", targetId: row.id, organizationId: orgId.data, details: { email: row.email } });
      return true;
    });
    if (!revoked) return sendError(res, 404, "not_found", noInvitation);
    res.status(204).end();
  };

  const createOrganization = async (req: Request, res: Response) => {
    const input = parse(res, newCustomer, req.body);
    if (!input) return;
    const id = randomUUID();
    try {
      const result = await withOrg(db, id, async (tx) => {
        await insertOrganization(tx, id, input.name, input.slug);
        await record(tx, res.locals.user, { action: "organization.created", targetType: "organization", targetId: id, organizationId: id, details: { name: input.name, ownerEmail: input.ownerEmail } });
        return invite(tx, id, input.ownerEmail, "owner", res.locals.user.id);
      });
      const { token, ...invitation } = result;
      const url = link(token);
      const emailed = await sendMember(invitation.email, input.name, invitation.role, url);
      res.status(201).json({ id, name: input.name, slug: input.slug, invitation: { ...invitation, url, emailed } });
    } catch (error) {
      if (isDuplicate(error)) return sendError(res, 409, "conflict", "That slug is taken");
      throw error;
    }
  };

  // ---- Invitations to start a new organization ----
  const view = (row: typeof schema.platformInvitations.$inferSelect, organization: string | null = null) => ({
    id: row.id, email: row.email, createdAt: row.createdAt, expiresAt: row.expiresAt, acceptedAt: row.acceptedAt, organization,
    status: row.acceptedAt ? "accepted" : row.revokedAt ? "revoked" : row.expiresAt.getTime() <= Date.now() ? "expired" : "pending",
  });

  const listSignups = async (req: Request, res: Response) => {
    const input = parse(res, signupList, req.query);
    if (!input) return;
    const rows = await withPlatformAdmin(db, (tx) => searchSignups(tx, input));
    res.json({ data: rows.map(({ row, organization }) => view(row, organization)) });
  };

  const createSignup = async (req: Request, res: Response) => {
    const input = parse(res, platformInvitation, req.body);
    if (!input) return;
    const token = newToken();
    const now = new Date();
    const row = await withPlatformAdmin(db, async (tx) => {
      // Only the newest link for an address works.
      await revokeSignupsFor(tx, input.email, now);
      const [created] = await insertSignup(tx, res.locals.user.id, input.email, hashToken(token), expiry(now));
      await record(tx, res.locals.user, { action: "invitation.sent", targetType: "invitation", targetId: created!.id, details: { email: input.email } });
      return created!;
    });
    const url = link(token);
    res.status(201).json({ ...view(row), url, emailed: await sendSignup(row.email, url) });
  };

  const resendSignup = async (req: Request, res: Response) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return sendError(res, 404, "not_found", "Invitation not found");
    const token = newToken();
    const result = await withPlatformAdmin(db, async (tx) => {
      const [row] = await renewSignup(tx, id.data, hashToken(token), expiry(new Date()));
      if (row) await record(tx, res.locals.user, { action: "invitation.resent", targetType: "invitation", targetId: row.id, details: { email: row.email } });
      return { row, exists: !!row || (await findSignup(tx, id.data)).length > 0 };
    });
    if (!result.exists) return sendError(res, 404, "not_found", "Invitation not found");
    if (!result.row) return sendError(res, 409, "conflict", "This invitation was already used or withdrawn. Send a new one.");
    const url = link(token);
    res.json({ ...view(result.row), url, emailed: await sendSignup(result.row.email, url) });
  };

  const revokeSignup = async (req: Request, res: Response) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return sendError(res, 404, "not_found", "Invitation not found");
    const revoked = await withPlatformAdmin(db, async (tx) => {
      const [row] = await revokeSignupById(tx, id.data);
      if (row) await record(tx, res.locals.user, { action: "invitation.revoked", targetType: "invitation", targetId: row.id, details: { email: row.email } });
      return !!row;
    });
    if (!revoked) return sendError(res, 404, "not_found", "Invitation not found");
    res.status(204).end();
  };

  return { listMembers, listInvitations, createInvitation, revokeInvitation, listOrganizations, resendOwnerInvitation, revokeOwnerInvitation, createOrganization, listSignups, createSignup, resendSignup, revokeSignup };
}
