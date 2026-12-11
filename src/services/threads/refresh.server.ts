import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { keyringFromEnv } from "@/lib/security/keyring";
import { createSecretBox } from "@/lib/security/secret-box";
import { createAdminClient } from "@/lib/supabase/admin";
import { reconcileWorkflow } from "@/services/n8n/reconcile";
import { refreshThreadsTokensWith, type RefreshSummary } from "./refresh";
import { getThreadsClient } from "./threads.server";

/** Refresh Threads tokens expiring within 7 days (and at least 24 h old); reconcile affected users. */
export async function refreshThreadsTokens(): Promise<RefreshSummary> {
  getServerEnv(); // validate the environment (throws a clear error when misconfigured)
  const box = createSecretBox(keyringFromEnv(process.env));
  return refreshThreadsTokensWith({ db: createAdminClient(), box, client: getThreadsClient().client, reconcile: (u) => reconcileWorkflow(u) });
}
