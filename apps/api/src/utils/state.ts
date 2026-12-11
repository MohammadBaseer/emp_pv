import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/** The `state` sent to GitHub and back: signed, short-lived, and tied to the person who started. */
export function createState(secret: string) {
  const key = Buffer.from(hkdfSync("sha256", secret, "", "crew:github-state", 32));
  const sign = (body: string) => createHmac("sha256", key).update(body).digest();
  // With a project: connecting it. Without: a platform admin creating the app (github-setup.controller.ts).
  const shape = z.object({ userId: z.string(), orgId: z.uuid().optional(), projectId: z.uuid().optional(), employeeId: z.uuid().optional(), service: z.enum(["gmail", "calendar", "drive", "sheets"]).optional(), expires: z.number() });
  return {
    make(data: { userId: string; orgId?: string; projectId?: string; employeeId?: string; service?: "gmail" | "calendar" | "drive" | "sheets" }) {
      const body = Buffer.from(JSON.stringify({ ...data, expires: Date.now() + 15 * 60_000 })).toString("base64url");
      return `${body}.${sign(body).toString("base64url")}`;
    },
    read(state: unknown) {
      if (typeof state !== "string") return null;
      const [body = "", signature = ""] = state.split(".");
      const given = Buffer.from(signature, "base64url");
      const expected = sign(body);
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
      // Only text we signed ourselves reaches this point.
      const data = shape.safeParse(JSON.parse(Buffer.from(body, "base64url").toString()));
      return data.success && data.data.expires > Date.now() ? data.data : null;
    },
  };
}
