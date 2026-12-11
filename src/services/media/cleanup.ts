import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { log } from "@/lib/log";
import { safeErrorMessage } from "@/lib/redact";
import { BUCKET } from "./media";

export const ORPHAN_AFTER_HOURS = 24;
export const CLEANUP_BATCH = 100;

export interface CleanupSummary {
  /** post_media rows never attached to a post (post_id null) older than 24 h */
  unattachedRows: number;
  /** storage objects removed (for those rows and for objects with no row at all) */
  objectsRemoved: number;
  /** objects with no post_media row (never finalized, or their post/row/user is gone) */
  strayObjects: number;
  errors: number;
  /** true when a bound was hit; the next run continues */
  more: boolean;
}

/**
 * Orphaned media cleanup (C7). Bounded: at most `batch` unattached rows and `batch` stray objects per run.
 *  1. post_media rows with post_id null older than 24 h: the row is deleted first (guarded by `post_id is null`, so a
 *     media that was attached in the meantime is untouched), then its object.
 *  2. Objects in post-media older than 24 h that no post_media row references (upload never finalized, post/user deleted
 *     while the object removal failed): removed through the Storage API.
 * Media of existing posts (draft, scheduled, published...) is never touched. Deleting a post/draft already removes its
 * media (delete_post returns the paths, the app removes the objects), this job only catches what slipped through.
 */
export async function cleanupOrphanedMedia(opts: { olderThanHours?: number; batch?: number } = {}): Promise<CleanupSummary> {
  const db = createAdminClient();
  const hours = opts.olderThanHours ?? ORPHAN_AFTER_HOURS;
  const batch = opts.batch ?? CLEANUP_BATCH;
  const cutoff = new Date(Date.now() - hours * 3_600_000).toISOString();
  const sum: CleanupSummary = { unattachedRows: 0, objectsRemoved: 0, strayObjects: 0, errors: 0, more: false };

  const { data: rows, error } = await db.from("post_media").select("id, storage_path").is("post_id", null).lt("created_at", cutoff).order("created_at").limit(batch + 1);
  if (error) throw adminError("list unattached media", error);
  if ((rows?.length ?? 0) > batch) sum.more = true;
  const paths: string[] = [];
  for (const r of (rows ?? []).slice(0, batch)) {
    const { data: gone, error: dErr } = await db.from("post_media").delete().eq("id", r.id).is("post_id", null).select("id");
    if (dErr) {
      adminError("delete unattached media row", dErr);
      sum.errors++;
      continue;
    }
    if (gone?.length) {
      sum.unattachedRows++;
      paths.push(r.storage_path);
    }
  }

  const { data: stray, error: sErr } = await db.rpc("list_orphan_media_objects", { p_older_than: `${hours} hours`, p_limit: batch + 1 });
  if (sErr) throw adminError("list orphan media objects", sErr);
  if ((stray?.length ?? 0) > batch) sum.more = true;
  const strayNames = (stray ?? []).slice(0, batch).map((o) => o.name).filter((n) => !paths.includes(n));
  sum.strayObjects = strayNames.length;
  paths.push(...strayNames);

  if (paths.length) {
    try {
      const { data: removed, error: rErr } = await db.storage.from(BUCKET).remove(paths);
      if (rErr) throw rErr;
      sum.objectsRemoved = removed?.length ?? 0;
    } catch (e) {
      sum.errors++;
      log.error("[media-cleanup] could not remove objects:", safeErrorMessage(e));
    }
  }
  return sum;
}
