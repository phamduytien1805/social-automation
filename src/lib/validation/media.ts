import { z } from "zod";

/** Media rules shared by the browser (pre-check) and the server (authoritative). Instagram feed rules, C7. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_LONG_SIDE = 1440;
export const IG_MIN_RATIO = 4 / 5; // width / height
export const IG_MAX_RATIO = 1.91;
export const MEDIA_MIME = "image/jpeg";

export const MEDIA_PATH_RE = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.jpg$/;

/** Returns an error message, or null when the aspect ratio is allowed for an Instagram feed post. */
export function checkInstagramAspect(width: number, height: number): string | null {
  if (!(width > 0 && height > 0)) return "Could not read the image size";
  const r = width / height;
  if (r < IG_MIN_RATIO - 0.005) return `Image is too tall for Instagram (${width}x${height}). Allowed: between 4:5 and 1.91:1.`;
  if (r > IG_MAX_RATIO + 0.005) return `Image is too wide for Instagram (${width}x${height}). Allowed: between 4:5 and 1.91:1.`;
  return null;
}

/** Scale so the longest side is at most MAX_LONG_SIDE (never upscales). */
export function fitWithin(width: number, height: number, max = MAX_LONG_SIDE): { width: number; height: number } {
  const k = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/**
 * Pad (letterbox with white) to the nearest allowed ratio: returns the canvas size that contains the image.
 * Used by the composer's "Pad to fit" option.
 */
export function padToInstagramRatio(width: number, height: number): { width: number; height: number } {
  const r = width / height;
  if (r < IG_MIN_RATIO) return { width: Math.ceil(height * IG_MIN_RATIO), height };
  if (r > IG_MAX_RATIO) return { width, height: Math.ceil(width / IG_MAX_RATIO) };
  return { width, height };
}

export const finalizeBodySchema = z.object({
  path: z.string().regex(MEDIA_PATH_RE),
  width: z.number().int().min(1).max(20000),
  height: z.number().int().min(1).max(20000),
});
export type FinalizeBody = z.infer<typeof finalizeBodySchema>;

/** Storage object facts, validated after upload. */
export const storedObjectSchema = z.object({
  mimetype: z.literal(MEDIA_MIME, { error: "Only JPEG images are accepted" }),
  size: z.number().int().min(1).max(MAX_IMAGE_BYTES, { error: "Image is larger than 8 MB" }),
});
