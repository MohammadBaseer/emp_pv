import { createHash, randomBytes, randomUUID } from "node:crypto";
import { schema, withInviteToken, withOrg, withPlatformAdmin } from "@uswah/db";
import { fromNodeHeaders } from "better-auth/node";
import { and, asc, count, desc, eq, gt, ilike, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Auth } from "./config/auth.js";
import { sendError } from "./utils/http.js";
import type { Mailer } from "./config/mailer.js";
import { recordInOrg } from "./models/org-log.model.js";
import { record, type Platform } from "./services/platform.service.js";
import { like, paging } from "./platform-dashboard.js";
import { isDuplicate, type Db } from "./utils/db.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";

const { invitations, memberships, organizations, platformInvitations: signups, users } = schema;
type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];
type Role = (typeof schema.orgRole.enumValues)[number];

export const INVITATION_DAYS = 7;
const DAY_MS = 86_400_000;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const newInvitation = z.strictObject({ email, role: z.enum(schema.orgRole.enumValues).default("member") });
const newCustomer = z.strictObject({
  name: z.string().trim().min(1).max(100),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/).max(50),
  ownerEmail: email,
});
const newAccount = z.strictObject({ name: z.string().trim().min(1).max(80), password: z.string().min(12).max(128) });
const organizationName = z.string().trim().min(1).max(100);
// Accepting an invitation to start an organization also names it.
const newOwnerAccount = newAccount.extend({ organizationName });
const newOwner = z.strictObject({ organizationName });
const platformInvitation = z.strictObject({ email });
const organizationList = z.object({ ...paging, status: z.enum(["active", "suspended"]).optional() });
const STATUSES = ["pending", "accepted", "expired", "revoked"] as const;
const signupList = z.object({
  status: z.enum(STATUSES).optional(),
  q: z.string().trim().max(254).optional(),
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export interface InvitationOptions {
  auth: Auth;
  /** Base URL of the web app, used to build invitation links. */
  webOrigin: string;
  platform: Platform;
  /** Absent when email is not set up; the inviter then shares the link. */
  mailer?: Mailer;
}

/** Creates an invitation (replacing any pending one for the same email) and returns its link token. */
async function invite(tx: Tx, organizationId: string, emailAddress: string, role: Role, invitedBy: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await tx
    .update(invitations)
    .set({ revokedAt: now })
    .where(and(eq(invitations.organizationId, organizationId), eq(invitations.email, emailAddress), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
  const [row] = await tx
    .insert(invitations)
    .values({ organizationId, email: emailAddress, role, invitedBy, tokenHash: hashToken(token), expiresAt: new Date(now.getTime() + INVITATION_DAYS * DAY_MS) })
    .returning({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt });
  return { ...row!, token };
}

const newToken = () => randomBytes(32).toString("base64url");
const expiry = (from: Date) => new Date(from.getTime() + INVITATION_DAYS * DAY_MS);
/** Lower case, letters, numbers and dashes, with a random ending because slugs are unique platform-wide. */
const slugFor = (name: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org"}-${randomBytes(3).toString("hex")}`;

/** The same rule in SQL, for the platform's list. */
const signupStatus = (status: (typeof STATUSES)[number]) => {
  if (status === "accepted") return isNotNull(signups.acceptedAt);
  if (status === "revoked") return and(isNull(signups.acceptedAt), isNotNull(signups.revokedAt));
  const open = and(isNull(signups.acceptedAt), isNull(signups.revokedAt));
  return and(open, status === "pending" ? gt(signups.expiresAt, new Date()) : lte(signups.expiresAt, new Date()));
};

const pending = () => and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date()));

/** Signed-in routes: organization invitations and members, and platform administration. */
export function invitationRoutes(db: Db, { webOrigin, platform, mailer }: InvitationOptions) {
  const router = Router();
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

  router.get("/orgs/:orgId/members", requireRole(db, "viewer"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, (tx) =>
      tx
        .select({ userId: memberships.userId, role: memberships.role, name: users.name, email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.organizationId, orgId))
        .orderBy(asc(users.name)),
    );
    res.json({ data });
  });

  router.get("/orgs/:orgId/invitations", requireRole(db, "admin"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const data = await withOrg(db, orgId, (tx) =>
      tx
        .select({ id: invitations.id, email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt, createdAt: invitations.createdAt })
        .from(invitations)
        .where(and(eq(invitations.organizationId, orgId), pending()))
        .orderBy(asc(invitations.createdAt)),
    );
    res.json({ data });
  });

  router.post("/orgs/:orgId/invitations", requireRole(db, "admin"), async (req, res) => {
    const orgId = req.params.orgId as string;
    const input = parse(res, newInvitation, req.body);
    if (!input) return;
    if (input.role === "owner" && res.locals.role !== "owner") return sendError(res, 403, "forbidden", "Only owners can invite owners");
    const result = await withOrg(db, orgId, async (tx) => {
      const [member] = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.organizationId, orgId), eq(users.email, input.email)));
      if (member) return null;
      const [organization] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId));
      return { ...(await invite(tx, orgId, input.email, input.role, res.locals.user.id)), organization: organization!.name };
    });
    if (!result) return sendError(res, 409, "conflict", "That person is already a member");
    const { token, organization, ...invitation } = result;
    // Sent after the transaction. The link is also returned, only this once, in case the email does not arrive.
    const url = link(token);
    res.status(201).json({ ...invitation, url, emailed: await sendMember(invitation.email, organization, invitation.role, url) });
  });

  router.delete("/orgs/:orgId/invitations/:id", requireRole(db, "admin"), async (req, res) => {
    const { orgId, id: rawId } = req.params as { orgId: string; id: string };
    const id = z.uuid().safeParse(rawId);
    if (!id.success) return sendError(res, 404, "not_found", "Invitation not found");
    const revoked = await withOrg(db, orgId, (tx) =>
      tx
        .update(invitations)
        .set({ revokedAt: new Date() })
        .where(and(eq(invitations.id, id.data), eq(invitations.organizationId, orgId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
        .returning({ id: invitations.id }),
    );
    if (!revoked.length) return sendError(res, 404, "not_found", "Invitation not found");
    res.status(204).end();
  });

  // ---- Platform administration: hidden (404) from everyone else ----
  const requirePlatformAdmin: RequestHandler = async (_req, res, next) => {
    if (!(await platform.roleOf(res.locals.user))) return sendError(res, 404, "not_found", "Route not found");
    next();
  };

  router.get("/admin/organizations", requirePlatformAdmin, async (req, res) => {
    const input = parse(res, organizationList, req.query);
    if (!input) return;
    const where = and(
      input.q ? or(ilike(organizations.name, like(input.q)), ilike(sql`${organizations.slug}::text`, like(input.q))) : undefined,
      input.status ? eq(organizations.status, input.status) : undefined,
    );
    const result = await withPlatformAdmin(db, async (tx) => {
      const orgs = await tx
        .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, createdAt: organizations.createdAt, status: organizations.status, suspensionReason: organizations.suspensionReason })
        .from(organizations)
        .where(where)
        .orderBy(asc(organizations.name), asc(organizations.id))
        .limit(input.limit)
        .offset(input.offset);
      const [all] = await tx.select({ n: count() }).from(organizations).where(where);
      const ids = orgs.map((o) => o.id);
      const members = ids.length ? await tx.select({ id: memberships.organizationId, n: count() }).from(memberships).where(inArray(memberships.organizationId, ids)).groupBy(memberships.organizationId) : [];
      const invites = ids.length ? await tx.select({ id: invitations.organizationId, n: count() }).from(invitations).where(and(pending(), inArray(invitations.organizationId, ids))).groupBy(invitations.organizationId) : [];
      const tally = (rows: { id: string; n: number }[], id: string) => Number(rows.find((r) => r.id === id)?.n ?? 0);
      return { total: all!.n, data: orgs.map((o) => ({ ...o, members: tally(members, o.id), pendingInvitations: tally(invites, o.id) })) };
    });
    res.json(result);
  });

  // An owner's invitation can be sent again or withdrawn from here; members are the organization's own business.
  const ownerInvitation = async (tx: Tx, rawOrg: unknown, rawId: unknown) => {
    const org = z.uuid().safeParse(rawOrg);
    const id = z.uuid().safeParse(rawId);
    if (!org.success || !id.success) return undefined;
    const [row] = await tx.select({ id: invitations.id, email: invitations.email }).from(invitations)
      .where(and(eq(invitations.id, id.data), eq(invitations.organizationId, org.data), eq(invitations.role, "owner"), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)));
    return row;
  };
  const noInvitation = "No open owner invitation like that";

  router.post("/admin/organizations/:orgId/invitations/:id/resend", requirePlatformAdmin, async (req, res) => {
    const orgId = z.uuid().safeParse(req.params.orgId);
    if (!orgId.success) return sendError(res, 404, "not_found", noInvitation);
    const result = await withOrg(db, orgId.data, async (tx) => {
      const row = await ownerInvitation(tx, orgId.data, req.params.id);
      if (!row) return null;
      const [organization] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId.data));
      const created = await invite(tx, orgId.data, row.email, "owner", res.locals.user.id);
      await record(tx, res.locals.user, { action: "owner_invitation.resent", targetType: "invitation", targetId: created.id, organizationId: orgId.data, details: { email: row.email, name: organization!.name } });
      return { ...created, name: organization!.name };
    });
    if (!result) return sendError(res, 404, "not_found", noInvitation);
    const { token, name, ...invitation } = result;
    const url = link(token);
    res.json({ ...invitation, url, emailed: await sendMember(invitation.email, name, invitation.role, url) });
  });

  router.delete("/admin/organizations/:orgId/invitations/:id", requirePlatformAdmin, async (req, res) => {
    const orgId = z.uuid().safeParse(req.params.orgId);
    if (!orgId.success) return sendError(res, 404, "not_found", noInvitation);
    const revoked = await withOrg(db, orgId.data, async (tx) => {
      const row = await ownerInvitation(tx, orgId.data, req.params.id);
      if (!row) return false;
      await tx.update(invitations).set({ revokedAt: new Date() }).where(and(eq(invitations.id, row.id), eq(invitations.organizationId, orgId.data)));
      await record(tx, res.locals.user, { action: "owner_invitation.revoked", targetType: "invitation", targetId: row.id, organizationId: orgId.data, details: { email: row.email } });
      return true;
    });
    if (!revoked) return sendError(res, 404, "not_found", noInvitation);
    res.status(204).end();
  });

  router.post("/admin/organizations", requirePlatformAdmin, async (req, res) => {
    const input = parse(res, newCustomer, req.body);
    if (!input) return;
    const id = randomUUID();
    try {
      const result = await withOrg(db, id, async (tx) => {
        await tx.insert(organizations).values({ id, name: input.name, slug: input.slug });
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
  });

  // ---- Invitations to start a new organization ----
  const view = (row: typeof signups.$inferSelect, organization: string | null = null) => ({
    id: row.id, email: row.email, createdAt: row.createdAt, expiresAt: row.expiresAt, acceptedAt: row.acceptedAt, organization,
    status: row.acceptedAt ? "accepted" : row.revokedAt ? "revoked" : row.expiresAt.getTime() <= Date.now() ? "expired" : "pending",
  });

  router.get("/admin/invitations", requirePlatformAdmin, async (req, res) => {
    const input = parse(res, signupList, req.query);
    if (!input) return;
    const rows = await withPlatformAdmin(db, (tx) => tx.select({ row: signups, organization: organizations.name }).from(signups)
      .leftJoin(organizations, eq(organizations.id, signups.createdOrganizationId))
      .where(and(
        input.status ? signupStatus(input.status) : undefined,
        // The search text is matched literally.
        input.q ? ilike(sql`${signups.email}::text`, `%${input.q.replace(/[\\%_]/g, "\\$&")}%`) : undefined,
        input.before ? lt(signups.createdAt, new Date(input.before)) : undefined,
      ))
      .orderBy(desc(signups.createdAt)).limit(input.limit));
    res.json({ data: rows.map(({ row, organization }) => view(row, organization)) });
  });

  router.post("/admin/invitations", requirePlatformAdmin, async (req, res) => {
    const input = parse(res, platformInvitation, req.body);
    if (!input) return;
    const token = newToken();
    const now = new Date();
    const row = await withPlatformAdmin(db, async (tx) => {
      // Only the newest link for an address works.
      await tx.update(signups).set({ revokedAt: now }).where(and(eq(signups.email, input.email), isNull(signups.acceptedAt), isNull(signups.revokedAt)));
      const [created] = await tx.insert(signups).values({ email: input.email, tokenHash: hashToken(token), invitedBy: res.locals.user.id, expiresAt: expiry(now) }).returning();
      await record(tx, res.locals.user, { action: "invitation.sent", targetType: "invitation", targetId: created!.id, details: { email: input.email } });
      return created!;
    });
    const url = link(token);
    res.status(201).json({ ...view(row), url, emailed: await sendSignup(row.email, url) });
  });

  /** A new link and another week, for a pending or expired invitation. The old link stops working. */
  router.post("/admin/invitations/:id/resend", requirePlatformAdmin, async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return sendError(res, 404, "not_found", "Invitation not found");
    const token = newToken();
    const result = await withPlatformAdmin(db, async (tx) => {
      const [row] = await tx.update(signups).set({ tokenHash: hashToken(token), expiresAt: expiry(new Date()) })
        .where(and(eq(signups.id, id.data), isNull(signups.acceptedAt), isNull(signups.revokedAt))).returning();
      if (row) await record(tx, res.locals.user, { action: "invitation.resent", targetType: "invitation", targetId: row.id, details: { email: row.email } });
      return { row, exists: !!row || (await tx.select({ id: signups.id }).from(signups).where(eq(signups.id, id.data))).length > 0 };
    });
    if (!result.exists) return sendError(res, 404, "not_found", "Invitation not found");
    if (!result.row) return sendError(res, 409, "conflict", "This invitation was already used or withdrawn. Send a new one.");
    const url = link(token);
    res.json({ ...view(result.row), url, emailed: await sendSignup(result.row.email, url) });
  });

  router.delete("/admin/invitations/:id", requirePlatformAdmin, async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return sendError(res, 404, "not_found", "Invitation not found");
    const revoked = await withPlatformAdmin(db, async (tx) => {
      const [row] = await tx.update(signups).set({ revokedAt: new Date() })
        .where(and(eq(signups.id, id.data), isNull(signups.acceptedAt), isNull(signups.revokedAt))).returning();
      if (row) await record(tx, res.locals.user, { action: "invitation.revoked", targetType: "invitation", targetId: row.id, details: { email: row.email } });
      return !!row;
    });
    if (!revoked) return sendError(res, 404, "not_found", "Invitation not found");
    res.status(204).end();
  });

  return router;
}

