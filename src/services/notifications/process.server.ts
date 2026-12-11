import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { log } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPendingNotifications, type SendSummary } from "./send";
import { createSmtpTransport } from "./smtp";

/** Cron entry: send pending alert digests. Never throws (a mail problem must not fail the dispatch/refresh cycle). */
export async function processNotifications(): Promise<SendSummary | null> {
  try {
    const env = getServerEnv();
    const db = createAdminClient();
    return await sendPendingNotifications({
      db,
      transport: createSmtpTransport(env),
      appBaseUrl: env.APP_BASE_URL,
      recipientOf: async (userId) => (await db.auth.admin.getUserById(userId)).data.user?.email ?? null,
    });
  } catch (e) {
    log.error("[notifications] processing failed:", e instanceof Error ? e.message : "unknown");
    return null;
  }
}
