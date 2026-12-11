import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { canPublishVideoOf } from "@/lib/accounts";
import type { ComposerAccount } from "./composer";

/** Active accounts the user can publish to (RLS-scoped client). */
export async function loadComposerAccounts(supabase: SupabaseClient<Database>): Promise<ComposerAccount[]> {
  const { data } = await supabase
    .from("social_accounts")
    .select("id, display_name, platform_account_id, platform, metadata")
    .in("platform", ["facebook", "instagram", "threads"])
    .eq("status", "active")
    .order("platform");
  return (data ?? []).map((a) => ({ id: a.id, name: a.display_name ?? a.platform_account_id, platform: a.platform as ComposerAccount["platform"], canPublishVideo: canPublishVideoOf(a.metadata) }));
}
