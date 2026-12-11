import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { deriveSetupState, type SetupState } from "./setup-state";

export type { SetupState };

/** Publishing-setup state for the UI. `n8n_workflows` has no user policy, so this reads with the service role. */
export async function getSetupState(userId: string): Promise<SetupState> {
  const { data, error } = await createAdminClient()
    .from("n8n_workflows")
    .select("n8n_workflow_id, rendered_hash, template_version, last_reconcile_error, lock_expires_at")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) adminError("load setup state", error);
  return deriveSetupState(data);
}
