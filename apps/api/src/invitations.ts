import { createHash, randomBytes, randomUUID } from "node:crypto";
import { schema, withInviteToken, withOrg, withPlatformAdmin } from "@crew/db";
import { fromNodeHeaders } from "better-auth/node";
import { and, asc, count, eq, gt, isNull } from "drizzle-orm";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { Auth } from "./auth.js";
import { sendError } from "./http.js";
import type { Mailer } from "./mailer.js";
import { record, type Platform } from "./platform.js";
import { isDuplicate, parse, requireRole, type Db } from "./organizations.js";

const { invitations, memberships, organizations, users } = schema;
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

const pending = () => and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date()));

/** Signed-in routes: organization invitations and members, and platform administration. */
export function invitationRoutes(db: Db, { webOrigin, platform, mailer }: InvitationOptions) {
  const router = Router();
  const link = (token: string) => `${webOrigin}/invite/${token}`;
  /** True when the invitation was handed to the mail server. A failure never loses the invitation. */
  const send = async (to: string, organization: string, role: Role, url: string) => {
    if (!mailer) return false;
    try {
      await mailer({
        to,
        subject: `You are invited to ${organization} on Crew`,
        text: [
          `You have been invited to join ${organization} on Crew with the role "${role}".`,
          `Open this link to accept. It works once and expires in ${INVITATION_DAYS} days:`,
          url,
          "If you did not expect this, you can ignore this email.",
        ].join("\n\n"),
      });
      return true;
    } catch (error) {
      // The message only: the link must not reach the log.
      console.warn("Invitation email could not be sent:", (error as Error).message);
      return false;
    }
  };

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
    res.status(201).json({ ...invitation, url, emailed: await send(invitation.email, organization, invitation.role, url) });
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

  router.get("/admin/organizations", requirePlatformAdmin, async (_req, res) => {
    const data = await withPlatformAdmin(db, async (tx) => {
      const orgs = await tx
        .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, createdAt: organizations.createdAt })
        .from(organizations)
        .orderBy(asc(organizations.name));
      const members = await tx.select({ id: memberships.organizationId, n: count() }).from(memberships).groupBy(memberships.organizationId);
      const invites = await tx.select({ id: invitations.organizationId, n: count() }).from(invitations).where(pending()).groupBy(invitations.organizationId);
      const tally = (rows: { id: string; n: number }[], id: string) => Number(rows.find((r) => r.id === id)?.n ?? 0);
      return orgs.map((o) => ({ ...o, members: tally(members, o.id), pendingInvitations: tally(invites, o.id) }));
    });
    res.json({ data });
  });

  /** Creates a customer's organization and invites its owner. The admin does not become a member. */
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
      const emailed = await send(invitation.email, input.name, invitation.role, url);
      res.status(201).json({ id, name: input.name, slug: input.slug, invitation: { ...invitation, url, emailed } });
    } catch (error) {
      if (isDuplicate(error)) return sendError(res, 409, "conflict", "That slug is taken");
      throw error;
    }
  });

  return router;
}

/** Public routes: anyone holding an invitation link can look at it and accept it. */
export function publicInvitationRoutes(db: Db, { auth }: Pick<InvitationOptions, "auth">) {
  const router = Router();

  async function load(token: string) {
    if (!TOKEN_SHAPE.test(token)) return null;
    const tokenHash = hashToken(token);
    const [row] = await withInviteToken(db, tokenHash, (tx) =>
      tx
        .select({
          id: invitations.id, organizationId: invitations.organizationId, organizationName: organizations.name,
          email: invitations.email, role: invitations.role, expiresAt: invitations.expiresAt,
          acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt,
        })
        .from(invitations)
        .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
        .where(eq(invitations.tokenHash, tokenHash)),
    );
    return row ?? null;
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
      organization: { name: row!.organizationName },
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

    let userId: string;
    const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (session) {
      if (session.user.email.toLowerCase() !== invitation.email.toLowerCase()) {
        return sendError(res, 403, "wrong_account", `This invitation is for ${invitation.email}. Sign out and open the link again.`);
      }
      userId = session.user.id;
    } else {
      if (await accountExists(invitation.email)) return sendError(res, 401, "sign_in_required", "Sign in to accept this invitation");
      const input = parse(res, newAccount, req.body ?? {});
      if (!input) return;
      // Server-side sign-up is allowed even when public sign-up is closed: the invitation is the permission.
      const created = await auth.api.signUpEmail({ body: { ...input, email: invitation.email }, asResponse: true });
      if (!created.ok) return sendError(res, 400, "sign_up_failed", "Could not create the account");
      const body = (await created.json()) as { user: { id: string } };
      userId = body.user.id;
      for (const cookie of created.headers.getSetCookie()) res.append("Set-Cookie", cookie);
    }

    // Claiming and joining happen together; the update makes a link usable only once, even under races.
    const joined = await withOrg(db, invitation.organizationId, async (tx) => {
      const claimed = await tx
        .update(invitations)
        .set({ acceptedAt: new Date() })
        .where(and(eq(invitations.id, invitation.id), pending()))
        .returning({ id: invitations.id });
      if (!claimed.length) return false;
      await tx.insert(memberships).values({ organizationId: invitation.organizationId, userId, role: invitation.role }).onConflictDoNothing();
      return true;
    });
    if (!joined) return sendError(res, 410, "invitation_used", "This invitation has already been used");
    res.json({ organization: { id: invitation.organizationId, name: invitation.organizationName }, role: invitation.role });
  });

  return router;
}
