import { schema } from "@uswah/db";
import { type Db } from "../utils/db.js";
import { findAdminRole } from "../models/platform.model.js";

const { adminAuditLog: log } = schema;

export type PlatformRole = (typeof schema.platformRole.enumValues)[number];

export interface Person { id: string; email: string }

export type Writer = Pick<Db, "insert">;

export interface Platform {
  /** The person's platform role, or undefined for everyone else. */
  roleOf(person: Person): Promise<PlatformRole | undefined>;
  /** Listed in PLATFORM_ADMIN_EMAILS: a super admin that cannot be removed in the app. */
  isListed(email: string): boolean;
  listed: string[];
}

export function createPlatform(db: Db, listedEmails: string[]): Platform {
  const isListed = (email: string) => listedEmails.includes(email.toLowerCase());
  return {
    isListed,
    listed: listedEmails,
    async roleOf(person) {
      if (isListed(person.email)) return "super_admin";
      const [row] = await findAdminRole(db, person.id);
      return row?.role;
    },
  };
}

/** Adds an audit entry. Pass the transaction that makes the change, so that one cannot happen without the other. */
export async function record(tx: Writer, actor: Person, entry: {
  action: string; targetType: string; targetId?: string; organizationId?: string; details?: Record<string, string>;
}) {
  await tx.insert(log).values({ actorUserId: actor.id, actorEmail: actor.email, ...entry });
}
