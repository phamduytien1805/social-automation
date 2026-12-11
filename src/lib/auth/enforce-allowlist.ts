import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { maskEmail } from "@/lib/auth/allowlist";
import { log } from "@/lib/log";
import { isEmailAllowed } from "@/services/auth/allowlist";

/**
 * Call right after a session was established (Facebook callback, email confirm). When the signed-in user's email is not
 * allowlisted the session is ended and false is returned; NOTHING is deleted (the Auth hook is what prevents creation).
 * A Facebook account without an email can never match, so it is refused too.
 */
export async function enforceAllowlist(supabase: SupabaseClient): Promise<boolean> {
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email ?? null;
  if (await isEmailAllowed(email)) return true;
  log.warn("[auth] sign-in refused: email not allowlisted", maskEmail(email));
  await supabase.auth.signOut();
  return false;
}
