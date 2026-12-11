import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { deriveSetupState, type SetupState } from "@/services/n8n/setup-state";

export interface WorkflowStatus {
  setup: SetupState;
  templateVersion: number | null;
  lastReconciledAt: string | null;
  lastReconcileError: string | null;
}

/**
 * Service-role read of `n8n_workflows` (no user policy), filtered by the authenticated user's id.
 * Only non-secret columns leave this function: workflow id / webhook path / rendered hash are used for the
 * state derivation but never returned.
 */
export async function loadWorkflowStatus(userId: string): Promise<WorkflowStatus> {
  const { data, error } = await createAdminClient()
    .from("n8n_workflows")
    .select("n8n_workflow_id, rendered_hash, template_version, last_reconciled_at, last_reconcile_error, lock_expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) adminError("load workflow status", error);
  return {
    setup: deriveSetupState(data),
    templateVersion: data?.template_version ?? null,
    lastReconciledAt: data?.last_reconciled_at ?? null,
    lastReconcileError: data?.last_reconcile_error ?? null,
  };
}
