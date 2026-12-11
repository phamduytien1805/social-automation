import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env.server";
import { isCronAuthorized } from "@/services/publishing/cron-auth";
import { runDispatchCycle } from "@/services/publishing/dispatch-due";
import { log } from "@/lib/log";
import { redactString } from "@/lib/redact";
import { processNotifications } from "@/services/notifications/process.server";
import { recordDispatcherHeartbeat } from "@/services/publishing/scheduler-health";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * C10: called every minute by Supabase pg_cron + pg_net (Bearer secret from Supabase Vault; the Vercel env var it must
 * equal is CRON_SECRET, INTERNAL_API_SECRET is accepted too). POST only: GET is not exposed.
 */
export async function POST(request: Request) {
  const env = getServerEnv();
  if (!isCronAuthorized(request, [env.INTERNAL_API_SECRET, env.CRON_SECRET])) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const summary = await runDispatchCycle();
    await recordDispatcherHeartbeat(true); // a cycle that ran to completion; individual dispatch failures are in the summary
    await processNotifications(); // alert e-mail digests for targets/accounts that just failed (never throws)
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    log.error("[dispatch] failed:", e instanceof Error ? e.message : "unknown");
    await recordDispatcherHeartbeat(false, redactString(e instanceof Error ? e.message : "unknown error"));
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
