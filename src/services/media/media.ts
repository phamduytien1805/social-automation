import "server-only";
import { randomUUID } from "node:crypto";
import {
  checkStoredObject,
  finalizeBodySchema,
  KIND_BY_EXT,
  MAX_IMAGE_BYTES,
  MAX_VIDEO_BYTES,
  MEDIA_PATH_RE,
  MIME_BY_EXT,
  uploadUrlBodySchema,
  type FinalizeBody,
  type MediaExt,
  type MediaKind,
} from "@/lib/validation/media";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";

export const BUCKET = "post-media";
const SIGNED_URL_TTL_SECONDS = 3600; // C7: ~1 h, created at claim time

export class MediaError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Server-chosen path `{user_id}/{uuid}.{jpg|mp4|mov}` + a signed upload token. The browser uploads directly to Storage. */
export async function createUploadUrl(userId: string, body: unknown = {}) {
  const parsed = uploadUrlBodySchema.safeParse(body ?? {});
  if (!parsed.success) throw new MediaError(parsed.error.issues[0]?.message ?? "Invalid upload request");
  const { kind, ext } = parsed.data;
  const path = `${userId}/${randomUUID()}.${ext}`;
  const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw adminError("create signed upload url", error);
  return { path, token: data.token, signedUrl: data.signedUrl, kind, contentType: MIME_BY_EXT[ext], maxBytes: kind === "image" ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES };
}

/**
 * Verify the uploaded object (owner prefix, exists, right mimetype for its extension, size <= 8 MB image / 50 MB video)
 * and record it with its media type (and, for videos, the browser-reported duration). Invalid uploads are removed.
 */
export async function finalizeMedia(userId: string, body: unknown) {
  const parsed = finalizeBodySchema.safeParse(body);
  if (!parsed.success) throw new MediaError("Invalid media reference");
  const b: FinalizeBody = parsed.data;
  const m = MEDIA_PATH_RE.exec(b.path);
  if (!m || m[1] !== userId) throw new MediaError("Invalid media reference", 403);
  const ext = m[3] as MediaExt;
  const kind = KIND_BY_EXT[ext];
  if (kind === "video" && !b.durationMs) throw new MediaError("Missing video duration");

  const db = createAdminClient();
  const existing = await db.from("post_media").select("id, media_type").eq("storage_path", b.path).maybeSingle();
  if (existing.data) return { id: existing.data.id, path: b.path, type: existing.data.media_type as MediaKind };

  const { data: list, error: lErr } = await db.storage.from(BUCKET).list(userId, { search: `${m[2]}.${ext}`, limit: 5 });
  if (lErr) throw adminError("list uploaded object", lErr);
  const obj = list?.find((o) => `${userId}/${o.name}` === b.path);
  if (!obj) throw new MediaError(`Upload not found. Please upload the ${kind} again.`, 404);
  const meta = (obj.metadata ?? {}) as { mimetype?: string; size?: number };
  const problem = checkStoredObject(ext, { mimetype: meta.mimetype, size: meta.size });
  if (problem) {
    await db.storage.from(BUCKET).remove([b.path]);
    throw new MediaError(problem);
  }
  const { data, error } = await db
    .from("post_media")
    .insert({
      user_id: userId,
      post_id: null,
      storage_path: b.path,
      mime_type: MIME_BY_EXT[ext],
      media_type: kind,
      size_bytes: meta.size ?? null,
      width: b.width,
      height: b.height,
      duration_ms: kind === "video" ? (b.durationMs ?? null) : null,
    })
    .select("id")
    .single();
  if (error || !data) throw adminError("save media", error);
  return { id: data.id, path: b.path, type: kind };
}

/** Remove the object + row. Allowed when unattached or when the post is not queued/published. */
export async function deleteMedia(userId: string, mediaId: string) {
  const db = createAdminClient();
  const { data: row } = await db.from("post_media").select("id, storage_path, post_id").eq("id", mediaId).eq("user_id", userId).maybeSingle();
  if (!row) throw new MediaError("Media not found", 404);
  if (row.post_id) {
    const { data: post } = await db.from("posts").select("status").eq("id", row.post_id).maybeSingle();
    if (post && !["draft", "failed", "cancelled"].includes(post.status)) throw new MediaError("This post is already scheduled or published", 409);
  }
  const { error: sErr } = await db.storage.from(BUCKET).remove([row.storage_path]);
  if (sErr) throw adminError("remove media object", sErr);
  const { error } = await db.from("post_media").delete().eq("id", row.id);
  if (error) throw adminError("delete media row", error);
}

/**
 * Attach unattached media (owned by the user) to a post, in the given order (position = index). Atomic and validated by
 * the set_post_media RPC (max 10, no duplicates, every id owned and either unattached or already on this post).
 * Media already on the post that is not in the list is detached and deleted; their storage objects are removed.
 */
export async function setPostMedia(userId: string, postId: string, mediaIds: string[]): Promise<boolean> {
  const db = createAdminClient();
  const { data, error } = await db.rpc("set_post_media", { p_user_id: userId, p_post_id: postId, p_media_ids: mediaIds });
  if (error) throw adminError("set post media", error);
  const row = data?.[0];
  if (!row?.ok) return false;
  const paths = row.removed_paths ?? [];
  if (paths.length) {
    const { error: sErr } = await db.storage.from(BUCKET).remove(paths);
    if (sErr) adminError("remove detached media objects", sErr); // row is gone; the daily orphan cleanup removes it later
  }
  return true;
}

export interface SignedMedia {
  url: string;
  type: MediaKind;
}

/** Signed URLs for the given posts' media in position order, created now (claim time), scoped to `userId`'s rows only. */
export async function signedMediaForPosts(userId: string, postIds: string[]): Promise<Map<string, SignedMedia[]>> {
  const out = new Map<string, SignedMedia[]>();
  if (postIds.length === 0) return out;
  const db = createAdminClient();
  const { data, error } = await db
    .from("post_media")
    .select("post_id, storage_path, position, media_type")
    .eq("user_id", userId)
    .in("post_id", postIds)
    .order("position")
    .order("created_at");
  if (error) throw adminError("load post media", error);
  const rows = data ?? [];
  if (rows.length === 0) return out;
  const { data: signed, error: sErr } = await db.storage.from(BUCKET).createSignedUrls(rows.map((r) => r.storage_path), SIGNED_URL_TTL_SECONDS);
  if (sErr) throw adminError("sign media urls", sErr);
  rows.forEach((r, i) => {
    const url = signed?.[i]?.signedUrl;
    if (!url || !r.post_id) return;
    out.set(r.post_id, [...(out.get(r.post_id) ?? []), { url, type: r.media_type === "video" ? "video" : "image" }]);
  });
  return out;
}
