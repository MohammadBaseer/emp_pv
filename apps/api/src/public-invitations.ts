import { randomUUID } from "node:crypto";
import { schema, withInviteToken, withOrg } from "@uswah/db";
import { fromNodeHeaders } from "better-auth/node";
import { and, eq, sql } from "drizzle-orm";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { recordInOrg } from "./models/org-log.model.js";
import { type Db } from "./utils/db.js";
import { parse } from "./utils/validate.js";
import { hashToken, InvitationOptions, slugFor } from "./services/invitations.service.js";
import { signupStatus, pending } from "./models/invitations.model.js";

const { invitations, memberships, organizations, platformInvitations: signups, users } = schema;

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url

const newAccount = z.strictObject({ name: z.string().trim().min(1).max(80), password: z.string().min(12).max(128) });

const organizationName = z.string().trim().min(1).max(100);

// Accepting an invitation to start an organization also names it.
const newOwnerAccount = newAccount.extend({ organizationName });

const newOwner = z.strictObject({ organizationName });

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
