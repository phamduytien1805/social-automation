import type { NextRequest } from "next/server";
import { enforceAllowlist } from "@/lib/auth/enforce-allowlist";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { emailOtpTypeSchema, safeNextPath } from "@/lib/validation/auth";

// Email links (signup confirmation + magic link) land here with ?token_hash=&type=.
// Verifying the token_hash server-side needs no PKCE code_verifier cookie, so the link works
// in any browser/device (unlike /auth/callback?code=, which is kept for Facebook OAuth).
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const tokenHash = searchParams.get("token_hash");
  const type = emailOtpTypeSchema.safeParse(searchParams.get("type"));
  const next = safeNextPath(searchParams.get("next"));

  if (tokenHash && type.success) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: type.data });
    if (!error) {
      if (!(await enforceAllowlist(supabase))) return relativeRedirect("/login?error=not_invited");
      return relativeRedirect(next);
    }
  }
  return relativeRedirect("/login?error=auth_callback_failed");
}
