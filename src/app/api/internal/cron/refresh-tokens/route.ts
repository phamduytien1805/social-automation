import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env.server";
import { isCronAuthorized } from "@/services/publishing/cron-auth";
import { refreshThreadsTokens } from "@/services/threads/refresh.server";
import { processNotifications } from "@/services/notifications/process.server";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(request: Request) {
  const env = getServerEnv();
  if (!isCronAuthorized(request, [env.INTERNAL_API_SECRET, env.CRON_SECRET])) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const summary = await refreshThreadsTokens();
    await processNotifications(); // e.g. "Threads needs reconnect" events recorded by the refresh (never throws)
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    log.error("[cron refresh-tokens] failed:", e instanceof Error ? e.message : "unknown");
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}

// Vercel Cron issues GET; operators/other schedulers may POST.
export const GET = handle;
export const POST = handle;
