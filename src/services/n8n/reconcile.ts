import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { createSecretBox } from "@/lib/security/secret-box";
import { createAdminClient } from "@/lib/supabase/admin";
import { getN8nClient } from "./get-client";
import { reconcileWorkflowWith, ReconcileError, type ReconcileOptions, type ReconcileResult } from "./reconcile-core";
import { log } from "@/lib/log";
import { safeErrorMessage } from "@/lib/redact";

export { ReconcileError, type ReconcileResult };

/** Make the user's n8n workflow + credentials match their connected accounts. Throws ReconcileError. */
export async function reconcileWorkflow(userId: string, opts?: ReconcileOptions): Promise<ReconcileResult> {
  const env = getServerEnv();
  let n8n;
  try {
    n8n = getN8nClient();
  } catch (e) {
    throw new ReconcileError(e instanceof Error ? e.message : "n8n is not configured", "config");
  }
  const box = createSecretBox({
    currentVersion: env.TOKEN_ENCRYPTION_KEY_VERSION,
    keys: { [env.TOKEN_ENCRYPTION_KEY_VERSION]: Buffer.from(env.TOKEN_ENCRYPTION_KEY, "base64") },
  });
  return reconcileWorkflowWith(
    { db: createAdminClient(), n8n, box, appBaseUrl: env.APP_BASE_URL, graphVersion: env.META_GRAPH_VERSION, keyVersion: env.TOKEN_ENCRYPTION_KEY_VERSION },
    userId,
    opts,
  );
}

/** Never throws: used in request paths where the main action must still succeed. */
export async function tryReconcile(userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await reconcileWorkflow(userId);
    return { ok: true };
  } catch (e) {
    const error = safeErrorMessage(e);
    log.error("[reconcile] failed:", error);
    return { ok: false, error };
  }
}
