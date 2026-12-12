import "server-only";
import { randomUUID } from "node:crypto";
import { MEDIA_PATH_RE, checkStorageQuota } from "@/lib/validation/media";
import { cleanOverrides, type Overrides, type Platform } from "@/lib/validation/composer";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { log } from "@/lib/log";
import { BUCKET, storageUsedBytes } from "@/services/media/media";
import { createDraft } from "./drafts";

export type DuplicateResult = { ok: true; postId: string; skippedAccounts: number } | { ok: false; error: string };

/**
 * Duplicate a post as a NEW DRAFT: caption, title, per-platform overrides, the still-connected accounts it targeted and its
 * media. Media is copied, never shared: each storage object is copied to a fresh path under the same user prefix and gets a
 * new post_media row, because cleanup/deletion of one post must never remove another post's files.
 * Removed (cancelled) targets are not copied; accounts that are no longer active are skipped (counted in skippedAccounts).
 */
export async function duplicatePost(userId: string, postId: string): Promise<DuplicateResult> {
  const db = createAdminClient();
  const { data: post } = await db.from("posts").select("id, title, caption, location_id, location_name").eq("id", postId).eq("user_id", userId).maybeSingle();
  if (!post) return { ok: false, error: "Post not found." };

  const [{ data: targets }, { data: media }] = await Promise.all([
    db.from("post_targets").select("social_account_id, platform, caption_override, created_at").eq("post_id", postId).eq("user_id", userId).neq("status", "cancelled").order("created_at"),
    db.from("post_media").select("storage_path, mime_type, media_type, size_bytes, width, height, duration_ms, position, created_at").eq("post_id", postId).eq("user_id", userId).order("position").order("created_at"),
  ]);

  const wanted = [...new Set((targets ?? []).map((t) => t.social_account_id))];
  const { data: active } = wanted.length ? await db.from("social_accounts").select("id").eq("user_id", userId).eq("status", "active").in("id", wanted) : { data: [] };
  const activeIds = new Set((active ?? []).map((a) => a.id));
  const accountIds = wanted.filter((id) => activeIds.has(id));
  if (!accountIds.length) return { ok: false, error: "None of this post's accounts are connected any more. Reconnect an account first." };

  const kept = (targets ?? []).filter((t) => activeIds.has(t.social_account_id));
  const overrides: Overrides = {};
  for (const t of kept) {
    const p = t.platform as Platform;
    if (t.caption_override?.trim() && !overrides[p]) overrides[p] = t.caption_override;
  }

  // Copy media: object first, then the unattached row; everything is rolled back if any step fails.
  const sources = media ?? [];
  const copiedPaths: string[] = [];
  const copiedIds: string[] = [];
  const rollback = async () => {
    if (copiedIds.length) await db.from("post_media").delete().in("id", copiedIds).eq("user_id", userId).is("post_id", null);
    if (copiedPaths.length) {
      const { error } = await db.storage.from(BUCKET).remove(copiedPaths);
      if (error) log.error("[duplicate] could not remove copied objects", error.message); // the daily orphan cleanup finishes the job
    }
  };
  if (sources.length) {
    const add = sources.reduce((n, m) => n + Number(m.size_bytes ?? 0), 0);
    const quota = checkStorageQuota(await storageUsedBytes(userId), add);
    if (quota) return { ok: false, error: quota };
  }
  for (const m of sources) {
    const match = MEDIA_PATH_RE.exec(m.storage_path);
    if (!match || match[1] !== userId) {
      await rollback();
      return { ok: false, error: "A media file of this post could not be copied." };
    }
    const dest = `${userId}/${randomUUID()}.${match[3]}`;
    const { error: cErr } = await db.storage.from(BUCKET).copy(m.storage_path, dest);
    if (cErr) {
      adminError("duplicate: copy media object", cErr);
      await rollback();
      return { ok: false, error: "A media file of this post could not be copied." };
    }
    copiedPaths.push(dest);
    const { data: row, error: rErr } = await db
      .from("post_media")
      .insert({ user_id: userId, post_id: null, storage_path: dest, mime_type: m.mime_type, media_type: m.media_type, size_bytes: m.size_bytes, width: m.width, height: m.height, duration_ms: m.duration_ms })
      .select("id")
      .single();
    if (rErr || !row) {
      adminError("duplicate: insert media row", rErr);
      await rollback();
      return { ok: false, error: "A media file of this post could not be copied." };
    }
    copiedIds.push(row.id);
  }

  const created = await createDraft(userId, { caption: post.caption, accountIds, overrides: cleanOverrides(overrides, kept.map((t) => t.platform as Platform)), mediaIds: copiedIds, location: post.location_id && post.location_name ? { id: post.location_id, name: post.location_name } : null });
  if (!created.ok) {
    await rollback();
    return { ok: false, error: created.error };
  }
  if (post.title?.trim()) {
    const { error } = await db.from("posts").update({ title: post.title }).eq("id", created.postId);
    if (error) adminError("duplicate: copy title", error); // cosmetic; the draft itself is fine
  }
  return { ok: true, postId: created.postId, skippedAccounts: wanted.length - accountIds.length };
}
