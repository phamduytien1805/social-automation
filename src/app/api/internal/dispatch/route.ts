import { NextResponse } from "next/server";
import { getServerEnv } from "@/lib/env.server";
import { isCronAuthorized } from "@/services/publishing/cron-auth";
import { runDispatchCycle } from "@/services/publishing/dispatch-due";
import { log } from "@/lib/log";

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
    return NextResponse.json({ ok: true, ...(await runDispatchCycle()) });
  } catch (e) {
    log.error("[dispatch] failed:", e instanceof Error ? e.message : "unknown");
    return NextResponse.json({ error: "internal error" }, { status: 500 });
  }
}
