import "server-only";
import { randomUUID } from "node:crypto";
import { finalizeBodySchema, MEDIA_MIME, MEDIA_PATH_RE, storedObjectSchema, type FinalizeBody } from "@/lib/validation/media";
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

/** Server-chosen path `{user_id}/{uuid}.jpg` + a signed upload token. The browser uploads directly to Storage. */
export async function createUploadUrl(userId: string) {
  const path = `${userId}/${randomUUID()}.jpg`;
  const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUploadUrl(path);
  if (error || !data) throw adminError("create signed upload url", error);
  return { path, token: data.token, signedUrl: data.signedUrl };
}

/** Verify the uploaded object (owner prefix, exists, JPEG, <= 8 MB) and record it. Invalid uploads are removed. */
export async function finalizeMedia(userId: string, body: unknown) {
  const parsed = finalizeBodySchema.safeParse(body);
  if (!parsed.success) throw new MediaError("Invalid media reference");
  const b: FinalizeBody = parsed.data;
  const m = MEDIA_PATH_RE.exec(b.path);
  if (!m || m[1] !== userId) throw new MediaError("Invalid media reference", 403);

  const db = createAdminClient();
  const existing = await db.from("post_media").select("id").eq("storage_path", b.path).maybeSingle();
  if (existing.data) return { id: existing.data.id, path: b.path };

  const { data: list, error: lErr } = await db.storage.from(BUCKET).list(userId, { search: `${m[2]}.jpg`, limit: 5 });
  if (lErr) throw adminError("list uploaded object", lErr);
  const obj = list?.find((o) => `${userId}/${o.name}` === b.path);
  if (!obj) throw new MediaError("Upload not found. Please upload the image again.", 404);
  const meta = (obj.metadata ?? {}) as { mimetype?: string; size?: number };
  const facts = storedObjectSchema.safeParse({ mimetype: meta.mimetype, size: meta.size });
  if (!facts.success) {
    await db.storage.from(BUCKET).remove([b.path]);
    throw new MediaError(facts.error.issues[0]?.message ?? "Invalid image");
  }
  const { data, error } = await db
    .from("post_media")
    .insert({ user_id: userId, post_id: null, storage_path: b.path, mime_type: MEDIA_MIME, size_bytes: facts.data.size, width: b.width, height: b.height })
    .select("id")
    .single();
  if (error || !data) throw adminError("save media", error);
  return { id: data.id, path: b.path };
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

/** Attach unattached media (owned by the user) to a post. Returns false if the media is not eligible. */
export async function attachMedia(userId: string, mediaId: string, postId: string): Promise<boolean> {
  const { data, error } = await createAdminClient()
    .from("post_media")
    .update({ post_id: postId })
    .eq("id", mediaId)
    .eq("user_id", userId)
    .is("post_id", null)
    .select("id");
  if (error) throw adminError("attach media", error);
  return (data?.length ?? 0) === 1;
}

export interface SignedMedia {
  url: string;
  type: "image";
}

/** Signed URLs for the given posts' media, created now (claim time), scoped to `userId`'s rows only. */
export async function signedMediaForPosts(userId: string, postIds: string[]): Promise<Map<string, SignedMedia[]>> {
  const out = new Map<string, SignedMedia[]>();
  if (postIds.length === 0) return out;
  const db = createAdminClient();
  const { data, error } = await db.from("post_media").select("post_id, storage_path, position").eq("user_id", userId).in("post_id", postIds).order("position");
  if (error) throw adminError("load post media", error);
  const rows = data ?? [];
  if (rows.length === 0) return out;
  const { data: signed, error: sErr } = await db.storage.from(BUCKET).createSignedUrls(rows.map((r) => r.storage_path), SIGNED_URL_TTL_SECONDS);
  if (sErr) throw adminError("sign media urls", sErr);
  rows.forEach((r, i) => {
    const url = signed?.[i]?.signedUrl;
    if (!url || !r.post_id) return;
    out.set(r.post_id, [...(out.get(r.post_id) ?? []), { url, type: "image" }]);
  });
  return out;
}
