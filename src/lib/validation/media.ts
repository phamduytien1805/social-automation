import { z } from "zod";

/** Media rules shared by the browser (pre-check) and the server (authoritative). Instagram feed rules, C7. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_LONG_SIDE = 1440;
export const IG_MIN_RATIO = 4 / 5; // width / height
export const IG_MAX_RATIO = 1.91;
export const MEDIA_MIME = "image/jpeg";
/** Video uploads (no server-side transcoding): MP4 and MOV, <= 50 MB (Supabase free plan: one standard upload per file). */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const MAX_VIDEO_DURATION_MS = 60 * 60 * 1000; // sanity bound for the reported duration; platform limits are in media-set.ts

export type MediaKind = "image" | "video";
export type MediaExt = "jpg" | "mp4" | "mov";
export const EXT_BY_KIND: Record<MediaKind, MediaExt[]> = { image: ["jpg"], video: ["mp4", "mov"] };
export const MIME_BY_EXT: Record<MediaExt, string> = { jpg: "image/jpeg", mp4: "video/mp4", mov: "video/quicktime" };
export const KIND_BY_EXT: Record<MediaExt, MediaKind> = { jpg: "image", mp4: "video", mov: "video" };

/** `{user_id}/{uuid}.{jpg|mp4|mov}`: group 1 = user id, 2 = object uuid, 3 = extension. */
export const MEDIA_PATH_RE = /^([0-9a-f-]{36})\/([0-9a-f-]{36})\.(jpg|mp4|mov)$/;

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

export const uploadUrlBodySchema = z
  .object({ kind: z.enum(["image", "video"]).default("image"), ext: z.enum(["jpg", "mp4", "mov"]).optional() })
  .transform((b, ctx) => {
    const ext = b.ext ?? EXT_BY_KIND[b.kind][0];
    if (!EXT_BY_KIND[b.kind].includes(ext)) {
      ctx.addIssue({ code: "custom", message: `Extension .${ext} is not valid for ${b.kind}` });
      return z.NEVER;
    }
    return { kind: b.kind, ext };
  });
export type UploadUrlBody = z.infer<typeof uploadUrlBodySchema>;

/** Finalize request. `durationMs` is the browser-measured video length (required for videos, ignored for images). */
export const finalizeBodySchema = z.object({
  path: z.string().regex(MEDIA_PATH_RE),
  width: z.number().int().min(1).max(20000),
  height: z.number().int().min(1).max(20000),
  durationMs: z.number().int().min(1).max(MAX_VIDEO_DURATION_MS).optional(),
});
export type FinalizeBody = z.infer<typeof finalizeBodySchema>;

/** Storage object facts, validated after upload (per extension/kind). Returns an error message or null. */
export function checkStoredObject(ext: MediaExt, facts: { mimetype?: string; size?: number }): string | null {
  const kind = KIND_BY_EXT[ext];
  if (facts.mimetype !== MIME_BY_EXT[ext]) return kind === "image" ? "Only JPEG images are accepted" : "Only MP4 and MOV videos are accepted";
  if (!Number.isInteger(facts.size) || (facts.size ?? 0) < 1) return kind === "image" ? "Invalid image" : "Invalid video";
  if (kind === "image" && (facts.size ?? 0) > MAX_IMAGE_BYTES) return "Image is larger than 8 MB";
  if (kind === "video" && (facts.size ?? 0) > MAX_VIDEO_BYTES) return "Video is larger than 50 MB";
  return null;
}

/** Per-user cap on the total size of stored post media (sum of post_media.size_bytes). Personal-use app: generous but bounded. */
export const USER_STORAGE_QUOTA_BYTES = 2 * 1024 * 1024 * 1024;
/** Bytes fetched from the start of an uploaded object to verify its real format. */
export const MAGIC_BYTES_LENGTH = 16;

/** Returns an error message when adding `addBytes` would exceed the quota, else null. */
export function checkStorageQuota(usedBytes: number, addBytes: number, quota = USER_STORAGE_QUOTA_BYTES): string | null {
  return usedBytes + addBytes > quota ? `Storage limit reached (${Math.round(quota / 1024 ** 3)} GB). Delete unused media and try again.` : null;
}

/**
 * Verifies the file header against the declared extension (the browser-supplied mimetype is not trustworthy):
 * JPEG starts with FF D8 FF; MP4/MOV have an `ftyp` box at offset 4. Returns an error message or null.
 */
export function checkMagicBytes(ext: MediaExt, head: Uint8Array): string | null {
  if (KIND_BY_EXT[ext] === "image") {
    return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff ? null : "The file is not a valid JPEG image";
  }
  const ok = head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70; // "ftyp"
  return ok ? null : "The file is not a valid MP4 or MOV video";
}

/** Image-only facts schema (kept for the browser pre-check and existing tests). */
export const storedObjectSchema = z.object({
  mimetype: z.literal(MEDIA_MIME, { error: "Only JPEG images are accepted" }),
  size: z.number().int().min(1).max(MAX_IMAGE_BYTES, { error: "Image is larger than 8 MB" }),
});