/** Public routes: anyone holding an invitation link can look at it and accept it. */
export function publicInvitationRoutes(db: Db, { auth }: Pick<InvitationOptions, "auth">) {
  const router = Router();

  async function load(token: string) {
    if (!TOKEN_SHAPE.test(token)) return null;
    const tokenHash = hashToken(token);
    return withInviteToken(db, tokenHash, async (tx) => {
      const [member] = await tx
        .select({
          id: invitations.id, organizationId: invitations.organizationId, organizationName: organizations.name, organizationStatus: organizations.status,
          email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt,
        })
        .from(invitations)
        .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
        .where(eq(invitations.tokenHash, tokenHash));
      if (member) return { ...member, tokenHash, newOrganization: false };
      const [signup] = await tx.select().from(signups).where(eq(signups.tokenHash, tokenHash));
      return signup
        ? { ...signup, tokenHash, newOrganization: true, organizationId: null, organizationName: null, role: "owner" as const }
        : null;
    });
  }
  type Invitation = NonNullable<Awaited<ReturnType<typeof load>>>;

  /** Sends the right error for an unusable invitation and returns true; false if it can be used. */
  function unusable(res: Parameters<RequestHandler>[1], row: Invitation | null): row is null {
    if (!row) { sendError(res, 404, "not_found", "Invitation not found"); return true; }
    if (row.acceptedAt) { sendError(res, 410, "invitation_used", "This invitation has already been used"); return true; }
    if (row.revokedAt) { sendError(res, 410, "invitation_revoked", "This invitation was withdrawn"); return true; }
    if (row.expiresAt.getTime() <= Date.now()) { sendError(res, 410, "invitation_expired", "This invitation has expired"); return true; }
    return false;
  }

  const accountExists = async (address: string) =>
    (await db.select({ id: users.id }).from(users).where(eq(users.email, address))).length > 0;

  router.get("/invitations/:token", async (req, res) => {
    const row = await load((req.params as { token: string }).token);
    if (unusable(res, row)) return;
    res.json({
      // null: accepting creates a new organization, which the person names.
      organization: row!.newOrganization ? null : { name: row!.organizationName },
      email: row!.email,
      role: row!.role,
      expiresAt: row!.expiresAt,
      accountExists: await accountExists(row!.email),
    });
  });

  router.post("/invitations/:token/accept", async (req, res) => {
    const row = await load((req.params as { token: string }).token);
    if (unusable(res, row)) return;
    const invitation = row!;
    if (!invitation.newOrganization && "organizationStatus" in invitation && invitation.organizationStatus !== "active") {
      return sendError(res, 403, "organization_suspended", "This organization is suspended. Ask again later.");
    }

    let userId: string;
    let newName: string | undefined;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (session) {
      if (session.user.email.toLowerCase() !== invitation.email.toLowerCase()) {
        return sendError(res, 403, "wrong_account", `This invitation is for ${invitation.email}. Sign out and open the link again.`);
      }
      userId = session.user.id;
      if (invitation.newOrganization) {
        const input = parse(res, newOwner, req.body ?? {});
        if (!input) return;
        newName = input.organizationName;
      }
    } else {
      if (await accountExists(invitation.email)) return sendError(res, 401, "sign_in_required", "Sign in to accept this invitation");
      const parsed = parse(res, invitation.newOrganization ? newOwnerAccount : newAccount, req.body ?? {});
      if (!parsed) return;
      const input = { name: parsed.name, password: parsed.password };
      newName = (parsed as { organizationName?: string }).organizationName;
      // Server-side sign-up is allowed even when public sign-up is closed: the invitation is the permission.
      const created = await auth.api.signUpEmail({ body: { ...input, email: invitation.email }, asResponse: true });
      if (!created.ok) return sendError(res, 400, "sign_up_failed", "Could not create the account");
      const body = (await created.json()) as { user: { id: string } };
      userId = body.user.id;
      // The link was sent to this address, so opening it confirmed the address. Without email set up nothing is required.
      await db.update(users).set({ emailVerified: true }).where(eq(users.id, userId));
      // Signing up does not sign in when a confirmed address is required, so the new account signs in here.
      const signedIn = await auth.api.signInEmail({ body: { email: invitation.email, password: input.password }, asResponse: true });
      for (const cookie of signedIn.headers.getSetCookie()) res.append("Set-Cookie", cookie);
    }

    if (invitation.newOrganization) {
      // Claiming the link, creating the organization and making the person its owner happen together.
      const organizationId = randomUUID();
      const created = await withOrg(db, organizationId, async (tx) => {
        await tx.execute(sql`select set_config('app.invite_token_hash', ${invitation.tokenHash}, true)`);
        const claimed = await tx.update(signups).set({ acceptedAt: new Date() })
          .where(and(eq(signups.id, invitation.id), eq(signups.tokenHash, invitation.tokenHash), signupStatus("pending")))
          .returning({ id: signups.id });
        if (!claimed.length) return false;
        await tx.insert(organizations).values({ id: organizationId, name: newName!, slug: slugFor(newName!) });
        await tx.insert(memberships).values({ organizationId, userId, role: "owner" });
        await tx.update(signups).set({ createdOrganizationId: organizationId }).where(eq(signups.id, invitation.id));
        return true;
      });
      if (!created) return sendError(res, 410, "invitation_used", "This invitation has already been used");
      return res.json({ organization: { id: organizationId, name: newName }, role: "owner" });
    }

    // Claiming and joining happen together; the update makes a link usable only once, even under races.
    const joined = await withOrg(db, invitation.organizationId!, async (tx) => {
      const claimed = await tx
        .update(invitations)
        .set({ acceptedAt: new Date() })
        .where(and(eq(invitations.id, invitation.id), pending()))
        .returning({ id: invitations.id });
      if (!claimed.length) return false;
      const added = await tx.insert(memberships).values({ organizationId: invitation.organizationId!, userId, role: invitation.role }).onConflictDoNothing().returning({ userId: memberships.userId });
      if (added.length) {
        await recordInOrg(tx, invitation.organizationId!, { id: userId, email: invitation.email }, {
          action: "member.joined", targetType: "member", targetId: userId, details: { email: invitation.email, to: invitation.role },
        });
      }
      return true;
    });
    if (!joined) return sendError(res, 410, "invitation_used", "This invitation has already been used");
    res.json({ organization: { id: invitation.organizationId, name: invitation.organizationName }, role: invitation.role });
  });

  return router;
}
