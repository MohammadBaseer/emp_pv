// The models a project can choose from. Tiers and prices are copied from Google's Gemini API
// pricing page and change over time: check it and update PRICES_AS_OF when editing.
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { DEFAULT_GEMINI_MODEL, type Llm } from "./config/llm.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { projects } = schema;
export const PRICES_AS_OF = "2026-12-03";

/** `tier` "free": has a free tier (with limits). "paid": needs billing. Prices are USD per million tokens when billed. */
export const MODELS = [
  { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", tier: "free", input: 0.75, output: 3.75, note: "Newest Flash. Price doubles on 1 January 2027." },
  { id: "gemini-3.5-flash-lite", name: "Gemini 3.5 Flash-Lite", tier: "free", input: 0.3, output: 2.5, note: "Fastest and cheapest of the 3.5 models." },
  { id: "gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite", tier: "free", input: 0.25, output: 1.5, note: "Older, lowest price here." },
  { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", tier: "free", input: 1.5, output: 7.5, note: "For everyday coding and agent work." },
  { id: "gemini-4-neon", name: "Gemini 4 Neon", tier: "paid", input: 3, output: 15, note: "Larger Gemini 4 model." },
  { id: "gemini-4-carbon", name: "Gemini 4 Carbon", tier: "paid", input: 4, output: 20, note: "Highest priced model here." },
] as const;

const choice = z.strictObject({ model: z.enum(MODELS.map((m) => m.id)).nullable() });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function modelRoutes(db: Db, llm?: Llm) {
  const router = Router();
  const own = (orgId: string, projectId: string) => and(eq(projects.id, projectId), eq(projects.organizationId, orgId));
  const settings = (selected: string | null) => ({
    models: MODELS, selected, default: llm?.model ?? DEFAULT_GEMINI_MODEL, configured: !!llm, pricesAsOf: PRICES_AS_OF,
  });

  router.get("/orgs/:orgId/projects/:projectId/model", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const [project] = isId(projectId)
      ? await withOrg(db, orgId, (tx) => tx.select({ model: projects.llmModel }).from(projects).where(own(orgId, projectId)))
      : [];
    if (!project) return sendError(res, 404, "not_found", "Project not found");
    res.json(settings(project.model));
  });

  // Admins only: the choice affects what the organization pays.
  router.put("/orgs/:orgId/projects/:projectId/model", requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, choice, req.body);
    if (!input) return;
    const [project] = isId(projectId)
      ? await withOrg(db, orgId, (tx) => tx.update(projects).set({ llmModel: input.model }).where(own(orgId, projectId)).returning({ model: projects.llmModel }))
      : [];
    if (!project) return sendError(res, 404, "not_found", "Project not found");
    res.json(settings(project.model));
  });

  return router;
}
