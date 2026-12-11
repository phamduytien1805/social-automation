import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { log } from "@/lib/log";
import { getSchedulerHealth } from "@/services/publishing/scheduler-health";
import type { Database } from "@/types/database";
import { ALERT_WINDOW_MS, evaluateAlerts, type AlertSummary } from "./alerts";

/** Loads the banner inputs with the USER's client (RLS) and the scheduler heartbeat (service role). Never throws. */
export async function loadAlerts(supabase: SupabaseClient<Database>, userId: string): Promise<AlertSummary> {
  const now = new Date();
  const since = new Date(now.getTime() - ALERT_WINDOW_MS).toISOString();
  try {
    const [profile, targets, accounts, scheduler] = await Promise.all([
      supabase.from("profiles").select("alerts_ack_at").eq("id", userId).maybeSingle(),
      supabase.from("post_targets").select("updated_at").in("status", ["failed", "unknown"]).gte("updated_at", since).limit(200),
      supabase.from("social_accounts").select("id, display_name, platform, status, token_expires_at, updated_at").in("status", ["needs_reconnect", "active"]),
      getSchedulerHealth(now).catch(() => null),
    ]);
    const rows = accounts.data ?? [];
    return evaluateAlerts({
      now,
      ackAt: profile.data?.alerts_ack_at ?? null,
      problemTargets: (targets.data ?? []).map((t) => t.updated_at),
      reconnectAccounts: rows.filter((a) => a.status === "needs_reconnect").map((a) => ({ id: a.id, name: a.display_name, platform: a.platform, updatedAt: a.updated_at })),
      threadsTokens: rows.filter((a) => a.status === "active" && a.platform === "threads" && a.token_expires_at).map((a) => ({ id: a.id, name: a.display_name, expiresAt: a.token_expires_at! })),
      scheduler: scheduler ? { stale: scheduler.stale, lastOkAt: scheduler.lastOkAt } : null,
    });
  } catch (e) {
    log.error("[alerts] load failed:", e instanceof Error ? e.message : "unknown");
    return { items: [], postsBadge: 0, accountsBadge: 0 };
  }
}
