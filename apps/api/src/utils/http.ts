import type { Response } from "express";

export function sendError(res: Response, status: number, code: string, message: string, details?: unknown) {
  res.status(status).json({ error: { code, message, details, requestId: res.locals.requestId } });
}
