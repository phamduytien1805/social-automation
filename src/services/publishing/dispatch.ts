import "server-only";
import { safeErrorMessage } from "@/lib/redact";
import { getServerEnv } from "@/lib/env.server";
import { decryptSecret } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { reconcileWorkflow } from "@/services/n8n/reconcile";
import { TEMPLATE_VERSION } from "@/services/n8n/template";

/** Fail still-queued targets of a dispatch (claimed ones are untouched) and refresh their posts. */
async function failQueued(userId: string, dispatchId: string, error: string) {
  const db = createAdminClient();
  const { data, error: uErr } = await db
    .from("post_targets")
    .update({ status: "failed", last_error: error })
    .eq("user_id", userId)
    .eq("dispatch_id", dispatchId)
    .eq("status", "queued")
    .select("post_id");
  if (uErr) adminError("fail queued targets", uErr);
  for (const id of new Set((data ?? []).map((t) => t.post_id))) await db.rpc("recompute_post_status", { p_post_id: id });
}

/**
 * An Instagram target without an image can never succeed: fail it here so it never reaches n8n
 * (the composer also blocks it earlier). Returns how many targets were failed.
 */
export async function failInstagramWithoutMedia(userId: string, dispatchId: string): Promise<number> {
  const db = createAdminClient();
  const { data: ig } = await db.from("post_targets").select("id, post_id").eq("user_id", userId).eq("dispatch_id", dispatchId).eq("status", "queued").eq("platform", "instagram");
  if (!ig?.length) return 0;
  const postIds = [...new Set(ig.map((t) => t.post_id))];
  const { data: media } = await db.from("post_media").select("post_id").eq("user_id", userId).in("post_id", postIds);
  const withMedia = new Set((media ?? []).map((m) => m.post_id));
  const bad = ig.filter((t) => !withMedia.has(t.post_id));
  if (!bad.length) return 0;
  const { error } = await db.from("post_targets").update({ status: "failed", last_error: "Instagram needs at least one image or video." }).in("id", bad.map((t) => t.id)).eq("status", "queued");
  if (error) throw adminError("fail instagram targets without image", error);
  for (const id of new Set(bad.map((t) => t.post_id))) await db.rpc("recompute_post_status", { p_post_id: id });
  return bad.length;
}

export type DispatchResult = { ok: true } | { ok: false; error: string };
type Reconciler = (userId: string, opts?: { force?: boolean }) => Promise<unknown>;

async function loadWorkflow(userId: string) {
  const db = createAdminClient();
  const [{ data: wf }, { data: secrets }] = await Promise.all([
    db.from("n8n_workflows").select("webhook_path, n8n_workflow_id, template_version, last_reconcile_error").eq("user_id", userId).maybeSingle(),
    db.from("n8n_workflow_secrets").select("webhook_secret_enc").eq("user_id", userId).maybeSingle(),
  ]);
  return { wf, secrets };
}

/**
 * Ask the user's n8n workflow to process a dispatch. Body is only `{ dispatch_id }`.
 * Self-heals first: no workflow yet, a recorded reconcile error or an outdated template => reconcile, then call.
 * A 404 from the webhook (workflow deleted/deactivated in n8n) triggers one forced reconcile and a retry.
 */
export async function dispatchToN8n(
  userId: string,
  dispatchId: string,
  fetchImpl: typeof fetch = fetch,
  reconcile: Reconciler = reconcileWorkflow,
): Promise<DispatchResult> {
  const env = getServerEnv();
  const fail = async (error: string): Promise<DispatchResult> => {
    await failQueued(userId, dispatchId, error);
    return { ok: false, error };
  };
  await failInstagramWithoutMedia(userId, dispatchId);
  const { count: remaining } = await createAdminClient().from("post_targets").select("id", { count: "exact", head: true }).eq("user_id", userId).eq("dispatch_id", dispatchId).eq("status", "queued");
  if (!remaining) return { ok: true };
  if (!env.N8N_BASE_URL) return fail("Publishing is not configured on the server (N8N_BASE_URL).");

  let { wf, secrets } = await loadWorkflow(userId);
  const stale = !wf?.webhook_path || !wf.n8n_workflow_id || !secrets || !!wf.last_reconcile_error || wf.template_version !== TEMPLATE_VERSION;
  if (stale) {
    try {
      await reconcile(userId);
    } catch (e) {
      return fail(`Publishing setup failed: ${safeErrorMessage(e)}`);
    }
    ({ wf, secrets } = await loadWorkflow(userId));
    if (!wf?.webhook_path || !secrets) return fail("Publishing setup failed: workflow was not created.");
  }

  const call = async () => {
    const secret = decryptSecret(secrets!.webhook_secret_enc, `webhook-secret:${userId}`);
    return fetchImpl(`${env.N8N_BASE_URL!.replace(/\/+$/, "")}/webhook/${wf!.webhook_path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ dispatch_id: dispatchId }),
      signal: AbortSignal.timeout(10_000),
    });
  };

  try {
    let res = await call();
    if (res.status === 404 && !stale) {
      await reconcile(userId, { force: true });
      ({ wf, secrets } = await loadWorkflow(userId));
      res = await call();
    }
    if (!res.ok) throw new Error(`n8n webhook responded ${res.status}`);
    return { ok: true };
  } catch (e) {
    return fail(`Dispatch to n8n failed: ${safeErrorMessage(e)}`);
  }
}
