import { z } from "zod";

export const paging = {
  q: z.string().trim().max(254).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};

/** A search that matches the text literally. */
export const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
