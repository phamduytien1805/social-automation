import "server-only";
import { getServerEnv } from "@/lib/env.server";
import { decryptSecret } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/** Fail still-queued targets of a dispatch (claimed ones are untouched) and refresh their posts. */
async function failQueued(userId: string, dispatchId: string, error: string) {
  const db = createAdminClient();
  const { data } = await db
    .from("post_targets")
    .update({ status: "failed", last_error: error })
    .eq("user_id", userId)
    .eq("dispatch_id", dispatchId)
    .eq("status", "queued")
    .select("post_id");
  for (const id of new Set((data ?? []).map((t) => t.post_id))) await db.rpc("recompute_post_status", { p_post_id: id });
}

export type DispatchResult = { ok: true } | { ok: false; error: string };

/** Ask the user's n8n workflow to process a dispatch. Body is only `{ dispatch_id }`. */
export async function dispatchToN8n(userId: string, dispatchId: string, fetchImpl: typeof fetch = fetch): Promise<DispatchResult> {
  const db = createAdminClient();
  const [{ data: wf }, { data: secrets }] = await Promise.all([
    db.from("n8n_workflows").select("webhook_path, n8n_workflow_id").eq("user_id", userId).maybeSingle(),
    db.from("n8n_workflow_secrets").select("webhook_secret_enc").eq("user_id", userId).maybeSingle(),
  ]);
  const env = getServerEnv();
  if (!wf?.webhook_path || !secrets || !env.N8N_BASE_URL) {
    const error = "Workflow not provisioned: ask the operator to run `pnpm n8n:register` for this account.";
    await failQueued(userId, dispatchId, error);
    return { ok: false, error };
  }

  try {
    const secret = decryptSecret(secrets.webhook_secret_enc, `webhook-secret:${userId}`);
    const res = await fetchImpl(`${env.N8N_BASE_URL.replace(/\/+$/, "")}/webhook/${wf.webhook_path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ dispatch_id: dispatchId }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`n8n webhook responded ${res.status}`);
    return { ok: true };
  } catch (e) {
    const error = `Dispatch to n8n failed: ${e instanceof Error ? e.message : "unknown error"}`;
    await failQueued(userId, dispatchId, error);
    return { ok: false, error };
  }
}
