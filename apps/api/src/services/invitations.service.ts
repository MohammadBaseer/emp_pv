import { createHash, randomBytes } from "node:crypto";
import { schema } from "@uswah/db";
import { type Auth } from "../config/auth.js";
import { type Mailer } from "../config/mailer.js";
import { type Platform } from "../services/platform.service.js";
import { type Tx } from "../tools/types.js";
import { revokeEarlierInvitations, insertInvitation } from "../models/invitations.model.js";

export type Role = (typeof schema.orgRole.enumValues)[number];

export const INVITATION_DAYS = 7;

export const DAY_MS = 86_400_000;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface InvitationOptions {
  auth: Auth;
  /** Base URL of the web app, used to build invitation links. */
  webOrigin: string;
  platform: Platform;
  /** Absent when email is not set up; the inviter then shares the link. */
  mailer?: Mailer;
}

/** Creates an invitation (replacing any pending one for the same email) and returns its link token. */
export async function invite(tx: Tx, organizationId: string, emailAddress: string, role: Role, invitedBy: string) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await revokeEarlierInvitations(tx, organizationId, emailAddress, now);
  const [row] = await insertInvitation(tx, organizationId, emailAddress, role, invitedBy, hashToken(token), new Date(now.getTime() + INVITATION_DAYS * DAY_MS));
  return { ...row!, token };
}

export const newToken = () => randomBytes(32).toString("base64url");

export const expiry = (from: Date) => new Date(from.getTime() + INVITATION_DAYS * DAY_MS);

/** Lower case, letters, numbers and dashes, with a random ending because slugs are unique platform-wide. */
export const slugFor = (name: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org"}-${randomBytes(3).toString("hex")}`;
