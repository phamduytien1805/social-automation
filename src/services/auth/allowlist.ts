import "server-only";
import { isInEnvAllowlist, maskEmail, normalizeEmail } from "@/lib/auth/allowlist";
import { getServerEnv } from "@/lib/env.server";
import { log } from "@/lib/log";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Sign-up allowlist: an email may sign in when it is in the ALLOWED_EMAILS env list OR in the `allowed_emails` table.
 * Fails CLOSED: a database error counts as "not allowed" (the env list still works, so the owner is never locked out
 * by an outage). Server-only; the table is service-role only.
 */
export async function isEmailAllowed(email: string | null | undefined): Promise<boolean> {
  const e = normalizeEmail(email);
  if (!e) return false;
  if (isInEnvAllowlist(e, getServerEnv().ALLOWED_EMAILS)) return true;
  const { data, error } = await createAdminClient().rpc("is_email_allowed", { p_email: e });
  if (error) {
    log.error("[allowlist] lookup failed:", error.code ?? "unknown", maskEmail(e));
    return false;
  }
  return data === true;
}
