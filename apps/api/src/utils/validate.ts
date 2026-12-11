import type { Response } from "express";
import type { z } from "zod";
import { sendError } from "./http.js";

export function parse<T>(res: Response, shape: z.ZodType<T>, body: unknown): T | null {
  const result = shape.safeParse(body);
  if (result.success) return result.data;
  sendError(res, 400, "validation_failed", "Invalid request", result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return null;
}
