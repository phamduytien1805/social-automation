/**
 * "Delete my account". Dependency-injected (db, n8n, log) so it is testable against the fake n8n; the server wiring is
 * `delete-account.server.ts`. Order matters and every step is idempotent, so a partially failed run can simply be
 * repeated:
 *   1. n8n: deactivate + delete THIS user's workflow and every credential recorded for THIS user (ids come from the
 *      user's own rows only; other users are never touched). A failure aborts BEFORE any data is deleted, because the
 *      rows holding the ids are what lets a re-run finish the job (and the credentials contain live tokens).
 *   2. Storage: every object under `{user_id}/` in post-media.
 *   3. SQL: delete_user_data (post_targets -> social_accounts order, NO ACTION FK).
 *   4. Auth: admin deleteUser (cascades what is left).
 * Meta grants are not revoked by the app; the user can remove the app in Facebook settings. The stored Facebook user token
 * (`meta_user_tokens`, used only for place search) is deleted by delete_user_data.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { redactString } from "@/lib/redact";
import type { Database } from "@/types/database";
import type { N8nClient } from "@/services/n8n/n8n-client";

export const POST_MEDIA_BUCKET = "post-media";

export type DeleteAccountResult = { ok: true; removed: { workflows: number; credentials: number; objects: number } } | { ok: false; error: string };

export interface DeleteAccountDeps {
  db: SupabaseClient<Database>;
  /** null when n8n is not configured. */
  n8n: Pick<N8nClient, "deactivateWorkflow" | "deleteWorkflow" | "deleteCredential"> | null;
}

const msg = (e: unknown) => redactString(e instanceof Error ? e.message : "unknown error");

export async function deleteAccountWith(deps: DeleteAccountDeps, userId: string): Promise<DeleteAccountResult> {
  const { db } = deps;
  const removed = { workflows: 0, credentials: 0, objects: 0 };

  // --- 1. n8n -----------------------------------------------------------------------------------------------------
  const { data: wf, error: wfErr } = await db.from("n8n_workflows").select("n8n_workflow_id, retired_credential_ids").eq("user_id", userId).maybeSingle();
  if (wfErr) return { ok: false, error: `Could not read your workflow record (${wfErr.code}).` };
  const { data: creds, error: cErr } = await db.from("n8n_credentials").select("n8n_credential_id").eq("user_id", userId);
  if (cErr) return { ok: false, error: `Could not read your credential records (${cErr.code}).` };

  const credentialIds = new Set<string>((creds ?? []).map((c) => c.n8n_credential_id));
  for (const entry of wf?.retired_credential_ids ?? []) credentialIds.add(entry.split("@")[0]); // `<id>@<epoch ms>`
  const workflowId = wf?.n8n_workflow_id ?? null;

  if (workflowId || credentialIds.size > 0) {
    if (!deps.n8n) return { ok: false, error: "n8n is not configured, so your workflow and credentials cannot be removed. Nothing was deleted." };
    const errors: string[] = [];
    if (workflowId) {
      try {
        // Deactivate first so n8n stops listening on the webhook; a failure here must not block the delete attempt.
        await deps.n8n.deactivateWorkflow(workflowId).catch(() => undefined);
        await deps.n8n.deleteWorkflow(workflowId);
        removed.workflows++;
      } catch (e) {
        errors.push(`workflow: ${msg(e)}`);
      }
    }
    for (const id of credentialIds) {
      try {
        await deps.n8n.deleteCredential(id);
        removed.credentials++;
      } catch (e) {
        errors.push(`credential: ${msg(e)}`);
      }
    }
    if (errors.length) return { ok: false, error: `Could not remove everything from n8n, so nothing else was deleted. Try again. (${errors.slice(0, 3).join("; ")})` };
  }

  // --- 2. Storage ---------------------------------------------------------------------------------------------------
  for (let guard = 0; guard < 200; guard++) {
    const { data: objs, error } = await db.storage.from(POST_MEDIA_BUCKET).list(userId, { limit: 1000 });
    if (error) return { ok: false, error: `Could not list your media (${msg(error)}). Try again.` };
    const files = (objs ?? []).filter((o) => o.id); // folders have no id; the layout is flat ({user_id}/{uuid}.ext)
    if (files.length === 0) break;
    const { error: rmErr } = await db.storage.from(POST_MEDIA_BUCKET).remove(files.map((o) => `${userId}/${o.name}`));
    if (rmErr) return { ok: false, error: `Could not delete your media (${msg(rmErr)}). Try again.` };
    removed.objects += files.length;
  }

  // --- 3. Database rows ----------------------------------------------------------------------------------------------
  const { error: dErr } = await db.rpc("delete_user_data", { p_user_id: userId });
  if (dErr) return { ok: false, error: `Could not delete your data (${dErr.code ?? "error"}). Try again.` };

  // --- 4. Auth user ----------------------------------------------------------------------------------------------------
  const { error: aErr } = await db.auth.admin.deleteUser(userId);
  if (aErr && aErr.status !== 404 && !/not found/i.test(aErr.message)) return { ok: false, error: "Could not delete your login. Try again." };
  return { ok: true, removed };
}
