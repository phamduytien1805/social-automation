import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { STUCK_AFTER_MINUTES } from "@/lib/posts/logic";
import { dispatchToN8n } from "./dispatch";
import { log } from "@/lib/log";

/** Bound on posts claimed per call (each has a handful of targets); the rest is picked up by the next minute's call. */
export const MAX_POSTS_PER_RUN = 50;

export interface DispatchSummary {
  /** targets moved pending -> queued */
  claimed: number;
  /** targets failed because their social account is no longer active */
  skipped_inactive: number;
  /** users with at least one dispatch */
  users: number;
  dispatched: number;
  dispatch_failed: number;
  /** targets failed because they were more than 6 hours past due when claimed (never dispatched) */
  missed: number;
  /** targets the stale sweeper moved to `unknown` */
  swept: number;
}

/**
 * One dispatcher cycle (C6/C10): (a) atomically claim due scheduled targets (claim_due_targets: SKIP LOCKED, one dispatch
 * id per user), (b) hand each user's dispatch to n8n through the SAME path as Publish now (dispatchToN8n; signed media
 * URLs are created later, at /jobs claim time), (c) run the stale-lease sweeper for every user.
 * Concurrent calls claim disjoint targets. A failed dispatch fails its queued targets (dispatchToN8n does that).
 */
export async function runDispatchCycle(
  dispatch: typeof dispatchToN8n = dispatchToN8n,
  opts: { maxPosts?: number } = {},
): Promise<DispatchSummary> {
  const db = createAdminClient();
  const summary: DispatchSummary = { claimed: 0, skipped_inactive: 0, missed: 0, users: 0, dispatched: 0, dispatch_failed: 0, swept: 0 };

  const { data, error } = await db.rpc("claim_due_targets", { p_max_posts: opts.maxPosts ?? MAX_POSTS_PER_RUN });
  if (error) throw adminError("claim due targets", error);
  const byDispatch = new Map<string, string>(); // dispatch_id -> user_id
  for (const r of data ?? []) {
    if (r.outcome === "missed") summary.missed++;
    else if (r.outcome === "failed") summary.skipped_inactive++;
    else {
      summary.claimed++;
      byDispatch.set(r.dispatch_id, r.user_id);
    }
  }
  summary.users = new Set(byDispatch.values()).size;

  await Promise.all(
    [...byDispatch].map(async ([dispatchId, userId]) => {
      try {
        const r = await dispatch(userId, dispatchId);
        if (r.ok) summary.dispatched++;
        else summary.dispatch_failed++;
      } catch (e) {
        // Targets stay `queued`; the sweeper marks them `unknown` after the stale threshold (never silently re-sent).
        summary.dispatch_failed++;
        log.error("[dispatcher] dispatch threw:", e instanceof Error ? e.message : "unknown");
      }
    }),
  );

  const { data: swept, error: sErr } = await db.rpc("sweep_stuck_targets", { p_user_id: null as unknown as string, p_older_than: `${STUCK_AFTER_MINUTES} minutes` });
  if (sErr) adminError("sweep stuck targets", sErr);
  else summary.swept = swept?.length ?? 0;
  return summary;
}
