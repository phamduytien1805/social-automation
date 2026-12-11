import { NextResponse } from "next/server";
import { log } from "@/lib/log";
import { safeErrorMessage } from "@/lib/redact";
import { getServerEnv } from "@/lib/env.server";
import { cleanupOrphanedMedia } from "@/services/media/cleanup";
import { isCronAuthorized } from "@/services/publishing/cron-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Daily (pg_cron -> trigger_cleanup() -> pg_net POST). Bearer INTERNAL_API_SECRET or CRON_SECRET. Also accepts GET.
async function handle(request: Request) {
  const env = getServerEnv();
  if (!isCronAuthorized(request, [env.INTERNAL_API_SECRET, env.CRON_SECRET])) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await cleanupOrphanedMedia()) });
  } catch (e) {
    log.error("[cron cleanup-media] failed:", safeErrorMessage(e));
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
