import type { NextRequest } from "next/server";
import { relativeRedirect } from "@/lib/http/redirect";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/validation/auth";

// Facebook OAuth (PKCE): exchanges ?code= for a session cookie. Email links use /auth/confirm instead.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return relativeRedirect(next);
  }
  return relativeRedirect("/login?error=auth_callback_failed");
}
