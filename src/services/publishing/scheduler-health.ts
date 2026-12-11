import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { evaluateSchedulerHealth, HEARTBEAT_DISPATCHER, type SchedulerHealth } from "./scheduler-health-core";

export type { SchedulerHealth };

/** Record one dispatch cycle result on the `dispatcher` heartbeat. Never throws: a heartbeat failure must not fail a cycle. */
export async function recordDispatcherHeartbeat(ok: boolean, error?: string, name: string = HEARTBEAT_DISPATCHER): Promise<void> {
  try {
    const { error: e } = await createAdminClient().rpc("record_heartbeat", { p_name: name, p_ok: ok, p_error: ok ? undefined : (error ?? "unknown error") });
    if (e) adminError("record dispatcher heartbeat", e);
  } catch {
    /* logged by adminError / ignore network errors */
  }
}

/** Server-only (service role). Stale = no successful dispatch cycle in the last 5 minutes (or never). */
export async function getSchedulerHealth(now: Date = new Date(), name: string = HEARTBEAT_DISPATCHER): Promise<SchedulerHealth> {
  const { data, error } = await createAdminClient().from("system_heartbeats").select("last_ok_at, last_error, last_error_at").eq("name", name).maybeSingle();
  if (error) throw adminError("load scheduler heartbeat", error);
  return evaluateSchedulerHealth(data, now);
}
