import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { createSecretBox } from "@/lib/security/secret-box";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconcileWorkflow } from "@/services/n8n/reconcile";
import { refreshThreadsTokensWith, type RefreshSummary } from "./refresh";
import { getThreadsClient } from "./threads.server";

/** Refresh Threads tokens expiring within 7 days (and at least 24 h old); reconcile affected users. */
export async function refreshThreadsTokens(): Promise<RefreshSummary> {
  const env = getServerEnv();
  const box = createSecretBox({ currentVersion: env.TOKEN_ENCRYPTION_KEY_VERSION, keys: { [env.TOKEN_ENCRYPTION_KEY_VERSION]: Buffer.from(env.TOKEN_ENCRYPTION_KEY, "base64") } });
  return refreshThreadsTokensWith({ db: createAdminClient(), box, client: getThreadsClient().client, reconcile: (u) => reconcileWorkflow(u) });
}
