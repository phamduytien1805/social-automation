import "server-only";
import { randomUUID } from "node:crypto";
import { parsePlatformUrl, STUCK_AFTER_MINUTES } from "@/lib/posts/logic";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { BUCKET } from "@/services/media/media";
import { dispatchToN8n } from "./dispatch";

export type ActionResult = { ok: true; message: string } | { ok: false; error: string };

/**
 * Interim sweeper (Phase 6 moves this to pg_cron): in-flight targets older than 15 minutes become `unknown`.
 * Called when the posts list / detail page loads. Never throws (a failed sweep must not break the page).
 */
export async function sweepStuckTargets(userId: string): Promise<number> {
  try {
    const { data, error } = await createAdminClient().rpc("sweep_stuck_targets", { p_user_id: userId, p_older_than: `${STUCK_AFTER_MINUTES} minutes` });
    if (error) {
      adminError("sweep stuck targets", error);
      return 0;
    }
    return data?.length ?? 0;
  } catch (e) {
    console.error("[sweeper]", e instanceof Error ? e.message : e);
    return 0;
  }
}

/**
 * Move failed targets (all of them, or the given ids) back to queued, then dispatch them with a fresh dispatch id.
 * `includeUnknown` is only for the explicit "Retry anyway" action. Other targets of the post are untouched.
 */
export async function retryTargets(
  userId: string,
  postId: string,
  opts: { targetIds?: string[]; includeUnknown?: boolean },
  dispatch: typeof dispatchToN8n = dispatchToN8n,
): Promise<ActionResult> {
  const dispatchId = randomUUID();
  const { data, error } = await createAdminClient().rpc("retry_targets", {
    p_user_id: userId,
    p_post_id: postId,
    p_target_ids: (opts.targetIds ?? null) as unknown as string[],
    p_include_unknown: !!opts.includeUnknown,
    p_dispatch_id: dispatchId,
  });
  if (error) {
    adminError("retry targets", error);
    return { ok: false, error: "Could not retry. Please try again." };
  }
  if (!data?.length) return { ok: false, error: "Nothing to retry: the status changed, or the account needs to be reconnected." };
  const r = await dispatch(userId, dispatchId);
  return r.ok ? { ok: true, message: `Retrying ${data.length} target${data.length === 1 ? "" : "s"}. Reload in a few seconds to see the result.` } : { ok: false, error: r.error };
}

export async function markTargetPublished(userId: string, targetId: string, rawUrl: string): Promise<ActionResult> {
  const url = parsePlatformUrl(rawUrl);
  if (url === undefined) return { ok: false, error: "Enter a valid http(s) link, or leave it empty." };
  const { data, error } = await createAdminClient().rpc("mark_target_published", { p_user_id: userId, p_target_id: targetId, p_url: url as unknown as string });
  if (error) {
    adminError("mark target published", error);
    return { ok: false, error: "Could not update the target." };
  }
  return data ? { ok: true, message: "Marked as published." } : { ok: false, error: "This target is no longer in the unknown state." };
}

export async function cancelTarget(userId: string, targetId: string): Promise<ActionResult> {
  const { data, error } = await createAdminClient().rpc("cancel_target", { p_user_id: userId, p_target_id: targetId });
  if (error) {
    adminError("cancel target", error);
    return { ok: false, error: "Could not cancel the target." };
  }
  return data ? { ok: true, message: "Target removed from this post." } : { ok: false, error: "Only pending targets can be cancelled." };
}

/** Deletes the app record and its uploaded media. Posts already published on the platforms are NOT deleted there. */
export async function deletePost(userId: string, postId: string): Promise<ActionResult> {
  const db = createAdminClient();
  const { data, error } = await db.rpc("delete_post", { p_user_id: userId, p_post_id: postId });
  const row = data?.[0];
  if (error || !row) {
    adminError("delete post", error);
    return { ok: false, error: "Could not delete the post." };
  }
  if (row.result === "not_found") return { ok: false, error: "Post not found." };
  if (row.result === "busy") return { ok: false, error: "This post is being published right now. Try again when it finishes." };
  if (row.removed_paths?.length) {
    const { error: sErr } = await db.storage.from(BUCKET).remove(row.removed_paths);
    if (sErr) console.error("[media] could not remove storage objects", sErr.message);
  }
  return { ok: true, message: "Post deleted." };
}
