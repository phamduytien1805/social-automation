"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getServerEnv } from "@/lib/env.server";
import { magicLinkSchema, NOT_INVITED_MESSAGE } from "@/lib/validation/auth";
import { isEmailAllowed } from "@/services/auth/allowlist";

export type LoginState = { error?: string; message?: string };

const callbackUrl = () => `${getServerEnv().APP_BASE_URL.replace(/\/$/, "")}/auth/callback`;

/** Identity-only Facebook login. Scopes limited to public_profile + email; provider_token is never used or stored. */
export async function signInWithFacebook() {
  const loginConfigId = getServerEnv().META_LOGIN_CONFIG_ID;
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "facebook",
    options: {
      redirectTo: callbackUrl(),
      scopes: "public_profile email",
      // Facebook Login for Business apps need a configuration id; Facebook then ignores `scope`.
      ...(loginConfigId ? { queryParams: { config_id: loginConfigId } } : {}),
    },
  });
  if (error || !data.url) redirect("/login?error=oauth_start_failed");
  redirect(data.url);
}

/** Magic link / OTP email. Signs up implicitly on first use. */
export async function signInWithMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = magicLinkSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid email" };

  // Allowlist BEFORE any email is sent (and before an account could be created).
  if (!(await isEmailAllowed(parsed.data.email))) return { error: NOT_INVITED_MESSAGE };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: { shouldCreateUser: true, emailRedirectTo: callbackUrl() },
  });
  if (error) return { error: "Could not send the sign-in link. Please try again in a moment." };
  return { message: "Check your email for a sign-in link." };
}
