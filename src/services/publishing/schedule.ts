import "server-only";
import { cleanTimezone, parseScheduledAt } from "@/lib/validation/schedule";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { rpcError, validateStoredPost } from "./drafts";
import type { ActionResult } from "./transitions";

/**
 * Schedule a draft, or reschedule a scheduled post, at a UTC ISO instant (2 minutes to 60 days ahead). Same platform
 * validation as Publish. The RPC re-checks status, version and that no target left `pending`, so a post the dispatcher
 * already claimed fails cleanly with nothing changed.
 */
export async function schedulePost(userId: string, postId: string, scheduledAtIso: string, opts: { expectedVersion?: number; timezone?: string | null; now?: Date } = {}): Promise<ActionResult> {
  const t = parseScheduledAt(scheduledAtIso, opts.now);
  if ("error" in t) return { ok: false, error: t.error };
  const invalid = await validateStoredPost(userId, postId);
  if (invalid) return { ok: false, error: invalid };
  const tz = cleanTimezone(opts.timezone);
  const { data, error } = await createAdminClient().rpc("schedule_post", {
    p_user_id: userId,
    p_post_id: postId,
    p_expected_version: (opts.expectedVersion ?? null) as unknown as number, // null = no version check (generated type is not nullable)
    p_due_at: t.date.toISOString(),
    ...(tz ? { p_timezone: tz } : {}),
  });
  const row = data?.[0];
  if (error || !row) {
    adminError("schedule post", error);
    return { ok: false, error: "Could not schedule the post." };
  }
  return row.result === "ok" ? { ok: true, message: "Scheduled." } : { ok: false, error: rpcError(row.result) };
}

async function simple(fn: "unschedule_post" | "cancel_scheduled_post", userId: string, postId: string, expectedVersion: number | undefined, okMessage: string): Promise<ActionResult> {
  const { data, error } = await createAdminClient().rpc(fn, { p_user_id: userId, p_post_id: postId, p_expected_version: (expectedVersion ?? null) as unknown as number });
  const row = data?.[0];
  if (error || !row) {
    adminError(fn, error);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
  return row.result === "ok" ? { ok: true, message: okMessage } : { ok: false, error: rpcError(row.result) };
}

/** Scheduled -> draft. Fails cleanly (no change) if the dispatcher already claimed the targets. */
export const unschedulePost = (userId: string, postId: string, expectedVersion?: number) =>
  simple("unschedule_post", userId, postId, expectedVersion, "Unscheduled. The post is a draft again.");

/** Scheduled -> cancelled. Fails cleanly (no change) if the dispatcher already claimed the targets. */
export const cancelScheduledPost = (userId: string, postId: string, expectedVersion?: number) =>
  simple("cancel_scheduled_post", userId, postId, expectedVersion, "Scheduled post cancelled. It will not be published.");
