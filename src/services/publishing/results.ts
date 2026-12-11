import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import type { ResultsBody } from "@/lib/validation/internal";
import { normalizeError } from "./error";

export interface ResultOutcome {
  target_id: string;
  applied: boolean;
}

/** Apply per-target results. Only the caller's own targets that are `publishing` (or swept to `unknown`) are touched. */
export async function applyResults(userId: string, body: ResultsBody): Promise<ResultOutcome[]> {
  const db = createAdminClient();
  const outcomes: ResultOutcome[] = [];
  const postIds = new Set<string>();

  const { data: plats } = await db.from("post_targets").select("id, platform").eq("user_id", userId).in("id", body.results.map((r) => r.target_id));
  const platformOf = new Map((plats ?? []).map((p) => [p.id, p.platform]));
  for (const r of body.results) {
    // Idempotency: n8n retries the report node (template v5), so the same (target, execution) result can arrive twice.
    // The status filter below already makes a replay a no-op while the target is terminal; this check also stops a late
    // duplicate of an OLD execution from clobbering a newer attempt after the target was retried (published -> never
    // regresses, failed -> retried -> publishing is not failed again by a stale delivery).
    if (body.execution_id && (await alreadyRecorded(db, userId, r.target_id, body.execution_id))) {
      outcomes.push({ target_id: r.target_id, applied: false });
      continue;
    }
    const err = normalizeError(r.error, platformOf.get(r.target_id));
    const now = new Date().toISOString();
    const ok = r.status === "published";
    const { data: t, error: tErr } = await db
      .from("post_targets")
      .update({
        // Container id is kept even on failure (C5) so a retry can inspect the container instead of re-publishing.
        ...(r.platform_container_id ? { platform_container_id: r.platform_container_id } : {}),
        status: ok ? "published" : "failed",
        platform_post_id: ok ? (r.platform_post_id ?? null) : null,
        platform_post_url: ok ? (r.permalink ?? null) : null,
        last_error: ok ? null : (err?.message ?? "Publish failed"),
        published_at: ok ? now : null,
      })
      .eq("id", r.target_id)
      .eq("user_id", userId)
      // `unknown` is accepted too: a late real result from n8n (after the interim sweeper gave up) beats a guess.
      .in("status", ["publishing", "unknown"])
      .select("id, post_id, social_account_id, claimed_at")
      .maybeSingle();
    if (tErr) throw adminError("update post target", tErr);
    if (!t) {
      outcomes.push({ target_id: r.target_id, applied: false });
      continue;
    }
    postIds.add(t.post_id);
    const { error: aErr } = await db.from("publish_attempts").insert({
      target_id: t.id,
      user_id: userId,
      n8n_execution_id: body.execution_id ?? null,
      started_at: t.claimed_at ?? now,
      finished_at: now,
      outcome: ok ? "success" : "failed",
      error: ok ? null : (err?.message ?? "Publish failed"),
    });
    if (aErr) adminError("insert publish attempt", aErr); // logged; the target update already succeeded
    if (!ok && err?.invalidToken) {
      const { error: nErr } = await db.from("social_accounts").update({ status: "needs_reconnect" }).eq("id", t.social_account_id).eq("user_id", userId);
      if (nErr) adminError("mark account needs_reconnect", nErr);
    }
    outcomes.push({ target_id: r.target_id, applied: true });
  }

  for (const id of postIds) await db.rpc("recompute_post_status", { p_post_id: id });
  return outcomes;
}

async function alreadyRecorded(db: ReturnType<typeof createAdminClient>, userId: string, targetId: string, executionId: string): Promise<boolean> {
  const { data, error } = await db.from("publish_attempts").select("id").eq("user_id", userId).eq("target_id", targetId).eq("n8n_execution_id", executionId).limit(1);
  if (error) throw adminError("check duplicate result", error);
  return (data?.length ?? 0) > 0;
}
