// The models a project can choose from. Tiers and prices are copied from Google's Gemini API
// pricing page and change over time: check it and update PRICES_AS_OF when editing.
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { DEFAULT_GEMINI_MODEL, type Llm } from "../config/llm.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { PRICES_AS_OF, MODELS } from "../config/models.js";
import { selectProjectModel, updateProjectModel } from "../models/models.model.js";

const choice = z.strictObject({ model: z.enum(MODELS.map((m) => m.id)).nullable() });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function modelController(db: Db, llm?: Llm) {
  const settings = (selected: string | null) => ({
    models: MODELS, selected, default: llm?.model ?? DEFAULT_GEMINI_MODEL, configured: !!llm, pricesAsOf: PRICES_AS_OF,
  });

  const getModel = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const [project] = isId(projectId)
      ? await withOrg(db, orgId, (tx) => selectProjectModel(tx, orgId, projectId))
      : [];
    if (!project) return sendError(res, 404, "not_found", "Project not found");
    res.json(settings(project.model));
  };

  const chooseModel = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, choice, req.body);
    if (!input) return;
    const [project] = isId(projectId)
      ? await withOrg(db, orgId, (tx) => updateProjectModel(tx, orgId, projectId, input.model))
      : [];
    if (!project) return sendError(res, 404, "not_found", "Project not found");
    res.json(settings(project.model));
  };

  return { getModel, chooseModel };
}
