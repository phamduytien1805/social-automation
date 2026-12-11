import type { NextRequest } from "next/server";
import { enforceAllowlist } from "@/lib/auth/enforce-allowlist";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/validation/auth";

// Facebook OAuth (PKCE): exchanges ?code= for a session cookie. Email links use /auth/confirm instead.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  // The before_user_created Auth hook refuses non-allowlisted first-time Facebook users and redirects back with an error.
  if (/not been invited/i.test(searchParams.get("error_description") ?? "")) return relativeRedirect("/login?error=not_invited");

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      if (!(await enforceAllowlist(supabase))) return relativeRedirect("/login?error=not_invited");
      return relativeRedirect(next);
    }
  }
  return relativeRedirect("/login?error=auth_callback_failed");
}
