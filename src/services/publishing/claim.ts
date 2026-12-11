import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";

export interface JobTarget {
  target_id: string;
  post_id: string;
  platform: string;
  social_account_id: string;
  platform_account_id: string;
  caption: string;
  attempt_count: number;
}

/** Atomic queued -> publishing claim via RPC. A repeat call returns []. */
export async function claimDispatch(userId: string, dispatchId: string): Promise<JobTarget[]> {
  const { data, error } = await createAdminClient().rpc("claim_dispatch", { p_user_id: userId, p_dispatch_id: dispatchId });
  if (error) throw adminError("claim dispatch", error);
  return data ?? [];
}
