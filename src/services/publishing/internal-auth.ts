import "server-only";
import { sha256Hex } from "@/lib/security/crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminError } from "@/lib/supabase/admin-error";
import { parseBearer } from "./auth-header";

/** Resolve the tenant from the per-user callback secret (C3). Returns the user id or null. Never trusts body user ids. */
export async function authenticateCallback(request: Request): Promise<string | null> {
  const token = parseBearer(request.headers.get("authorization"));
  if (!token) return null;
  const { data, error } = await createAdminClient()
    .from("n8n_workflow_secrets")
    .select("user_id")
    .eq("callback_secret_hash", sha256Hex(token))
    .maybeSingle();
  // A DB outage must surface as 5xx (n8n retries the report node) rather than 401, which would drop the result.
  if (error) throw adminError("look up callback secret", error);
  return data?.user_id ?? null;
}
