import "server-only";
import { randomUUID } from "node:crypto";
import { parsePlatformUrl, STUCK_AFTER_MINUTES } from "@/lib/posts/logic";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { BUCKET } from "@/services/media/media";
import { getServerEnv } from "@/lib/env.server";
import { decryptSecret } from "@/lib/security/crypto";
import { checkContainer, decideRetry, type ContainerCheck } from "./container-check";
import { dispatchToN8n } from "./dispatch";
import { log } from "@/lib/log";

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
    log.error("[sweeper]", e instanceof Error ? e.message : e);
    return 0;
  }
}

export type ContainerChecker = (a: { platform: "instagram" | "threads"; containerId: string; accountId: string }) => Promise<ContainerCheck>;

/** Production checker: decrypts the account token server-side (never leaves this process) and asks the platform. */
export const defaultContainerChecker: ContainerChecker = async ({ platform, containerId, accountId }) => {
  const { data, error } = await createAdminClient().from("social_account_secrets").select("access_token_enc").eq("social_account_id", accountId).maybeSingle();
  if (error || !data) return { state: "check_failed", detail: "no stored token" };
  let token: string;
  try {
    token = decryptSecret(data.access_token_enc, `social-account:${accountId}`);
  } catch {
    return { state: "check_failed", detail: "token unreadable" };
  }
  return checkContainer({ platform, containerId, token, graphVersion: getServerEnv().META_GRAPH_VERSION });
};

/**
 * Move failed targets (all of them, or the given ids) back to queued, then dispatch them with a fresh dispatch id.
 * `includeUnknown` is only for the explicit "Retry anyway" action. Other targets of the post are untouched.
 *
 * C5.2: before a failed/unknown Instagram or Threads target with a stored container id is re-queued, the container is
 * checked on the platform. PUBLISHED -> the target is marked published instead (no duplicate post); see decideRetry for
 * the rest. Facebook has no container and is re-queued unchanged.
 */
export async function retryTargets(
  userId: string,
  postId: string,
  opts: { targetIds?: string[]; includeUnknown?: boolean },
  dispatch: typeof dispatchToN8n = dispatchToN8n,
  check: ContainerChecker = defaultContainerChecker,
): Promise<ActionResult> {
  const db = createAdminClient();
  const statuses = opts.includeUnknown ? ["failed", "unknown"] : ["failed"];
  let q = db.from("post_targets").select("id, platform, status, platform_container_id, social_account_id, updated_at").eq("user_id", userId).eq("post_id", postId).in("status", statuses);
  if (opts.targetIds) q = q.in("id", opts.targetIds);
  const { data: candidates, error: cErr } = await q;
  if (cErr) {
    adminError("load retry candidates", cErr);
    return { ok: false, error: "Could not retry. Please try again." };
  }

  const now = Date.now();
  const decisions = await Promise.all(
    (candidates ?? []).map(async (t) => {
      const checkable = (t.platform === "instagram" || t.platform === "threads") && !!t.platform_container_id;
      let result: ContainerCheck | null = null;
      if (checkable) {
        try {
          result = await check({ platform: t.platform as "instagram" | "threads", containerId: t.platform_container_id!, accountId: t.social_account_id });
        } catch {
          result = { state: "check_failed", detail: "check crashed" };
        }
      }
      const decision = decideRetry({ status: t.status as "failed" | "unknown", hasContainer: checkable, check: result, minutesSinceUpdate: (now - Date.parse(t.updated_at)) / 60_000 });
      return { t, decision };
    }),
  );

  const notes: string[] = [];
  let markedPublished = 0;
  for (const { t, decision } of decisions) {
    if (decision.action !== "mark_published") continue;
    const { data: ok, error } = await db.rpc("mark_target_published_from_check", { p_user_id: userId, p_target_id: t.id });
    if (error) {
      adminError("mark target published (container check)", error);
      continue;
    }
    if (ok) {
      markedPublished++;
      notes.push(`${t.platform}: ${decision.notice} (no link available: the platform does not expose it for a container)`);
    }
  }
  const holds = decisions.filter((d) => d.decision.action === "hold");
  for (const h of holds) notes.push(`${h.t.platform}: ${h.decision.notice}`);
  const unchecked = decisions.filter((d) => d.decision.action === "requeue_unchecked");
  for (const u of unchecked) notes.push(`${u.t.platform}: ${u.decision.notice}`);

  const requeueIds = decisions.filter((d) => d.decision.action === "requeue" || d.decision.action === "requeue_unchecked").map((d) => d.t.id);
  const noteText = notes.length ? ` Note: ${notes.join("; ")}.` : "";
  const published = markedPublished ? ` ${markedPublished} target${markedPublished === 1 ? " was" : "s were"} already published and marked as such.` : "";

  if (requeueIds.length === 0) {
    if (markedPublished) return { ok: true, message: `Nothing was re-sent.${published}${noteText}` };
    if (holds.length) return { ok: false, error: `Not retried yet.${noteText}` };
    return { ok: false, error: "Nothing to retry: the status changed, or the account needs to be reconnected." };
  }

  const dispatchId = randomUUID();
  const { data, error } = await db.rpc("retry_targets", {
    p_user_id: userId,
    p_post_id: postId,
    p_target_ids: requeueIds,
    p_include_unknown: !!opts.includeUnknown,
    p_dispatch_id: dispatchId,
  });
  if (error) {
    adminError("retry targets", error);
    return { ok: false, error: "Could not retry. Please try again." };
  }
  if (!data?.length) return markedPublished ? { ok: true, message: `Nothing was re-sent.${published}${noteText}` } : { ok: false, error: "Nothing to retry: the status changed, or the account needs to be reconnected." };
  const r = await dispatch(userId, dispatchId);
  return r.ok
    ? { ok: true, message: `Retrying ${data.length} target${data.length === 1 ? "" : "s"}. Reload in a few seconds to see the result.${published}${noteText}` }
    : { ok: false, error: r.error };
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
    if (sErr) log.error("[media] could not remove storage objects", sErr.message);
  }
  return { ok: true, message: "Post deleted." };
}
