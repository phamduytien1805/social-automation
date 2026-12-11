import { z } from "zod";

export const dispatchIdSchema = z.uuid();

const errorSchema = z.union([
  z.string().max(5000),
  z.object({ message: z.string().max(5000).optional(), code: z.union([z.number(), z.string()]).optional(), type: z.string().optional(), error_subcode: z.union([z.number(), z.string()]).optional() }).loose(),
]);

export const resultItemSchema = z.object({
  target_id: z.uuid(),
  status: z.enum(["published", "failed"]),
  platform_container_id: z.string().min(1).max(200).optional().nullable(),
  platform_post_id: z.string().min(1).max(200).optional().nullable(),
  permalink: z.url().max(2000).optional().nullable(),
  error: errorSchema.optional().nullable(),
});

export const resultsBodySchema = z.object({
  execution_id: z.string().max(100).optional().nullable(),
  results: z.array(resultItemSchema).min(1).max(100),
});
export type ResultItem = z.infer<typeof resultItemSchema>;
export type ResultsBody = z.infer<typeof resultsBodySchema>;
